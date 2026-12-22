import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error yazl 未随包提供 .d.ts 类型声明
import yazl from 'yazl';
import yauzl from 'yauzl';
import { z } from 'zod';
import { nowSec } from '../../kernel/clock.js';
import { AppError } from '../../kernel/errors.js';
import { getDb, tx, type Db } from '../../kernel/db/index.js';
import { newUid } from '../../kernel/ids.js';
import { isAllowedMime, isImageMime, sniffImageMime } from '../media/service.js';
import { validateCapsule } from '../entries/service.js';
import { localDisk, safeKeyPath } from '../../kernel/storage.js';
import { recordChange } from '../../kernel/sync.js';
import { VISIBILITIES, normalizeVisibility, type Visibility } from '../../kernel/access/index.js';

export const EXPORT_FORMAT_VERSION = 1;
export const EXPORT_COOLDOWN_MS = 10 * 60 * 1000; // 每用户 10 分钟 1 次
export const MAX_IMPORT_ZIP_BYTES = 50 * 1024 * 1024; // 50MB：导入包上限，防内存/磁盘被打爆
export const MAX_IMPORT_FILES = 2000;
const MAX_JSON_ENTRY_BYTES = 20 * 1024 * 1024; // 20MB

const ALLOWED_IMPORT_KINDS = new Set(['memo', 'capsule', 'question', 'wish_done', 'milestone', 'plan']);
const ALLOWED_ATTACHMENT_EXT = /^\.[a-zA-Z0-9]{1,10}$/;
const ATTACHMENT_PATH_RE = /^attachments\/[a-zA-Z0-9_-]{4,64}(?:\.[a-zA-Z0-9]{1,10})?$/;

const MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/ogg': '.ogg',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

function attachmentExt(filename: string, mimeType: string): string {
  const raw = path.extname(filename || '').toLowerCase();
  if (raw && ALLOWED_ATTACHMENT_EXT.test(raw)) return raw;
  const fromMime = MIME_EXT[(mimeType || '').toLowerCase()];
  return fromMime || '.bin';
}

/** 每用户导出限流（10 分钟 1 次）。 */
const exportCooldowns = new Map<number, number>();
let clockOffsetMs = 0;

function exportNowMs(): number {
  return Date.now() + clockOffsetMs;
}

export function resetExportRateLimitForTest(userId?: number): void {
  if (userId === undefined) {
    exportCooldowns.clear();
    clockOffsetMs = 0;
  } else {
    exportCooldowns.delete(userId);
  }
}

export function advanceExportClockForTest(deltaMs: number): void {
  clockOffsetMs += deltaMs;
}

export function checkAndConsumeExportRateLimit(userId: number): { retryAfterSec: number } {
  const now = exportNowMs();
  const until = exportCooldowns.get(userId) ?? 0;
  if (now < until) {
    return { retryAfterSec: Math.max(1, Math.ceil((until - now) / 1000)) };
  }
  exportCooldowns.set(userId, now + EXPORT_COOLDOWN_MS);
  return { retryAfterSec: 0 };
}

interface ExportEntryRow {
  id: number;
  uid: string;
  client_id: string | null;
  kind: string;
  title: string | null;
  content: string;
  occurred_at: number;
  created_at: number;
  updated_at: number;
  visibility: string;
  state: string;
  pinned: number;
  locked_until: number | null;
  mood: string | null;
  location_name: string | null;
  lat: number | null;
  lng: number | null;
  refs: string | null;
  is_plan: number;
}

interface ExportCommentRow {
  id: number;
  uid: string;
  client_id: string | null;
  parent_uid: string;
  content: string;
  occurred_at: number;
  created_at: number;
}

interface ExportAttachmentRow {
  uid: string;
  entry_uid: string;
  client_id: string | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  storage_key: string;
  created_at: number;
}

export interface ExportArchiveStream {
  filename: string;
  stream: NodeJS.ReadableStream;
  entryCount: number;
  commentCount: number;
  attachmentCount: number;
}

/**
 * 构造流式导出 zip（不整包读入内存）：
 * - 只导出本人写的条目与本人写的评论（含 private 与未删除的正常/归档条目，不含回收站已删与他人内容/评论）
 * - 只导出本人上传且挂在本人条目上的附件
 * - 严禁包含令牌、密码哈希、他人信息
 */
export function buildExportArchive(userId: number): ExportArchiveStream {
  const conn = getDb();
  const user = conn
    .prepare('SELECT id, username, nickname FROM users WHERE id = ?')
    .get(userId) as { id: number; username: string; nickname: string | null } | undefined;
  if (!user) throw new AppError('AUTH_REQUIRED', '用户不存在');

  // 仅本人未删除的一级条目（不含回收站软删 deleted_at IS NOT NULL 与已彻底删除的条目）
  const entryRows = conn
    .prepare(
      `SELECT id, uid, client_id, kind, title, content, occurred_at, created_at, updated_at,
              visibility, state, pinned, locked_until, mood, location_name, lat, lng, refs, is_plan
       FROM entries
       WHERE author_id = ? AND parent_uid IS NULL AND deleted_at IS NULL
       ORDER BY occurred_at ASC, id ASC`,
    )
    .all(userId) as ExportEntryRow[];

  // 仅本人未删除的评论
  const commentRows = conn
    .prepare(
      `SELECT id, uid, client_id, parent_uid, content, occurred_at, created_at
       FROM entries
       WHERE author_id = ? AND parent_uid IS NOT NULL AND kind = 'comment' AND deleted_at IS NULL
       ORDER BY occurred_at ASC, id ASC`,
    )
    .all(userId) as ExportCommentRow[];

  // 仅本人上传且挂在本人未删除条目上的附件
  const attachmentRows = conn
    .prepare(
      `SELECT a.uid, a.entry_uid, a.client_id, a.filename, a.mime_type, a.size_bytes,
              a.width, a.height, a.storage_key, a.created_at
       FROM attachments a
       INNER JOIN entries e ON e.uid = a.entry_uid
       WHERE a.uploader_id = ? AND e.author_id = ? AND e.deleted_at IS NULL
       ORDER BY a.id ASC`,
    )
    .all(userId, userId) as ExportAttachmentRow[];

  // 查询条目标签
  const entryIds = entryRows.map((r) => r.id);
  const tagsByEntryId = new Map<number, string[]>();
  if (entryIds.length > 0) {
    const placeholders = entryIds.map(() => '?').join(',');
    const tagRows = conn
      .prepare(
        `SELECT et.entry_id, t.name
         FROM entry_tags et
         INNER JOIN tags t ON t.id = et.tag_id
         WHERE et.entry_id IN (${placeholders})
         ORDER BY t.name ASC`,
      )
      .all(...entryIds) as Array<{ entry_id: number; name: string }>;
    for (const tr of tagRows) {
      const list = tagsByEntryId.get(tr.entry_id) ?? [];
      list.push(tr.name);
      tagsByEntryId.set(tr.entry_id, list);
    }
  }

  // 确认磁盘上实际存在的附件（避免缺失文件中断流）
  const validAttachments: Array<ExportAttachmentRow & { ext: string; zipPath: string; absPath: string }> = [];
  const attachmentsByEntryUid = new Map<string, Array<Record<string, unknown>>>();
  for (const a of attachmentRows) {
    let absPath: string;
    try {
      absPath = safeKeyPath(a.storage_key);
    } catch {
      continue;
    }
    if (!fs.existsSync(absPath)) continue;
    const ext = attachmentExt(a.filename, a.mime_type);
    const zipPath = `attachments/${a.uid}${ext}`;
    validAttachments.push({ ...a, ext, zipPath, absPath });
    const list = attachmentsByEntryUid.get(a.entry_uid) ?? [];
    list.push({
      uid: a.uid,
      client_id: a.client_id,
      filename: a.filename,
      mime_type: a.mime_type,
      size_bytes: a.size_bytes,
      width: a.width,
      height: a.height,
      created_at: a.created_at,
      path: zipPath,
    });
    attachmentsByEntryUid.set(a.entry_uid, list);
  }

  const exportedAtMs = exportNowMs();
  const exportedAtIso = new Date(exportedAtMs).toISOString();

  const entriesJson = {
    entries: entryRows.map((r) => {
      let refs: unknown = null;
      if (r.refs && r.refs !== '{}') {
        try {
          refs = JSON.parse(r.refs);
        } catch {
          refs = null;
        }
      }
      const location =
        r.location_name === null && r.lat === null && r.lng === null
          ? null
          : { name: r.location_name, lat: r.lat, lng: r.lng };
      return {
        uid: r.uid,
        client_id: r.client_id,
        kind: r.kind,
        title: r.title,
        content: r.content,
        occurred_at: r.occurred_at,
        created_at: r.created_at,
        updated_at: r.updated_at,
        visibility: r.visibility,
        state: r.state,
        pinned: !!r.pinned,
        locked_until: r.locked_until,
        mood: r.mood || null,
        location,
        refs,
        is_plan: !!r.is_plan,
        tags: tagsByEntryId.get(r.id) ?? [],
        attachments: attachmentsByEntryUid.get(r.uid) ?? [],
      };
    }),
    comments: commentRows.map((c) => ({
      uid: c.uid,
      client_id: c.client_id,
      parent_uid: c.parent_uid,
      content: c.content,
      occurred_at: c.occurred_at,
      created_at: c.created_at,
    })),
  };

  const manifest = {
    schema: 'union-export-v1',
    format_version: EXPORT_FORMAT_VERSION,
    exported_at: exportedAtIso,
    username: user.username,
    entry_count: entriesJson.entries.length,
    comment_count: entriesJson.comments.length,
    attachment_count: validAttachments.length,
  };

  // 使用 yazl 流式构建，addFile 按需逐个打开/关闭磁盘文件，避免大相册一次性打开全部 FD 触发 EMFILE
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'), 'manifest.json');
  zip.addBuffer(Buffer.from(JSON.stringify(entriesJson, null, 2) + '\n', 'utf8'), 'entries.json');
  for (const att of validAttachments) {
    zip.addFile(att.absPath, att.zipPath);
  }
  zip.end();

  const dateTag = exportedAtIso.slice(0, 10).replace(/-/g, '');
  return {
    filename: `union-export-${dateTag}.zip`,
    stream: zip.outputStream,
    entryCount: entriesJson.entries.length,
    commentCount: entriesJson.comments.length,
    attachmentCount: validAttachments.length,
  };
}

// ── Import 校验与导入 ───────────────────────────────────────────────

const ManifestSchema = z.object({
  format_version: z.literal(EXPORT_FORMAT_VERSION),
  exported_at: z.string().max(64).optional(),
  username: z.string().min(1).max(64),
  entry_count: z.number().int().nonnegative(),
  comment_count: z.number().int().nonnegative().optional(),
  attachment_count: z.number().int().nonnegative().optional(),
});

const ImportedAttachmentSchema = z.object({
  uid: z.string().min(4).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  client_id: z.string().min(1).max(128).nullable().optional(),
  filename: z.string().min(1).max(255),
  mime_type: z.string().min(1).max(128),
  size_bytes: z.number().int().nonnegative().max(MAX_IMPORT_ZIP_BYTES),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  created_at: z.number().int().nonnegative().optional(),
  path: z.string().regex(ATTACHMENT_PATH_RE, '非法附件路径'),
});

const ImportedEntrySchema = z.object({
  uid: z.string().min(4).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  client_id: z.string().min(1).max(128).nullable().optional(),
  kind: z.string().min(1).max(32),
  title: z.string().max(200).nullable().optional(),
  content: z.string().max(100_000).default(''),
  occurred_at: z.number().int().nonnegative(),
  created_at: z.number().int().nonnegative().optional(),
  updated_at: z.number().int().nonnegative().optional(),
  visibility: z.string().min(1).max(32),
  state: z.enum(['normal', 'archived']).default('normal'),
  pinned: z.boolean().default(false),
  locked_until: z.number().int().nullable().optional(),
  mood: z.string().max(64).nullable().optional(),
  location: z
    .object({
      name: z.string().max(120).nullable().optional(),
      lat: z.number().min(-90).max(90).nullable().optional(),
      lng: z.number().min(-180).max(180).nullable().optional(),
    })
    .nullable()
    .optional(),
  refs: z.record(z.string(), z.unknown()).nullable().optional(),
  is_plan: z.boolean().default(false),
  tags: z.array(z.string().min(1).max(64)).max(50).optional(),
  attachments: z.array(ImportedAttachmentSchema).max(50).default([]),
});

const ImportedCommentSchema = z.object({
  uid: z.string().min(4).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  client_id: z.string().min(1).max(128).nullable().optional(),
  parent_uid: z.string().min(4).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  content: z.string().min(1).max(20_000),
  occurred_at: z.number().int().nonnegative().optional(),
  created_at: z.number().int().nonnegative().optional(),
});

const EntriesPayloadSchema = z.object({
  entries: z.array(ImportedEntrySchema).max(MAX_IMPORT_FILES),
  comments: z.array(ImportedCommentSchema).max(MAX_IMPORT_FILES).default([]),
});

function validateZipEntryName(rawName: string): string {
  const name = rawName.normalize('NFC');
  if (!name || name.includes('\0')) throw new AppError('VALIDATION', '压缩包包含非法文件名');
  if (
    name.includes('..') ||
    /%2e%2e/i.test(name) ||
    path.isAbsolute(name) ||
    name.startsWith('/') ||
    name.startsWith('\\') ||
    name.includes('\\') ||
    /^[a-zA-Z]:/.test(name)
  ) {
    throw new AppError('VALIDATION', `压缩包包含非法路径：${rawName}`);
  }
  const segments = name.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new AppError('VALIDATION', `压缩包包含非法路径段：${rawName}`);
  }
  return segments.join('/');
}

function checkNotSymlinkOrSpecial(entry: yauzl.Entry, name: string): void {
  const host = (entry.versionMadeBy >>> 8) & 0xff;
  const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
  // 0o120000 = S_IFLNK（符号链接）
  if (unixType === 0o120000) {
    throw new AppError('VALIDATION', `压缩包不允许包含符号链接：${name}`);
  }
  // Unix 创建（versionMadeBy >> 8 === 3）时，只允许常规文件（0o100000）和目录（0o040000）
  if (host === 3 && unixType !== 0 && unixType !== 0o100000 && unixType !== 0o040000) {
    throw new AppError('VALIDATION', `压缩包不允许包含特殊文件：${name}`);
  }
}

/**
 * 读取并严格校验导入 zip（沿用 miniapps 规则 + 额外拒符号链接/重名/越界文件）：
 * - 拒 `..`、绝对路径、反斜杠、NUL、符号链接与特殊文件
 * - 限文件数 ≤ 2000，解压总大小 ≤ 200MB
 * - 仅允许 manifest.json、entries.json 与 attachments/<uid>.<ext>
 */
export function readAndValidateImportZip(buf: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    if (buf.length === 0) {
      reject(new AppError('VALIDATION', '导入文件为空'));
      return;
    }
    if (buf.length > MAX_IMPORT_ZIP_BYTES) {
      reject(new AppError('VALIDATION', '导入包不能超过 200MB'));
      return;
    }

    try {
      yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) {
        reject(new AppError('VALIDATION', '无效的 zip 压缩包'));
        return;
      }

      let settled = false;
      const files = new Map<string, Buffer>();
      let totalBytes = 0;
      let fileCount = 0;

      const fail = (e: unknown) => {
        if (settled) return;
        settled = true;
        try {
          zip.close();
        } catch {
          /* ignore */
        }
        if (e instanceof AppError) {
          reject(e);
        } else {
          const msg = e instanceof Error ? e.message : '无效的 zip 压缩包';
          reject(new AppError('VALIDATION', `无效的 zip 压缩包：${msg}`));
        }
      };

      zip.on('error', (e) => fail(e));
      zip.on('end', () => {
        if (settled) return;
        settled = true;
        resolve(files);
      });

      zip.on('entry', (entry: yauzl.Entry) => {
        try {
          const name = validateZipEntryName(entry.fileName);
          checkNotSymlinkOrSpecial(entry, name);

          // 跳过目录项（路径和属性已校验）
          if (name.endsWith('/')) {
            zip.readEntry();
            return;
          }

          fileCount += 1;
          if (fileCount > MAX_IMPORT_FILES) {
            fail(new AppError('VALIDATION', `压缩包文件数超过上限（${MAX_IMPORT_FILES}）`));
            return;
          }
          if (files.has(name)) {
            fail(new AppError('VALIDATION', `压缩包存在重复条目：${name}`));
            return;
          }

          const isJsonMeta = name === 'manifest.json' || name === 'entries.json';
          const isAttachment = ATTACHMENT_PATH_RE.test(name);
          if (!isJsonMeta && !isAttachment) {
            fail(new AppError('VALIDATION', `压缩包包含不允许的文件：${name}`));
            return;
          }

          const perFileCap = isJsonMeta ? MAX_JSON_ENTRY_BYTES : MAX_IMPORT_ZIP_BYTES;
          if (entry.uncompressedSize > perFileCap) {
            fail(new AppError('VALIDATION', `压缩包条目过大：${name}`));
            return;
          }
          if (totalBytes + entry.uncompressedSize > MAX_IMPORT_ZIP_BYTES) {
            fail(new AppError('VALIDATION', '压缩包解压总大小超过 200MB 上限'));
            return;
          }

          zip.openReadStream(entry, (streamErr, stream) => {
            if (streamErr || !stream) {
              fail(new AppError('VALIDATION', `无法解压条目：${name}`));
              return;
            }
            const chunks: Buffer[] = [];
            let entryBytes = 0;
            stream.on('data', (chunk: Buffer) => {
              entryBytes += chunk.length;
              totalBytes += chunk.length;
              if (entryBytes > perFileCap) {
                stream.destroy();
                fail(new AppError('VALIDATION', `压缩包条目过大：${name}`));
                return;
              }
              if (totalBytes > MAX_IMPORT_ZIP_BYTES) {
                stream.destroy();
                fail(new AppError('VALIDATION', '压缩包解压总大小超过 200MB 上限'));
                return;
              }
              chunks.push(chunk);
            });
            stream.on('error', (e) => fail(e));
            stream.on('end', () => {
              if (settled) return;
              files.set(name, Buffer.concat(chunks));
              zip.readEntry();
            });
          });
        } catch (e) {
          fail(e);
        }
      });

      zip.readEntry();
      });
    } catch (e) {
      reject(new AppError('VALIDATION', `无效的 zip 压缩包：${e instanceof Error ? e.message : '解析失败'}`));
    }
  });
}

function downgradeVisibility(rawIn: string): {
  visibility: Visibility;
  downgraded: boolean;
  preservedPublic: boolean;
} {
  const raw = String(normalizeVisibility(rawIn)); // 旧导出包里的 registered / friends 按 public 处理
  if (!VISIBILITIES.includes(raw as Visibility)) {
    throw new AppError('VALIDATION', `不支持的可见性：${rawIn}`);
  }
  if (raw === 'couple') {
    return { visibility: 'private', downgraded: true, preservedPublic: false };
  }
  return { visibility: raw as Visibility, downgraded: false, preservedPublic: raw === 'public' };
}

function setEntryTags(conn: Db, entryId: number, tags: string[]): void {
  const unique = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
  if (unique.length === 0) return;
  const insTag = conn.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
  const selTag = conn.prepare('SELECT id FROM tags WHERE name = ?');
  const insLink = conn.prepare('INSERT OR IGNORE INTO entry_tags (entry_id, tag_id) VALUES (?, ?)');
  for (const t of unique) {
    insTag.run(t);
    const row = selTag.get(t) as { id: number };
    insLink.run(entryId, row.id);
  }
}

export interface ImportResult {
  entry_count: number;
  skipped_entries: number;
  comment_count: number;
  skipped_comments: number;
  attachment_count: number;
  skipped_attachments: number;
  downgraded_to_private: number;
  preserved_public: number;
  visibility_summary: {
    private: number;
    public: number;
  };
}

/**
 * 将导出包还原到当前登录账号：
 * - 按 client_id / uid / source_uid 去重，可重复导入
 * - 可见性安全降级：couple 一律改为 private；public 保留并在响应中列出数量（旧包里的 registered / friends 按 public 处理）
 * - 附件写入本地磁盘并挂在对应条目上；若事务失败清理已写入的磁盘文件
 */
/** 导入限流：每用户 10 分钟 1 次 + 全实例互斥（导入是重 IO）。 */
const importCooldowns = new Map<number, number>();
let importRunning = false;
const IMPORT_COOLDOWN_MS = 10 * 60 * 1000;

function checkAndConsumeImportRateLimit(userId: number): number {
  const now = exportNowMs();
  const until = importCooldowns.get(userId) ?? 0;
  if (until > now) return Math.ceil((until - now) / 1000);
  importCooldowns.set(userId, now + IMPORT_COOLDOWN_MS);
  return 0;
}

export function resetImportRateLimitForTest(userId?: number): void {
  if (userId === undefined) importCooldowns.clear();
  else importCooldowns.delete(userId);
}

export async function importUserArchive(userId: number, zipBuf: Buffer): Promise<ImportResult> {
  const retryAfterSec = checkAndConsumeImportRateLimit(userId);
  if (retryAfterSec > 0) {
    throw new AppError('RATE_LIMITED', '导入过于频繁，请 10 分钟后再试', { retry_after: retryAfterSec });
  }
  if (importRunning) throw new AppError('RATE_LIMITED', '另一个导入还在进行，请稍后再试');
  importRunning = true;
  try {
    return await importUserArchiveInner(userId, zipBuf);
  } finally {
    importRunning = false;
  }
}

async function importUserArchiveInner(userId: number, zipBuf: Buffer): Promise<ImportResult> {
  const files = await readAndValidateImportZip(zipBuf);

  const manifestBuf = files.get('manifest.json');
  const entriesBuf = files.get('entries.json');
  if (!manifestBuf || !entriesBuf) {
    throw new AppError('VALIDATION', '导出包缺少 manifest.json 或 entries.json');
  }

  let rawManifest: unknown;
  let rawEntries: unknown;
  try {
    rawManifest = JSON.parse(manifestBuf.toString('utf8'));
    rawEntries = JSON.parse(entriesBuf.toString('utf8'));
  } catch {
    throw new AppError('VALIDATION', '导出包 JSON 格式损坏');
  }

  const parsedManifest = ManifestSchema.safeParse(rawManifest);
  if (!parsedManifest.success) {
    throw new AppError('VALIDATION', 'manifest.json 校验失败：' + parsedManifest.error.issues[0]?.message);
  }
  const parsedEntries = EntriesPayloadSchema.safeParse(rawEntries);
  if (!parsedEntries.success) {
    throw new AppError('VALIDATION', 'entries.json 校验失败：' + parsedEntries.error.issues[0]?.message);
  }

  const { entries, comments } = parsedEntries.data;

  // 预校验所有附件均存在于压缩包中
  for (const e of entries) {
    if (!ALLOWED_IMPORT_KINDS.has(e.kind)) {
      throw new AppError('VALIDATION', `不支持的条目类型：${e.kind}`);
    }
    for (const att of e.attachments) {
      if (!files.has(att.path)) {
        throw new AppError('VALIDATION', `缺少附件文件：${att.path}`);
      }
    }
  }

  const result: ImportResult = {
    entry_count: 0,
    skipped_entries: 0,
    comment_count: 0,
    skipped_comments: 0,
    attachment_count: 0,
    skipped_attachments: 0,
    downgraded_to_private: 0,
    preserved_public: 0,
    visibility_summary: { private: 0, public: 0 },
  };

  const uidMap = new Map<string, string>();
  const writtenStorageKeys: string[] = [];

  try {
    tx(() => {
      const conn = getDb();
      const seenUids = new Set<string>();
      const seenClientIds = new Set<string>();

      for (const e of entries) {
        // 1. 去重：按 client_id / uid / source_uid（同账号重复导入或包内重复）
        let existing: { id: number; uid: string } | undefined;
        if (e.client_id) {
          existing = conn
            .prepare('SELECT id, uid FROM entries WHERE author_id = ? AND client_id = ?')
            .get(userId, e.client_id) as { id: number; uid: string } | undefined;
        }
        if (!existing) {
          existing = conn
            .prepare('SELECT id, uid FROM entries WHERE author_id = ? AND (uid = ? OR source_uid = ?)')
            .get(userId, e.uid, e.uid) as { id: number; uid: string } | undefined;
        }

        const dupInBatch = seenUids.has(e.uid) || (e.client_id ? seenClientIds.has(e.client_id) : false);
        if (existing || dupInBatch) {
          if (existing) uidMap.set(e.uid, existing.uid);
          result.skipped_entries += 1;
          continue;
        }

        seenUids.add(e.uid);
        if (e.client_id) seenClientIds.add(e.client_id);

        // 2. 可见性安全降级：couple 一律改为 private；public 保留并计数
        const vis = downgradeVisibility(e.visibility);
        // 2b. 胶囊导入同样走创建校验：已解锁的不要求未来时间
        if (e.kind === 'capsule') validateCapsule('capsule', vis.visibility, e.locked_until ?? null, false);
        if (vis.downgraded) result.downgraded_to_private += 1;
        if (vis.preservedPublic) result.preserved_public += 1;
        if (vis.visibility === 'private' || vis.visibility === 'public') {
          result.visibility_summary[vis.visibility] += 1;
        }

        // 3. UID 冲突检测：若不同账号已占用该 uid，则生成新 uid 同时用 source_uid 保留溯源去重
        const uidConflict = conn.prepare('SELECT 1 FROM entries WHERE uid = ?').get(e.uid);
        const finalUid = uidConflict ? newUid() : e.uid;
        uidMap.set(e.uid, finalUid);

        const now = nowSec();
        const createdAt = e.created_at ?? now;
        const updatedAt = e.updated_at ?? createdAt;
        // 导入的 question 条目绝不动态挂接当前站点的 question_answers，剥离 question_uid 防跨情侣关联
        let sanitizedRefs = e.refs;
        if (e.kind === 'question' && sanitizedRefs && typeof sanitizedRefs === 'object' && 'question_uid' in sanitizedRefs) {
          const copy = { ...(sanitizedRefs as Record<string, unknown>) };
          delete copy.question_uid;
          sanitizedRefs = copy;
        }
        const refsJson = sanitizedRefs && Object.keys(sanitizedRefs).length > 0 ? JSON.stringify(sanitizedRefs) : '{}';

        const normalizedKind = e.kind === 'plan' ? 'memo' : e.kind;
        const normalizedPlan = e.kind === 'plan' || e.is_plan ? 1 : 0;

        const inserted = conn
          .prepare(
            `INSERT INTO entries (
              uid, client_id, author_id, couple_id, kind, title, content,
              occurred_at, created_at, updated_at, updated_at_ms,
              visibility, state, pinned, locked_until,
              mood, location_name, lat, lng, refs,
              source, source_uid, is_plan
            ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?)`,
          )
          .run(
            finalUid,
            e.client_id ?? null,
            userId,
            normalizedKind,
            e.title ?? '',
            e.content,
            e.occurred_at,
            createdAt,
            updatedAt,
            updatedAt * 1000,
            vis.visibility,
            e.state,
            e.pinned ? 1 : 0,
            e.locked_until ?? null,
            e.mood ?? '',
            e.location?.name ?? null,
            e.location?.lat ?? null,
            e.location?.lng ?? null,
            refsJson,
            e.uid,
            normalizedPlan,
          );

        const entryId = Number(inserted.lastInsertRowid);
        if (e.tags && e.tags.length > 0) setEntryTags(conn, entryId, e.tags);
        recordChange({ entity: 'entry', entityUid: finalUid, op: 'upsert', authorId: userId, coupleId: null, visibility: vis.visibility, actorId: userId }, conn);
        result.entry_count += 1;

        // 4. 导入挂在该条目上的附件（含 512MB 用户配额与图片魔数校验）
        const USER_QUOTA_BYTES = 512 * 1024 * 1024;
        let usedBytes = (
          conn.prepare('SELECT COALESCE(SUM(size_bytes),0) AS n FROM attachments WHERE uploader_id = ?').get(userId) as { n: number }
        ).n;
        for (const att of e.attachments) {
          if (att.client_id) {
            const dupAtt = conn
              .prepare('SELECT 1 FROM attachments WHERE uploader_id = ? AND client_id = ?')
              .get(userId, att.client_id);
            if (dupAtt) {
              result.skipped_attachments += 1;
              continue;
            }
          }
          const data = files.get(att.path)!;
          // 导入的附件 MIME 重走白名单 + 魔数校验：防导入包绕过类型检查或伪造图片
          let finalMime = (att.mime_type || '').toLowerCase();
          if (!isAllowedMime(finalMime)) {
            result.skipped_attachments += 1;
            continue;
          }
          if (isImageMime(finalMime)) {
            const sniffed = sniffImageMime(data);
            if (!sniffed) {
              result.skipped_attachments += 1;
              continue;
            }
            if (sniffed !== finalMime && !(sniffed === 'image/heic' && (finalMime === 'image/heif' || finalMime === 'image/heic'))) {
              finalMime = sniffed;
            }
          }
          if (usedBytes + data.length > USER_QUOTA_BYTES) {
            throw new AppError('VALIDATION', '导入附件将超出 512MB 存储上限');
          }
          usedBytes += data.length;
          const sha256 = crypto.createHash('sha256').update(data).digest('hex');
          const attConflict = conn.prepare('SELECT 1 FROM attachments WHERE uid = ?').get(att.uid);
          const finalAttUid = attConflict ? newUid() : att.uid;
          const safeName = path.basename(att.filename || 'file').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').slice(0, 120) || 'file';
          const ext = attachmentExt(safeName, finalMime);
          const d = new Date((att.created_at ?? now) * 1000);
          const ym = path.posix.join(String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'));
          const storageKey = path.posix.join('uploads', ym, `${finalAttUid}${ext}`);

          localDisk.put(storageKey, data);
          writtenStorageKeys.push(storageKey);

          conn
            .prepare(
              `INSERT INTO attachments (
                uid, entry_uid, uploader_id, filename, mime_type, size_bytes,
                width, height, storage_key, sha256, source, client_id, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?)`,
            )
            .run(
              finalAttUid,
              finalUid,
              userId,
              safeName,
              finalMime,
              data.length,
              att.width ?? null,
              att.height ?? null,
              storageKey,
              sha256,
              att.client_id ?? null,
              att.created_at ?? now,
            );
          result.attachment_count += 1;
        }
      }

      // 5. 导入本人写的评论（去重，且不挂到他人条目下）
      const seenCommentUids = new Set<string>();
      const seenCommentClientIds = new Set<string>();
      for (const c of comments) {
        let existing: { id: number } | undefined;
        if (c.client_id) {
          existing = conn
            .prepare('SELECT id FROM entries WHERE author_id = ? AND client_id = ?')
            .get(userId, c.client_id) as { id: number } | undefined;
        }
        if (!existing) {
          existing = conn
            .prepare('SELECT id FROM entries WHERE author_id = ? AND (uid = ? OR source_uid = ?)')
            .get(userId, c.uid, c.uid) as { id: number } | undefined;
        }
        const dupInBatch =
          seenCommentUids.has(c.uid) || (c.client_id ? seenCommentClientIds.has(c.client_id) : false);
        if (existing || dupInBatch) {
          result.skipped_comments += 1;
          continue;
        }

        let targetParentUid: string | null = uidMap.get(c.parent_uid) ?? null;
        if (!targetParentUid) {
          const parentRow = conn
            .prepare('SELECT author_id, uid FROM entries WHERE uid = ?')
            .get(c.parent_uid) as { author_id: number; uid: string } | undefined;
          if (parentRow && parentRow.author_id !== userId) {
            // 严禁把导入评论挂到他人条目下
            result.skipped_comments += 1;
            continue;
          }
          // 父条目不存在（评论的是伴侣的条目，导出只含本人内容）：保留内容，parent 置空不落悬空引用
          targetParentUid = parentRow ? c.parent_uid : null;
        }

        seenCommentUids.add(c.uid);
        if (c.client_id) seenCommentClientIds.add(c.client_id);

        const uidConflict = conn.prepare('SELECT 1 FROM entries WHERE uid = ?').get(c.uid);
        const finalCommentUid = uidConflict ? newUid() : c.uid;
        const now = nowSec();
        const occurredAt = c.occurred_at ?? c.created_at ?? now;
        const createdAt = c.created_at ?? occurredAt;

        conn
          .prepare(
            `INSERT INTO entries (
              uid, client_id, author_id, couple_id, kind, parent_uid, title, content,
              occurred_at, created_at, updated_at, updated_at_ms,
              visibility, state, pinned, refs, source, source_uid
            ) VALUES (?, ?, ?, NULL, 'comment', ?, '', ?, ?, ?, ?, ?, 'private', 'normal', 0, '{}', 'import', ?)`,
          )
          .run(
            finalCommentUid,
            c.client_id ?? null,
            userId,
            targetParentUid,
            c.content,
            occurredAt,
            createdAt,
            createdAt,
            createdAt * 1000,
            c.uid,
          );
        recordChange({ entity: 'entry', entityUid: finalCommentUid, op: 'upsert', authorId: userId, visibility: 'private', actorId: userId }, conn);
        result.comment_count += 1;
      }
    });
  } catch (e) {
    for (const k of writtenStorageKeys) localDisk.remove(k);
    throw e;
  }

  return result;
}
