import path from 'node:path';
import { getDb, tx } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { newUid } from '../../kernel/ids.js';
import { AppError } from '../../kernel/errors.js';
import { localDisk } from '../../kernel/storage.js';
import { canServeAttachment, entryViewMode } from '../../kernel/access/index.js';
import { getEntryByUid } from '../entries/service.js';
import { readExifCapturedAt } from './exif.js';

export interface AttachmentRow {
  id: number;
  uid: string;
  uploader_id: number;
  entry_uid: string | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  storage_key: string;
  thumb_key: string | null;
  captured_at: number | null;
  created_at: number;
}

/** 精确 MIME 白名单：不用前缀匹配，杜绝 image/svg+xml 等可执行内容（存储型 XSS 面）。 */
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']);
const ALLOWED_MEDIA_MIMES = new Set([
  ...ALLOWED_IMAGE_MIMES,
  'video/mp4', 'video/webm', 'video/quicktime',
  'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/aac',
]);
const ALLOWED_OTHER = new Set(['application/pdf', 'application/zip', 'text/plain', 'text/markdown']);

export function isImageMime(mime: string): boolean {
  return ALLOWED_IMAGE_MIMES.has((mime || '').toLowerCase());
}

export function isAllowedMime(mime: string): boolean {
  const m = (mime || '').toLowerCase();
  return ALLOWED_MEDIA_MIMES.has(m) || ALLOWED_OTHER.has(m);
}

/** 按文件头（魔数）嗅探真实图片类型；认不出的返回 null。 */
export function sniffImageMime(data: Buffer): string | null {
  if (data.length < 12) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.subarray(0, 6).toString('latin1') === 'GIF87a' || data.subarray(0, 6).toString('latin1') === 'GIF89a') return 'image/gif';
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  // ISO BMFF（heic/heif/avif）：offset 4 是 ftyp box，brand 在 offset 8
  if (data.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = data.subarray(8, 12).toString('latin1');
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return 'image/heic';
    if (/^(avif|avis)$/.test(brand)) return 'image/avif';
  }
  return null;
}

function safeFilename(name: string): string {
  const base = path.basename(name || 'file').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_');
  return base.slice(0, 120) || 'file';
}


export function createAttachment(
  uploaderId: number,
  file: { filename: string; mimeType: string; data: Buffer; clientId?: string | null },
) {
  const clientId = file.clientId?.trim() || null;
  if (clientId && clientId.length > 64) throw new AppError('VALIDATION', 'client_id 过长');
  if (clientId) {
    // 幂等：同一上传者同一 client_id 只存一份（离线队列重传）
    const existing = getDb()
      .prepare('SELECT * FROM attachments WHERE uploader_id = ? AND client_id = ?')
      .get(uploaderId, clientId) as AttachmentRow | undefined;
    if (existing) return serializeAttachment(existing);
  }
  let mime = (file.mimeType || 'application/octet-stream').toLowerCase();
  if (!isAllowedMime(mime)) throw new AppError('VALIDATION', '不支持的文件类型');
  // 每用户存储配额 512MB
  const used = (getDb().prepare('SELECT COALESCE(SUM(size_bytes),0) AS n FROM attachments WHERE uploader_id = ?').get(uploaderId) as { n: number }).n;
  if (used + file.data.length > 512 * 1024 * 1024) throw new AppError('VALIDATION', '你存的东西已经超过 512MB 了，先删掉一些再传');
  if (isImageMime(mime)) {
    // 声明的图片必须过魔数校验，防伪造 Content-Type 传 html/js（svg 已不在白名单内）
    const sniffed = sniffImageMime(file.data);
    if (!sniffed) throw new AppError('VALIDATION', '文件内容和类型对不上，没接收');
    if (sniffed !== mime && !(sniffed === 'image/heic' && (mime === 'image/heif' || mime === 'image/heic'))) {
      mime = sniffed; // 以真实内容为准（heic/heif 声明可互换）
    }
  }
  const now = nowSec();
  // 拍摄时间：只在 JPEG 上传时读一次 EXIF（解析失败为 null，不影响上传）
  const capturedAt = isImageMime(mime) && mime === 'image/jpeg' ? readExifCapturedAt(file.data) : null;
  const ext = path.extname(file.filename || '').toLowerCase().slice(0, 10);
  const uid = newUid();
  const d = new Date(now * 1000);
  const key = path.posix.join('uploads', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), `${uid}${/^\.[a-z0-9]+$/.test(ext) ? ext : ''}`);
  localDisk.put(key, file.data);
  const db = getDb();
  const res = db
    .prepare(
      `INSERT INTO attachments (uid, uploader_id, entry_uid, filename, mime_type, size_bytes, storage_key, captured_at, created_at, client_id)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(uid, uploaderId, safeFilename(file.filename), mime, file.data.length, key, capturedAt, now, clientId);
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(Number(res.lastInsertRowid)) as AttachmentRow;
  return serializeAttachment(row);
}

function serializeAttachment(row: AttachmentRow) {
  return {
    uid: row.uid,
    filename: row.filename,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    width: row.width,
    height: row.height,
    captured_at: row.captured_at ?? null,
    created_at: row.created_at,
    url: `/api/v1/attachments/${row.uid}`,
  };
}

export function getAttachmentRow(uid: string): AttachmentRow | undefined {
  return getDb().prepare('SELECT * FROM attachments WHERE uid = ?').get(uid) as AttachmentRow | undefined;
}

/** 把已上传（未挂载）的附件挂到条目上。上传者必须是条目作者。 */
export function attachToEntry(userId: number, entryUid: string, attachmentUids: string[]) {
  return tx(() => {
    const db = getDb();
    const entry = getEntryByUid(db, entryUid);
    if (!entry || entry.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
    if (entry.author_id !== userId) throw new AppError('FORBIDDEN', '只有作者可以添加附件');
    for (const auid of attachmentUids) {
      const att = getAttachmentRow(auid);
      if (!att || att.uploader_id !== userId) throw new AppError('NOT_FOUND', '附件不存在');
      if (att.entry_uid !== null && att.entry_uid !== entryUid) throw new AppError('CONFLICT', '附件已属于其他条目');
      db.prepare('UPDATE attachments SET entry_uid = ? WHERE id = ?').run(entryUid, att.id);
    }
    const rows = db.prepare('SELECT uid FROM attachments WHERE entry_uid = ?').all(entryUid) as { uid: string }[];
    return { attachment_uids: rows.map((r) => r.uid) };
  });
}

export function detachFromEntry(userId: number, entryUid: string, attachmentUid: string) {
  return tx(() => {
    const db = getDb();
    const entry = getEntryByUid(db, entryUid);
    if (!entry || entry.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
    if (entry.author_id !== userId) throw new AppError('FORBIDDEN', '只有作者可以移除附件');
    const att = getAttachmentRow(attachmentUid);
    if (!att || att.entry_uid !== entryUid) throw new AppError('NOT_FOUND', '附件不存在');
    db.prepare('UPDATE attachments SET entry_uid = NULL WHERE id = ?').run(att.id);
    return { ok: true };
  });
}

/** 鉴权取流：继承所属条目的可见性；未挂载的附件只有上传者可看。 */
export function readAttachment(viewerId: number | null, uid: string) {
  const db = getDb();
  const att = getAttachmentRow(uid);
  if (!att) throw new AppError('NOT_FOUND', '附件不存在');
  if (canServeAttachment(db, viewerId, att, nowSec()) !== 'full') throw new AppError('NOT_FOUND', '附件不存在');
  if (!localDisk.exists(att.storage_key)) throw new AppError('NOT_FOUND', '附件不存在');
  return {
    row: att,
    data: localDisk.read(att.storage_key),
  };
}

export function deleteAttachment(uploaderId: number, uid: string) {
  return tx(() => {
    const db = getDb();
    const att = getAttachmentRow(uid);
    if (!att) throw new AppError('NOT_FOUND', '附件不存在');
    if (att.uploader_id !== uploaderId) throw new AppError('FORBIDDEN', '无权删除');
    if (att.entry_uid !== null) throw new AppError('CONFLICT', '附件仍挂在条目上，请先在条目中移除');
    db.prepare('DELETE FROM attachments WHERE id = ?').run(att.id);
    localDisk.remove(att.storage_key);
    if (att.thumb_key) localDisk.remove(att.thumb_key);
    return { ok: true };
  });
}


/** 未被条目或头像引用、且超过 maxAgeSec 的附件视为孤儿，连同文件一起删除。 */
export const ORPHAN_MAX_AGE_SEC = 24 * 3600;

export function purgeOrphanAttachments(maxAgeSec = ORPHAN_MAX_AGE_SEC): number {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM attachments a
        WHERE a.entry_uid IS NULL AND a.created_at < ?
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.avatar_attachment_uid = a.uid)`,
    )
    .all(nowSec() - maxAgeSec) as AttachmentRow[];
  for (const r of rows) {
    db.prepare('DELETE FROM attachments WHERE id = ?').run(r.id);
    try {
      localDisk.remove(r.storage_key);
      if (r.thumb_key) localDisk.remove(r.thumb_key);
    } catch {
      /* 文件已不在 */
    }
  }
  return rows.length;
}
