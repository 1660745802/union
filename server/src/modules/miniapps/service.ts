import path from 'node:path';
import fs from 'node:fs';
import yauzl from 'yauzl';
import { AppError, notFound } from '../../kernel/errors.js';
import { getDb, type Db, tx } from '../../kernel/db/index.js';
import { nowSec, nowMs } from '../../kernel/clock.js';
import { newUid } from '../../kernel/ids.js';
import { config } from '../../config.js';
import { effectiveActiveCoupleOf } from '../../kernel/access/index.js';
import { entryScope } from '../../kernel/access/scope.js';
import { recordChange } from '../../kernel/sync.js';
import crypto from 'node:crypto';
import { createEntry } from '../entries/service.js';
import { CAPABILITIES } from './bridge.js';

export type Mode = 'solo' | 'async' | 'realtime' | 'same-screen';

export interface MiniappRow {
  id: number;
  uid: string;
  slug: string;
  name: string;
  version: string;
  entry: string;
  icon: string;
  category: string;
  mode: Mode;
  orientation: string;
  capabilities: string;
  manifest: string;
  storage_key: string;
  size_bytes: number;
  version_sha256: string | null;
  prev_version: string | null;
  etag: string | null;
  enabled: number;
  installed_by: number | null;
  installed_at: number;
  updated_at: number;
}

export interface MiniappBrief {
  uid: string;
  slug: string;
  name: string;
  version: string;
  icon: string;
  category: string;
  mode: Mode;
  orientation: string;
  capabilities: string[];
  size_bytes: number;
  installed_at: number;
  sha256: string;
  prev_version: string | null;
  enabled: boolean;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const MAX_FILES = 2000;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const MAX_STATE_VALUE = 64 * 1024;
/** 配额：每 (小应用, 作用域) 的共享存储上限。 */
const MAX_STATE_KEYS = 200;
const MAX_STATE_TOTAL = 1024 * 1024;
/** 同一用户同一小应用两次提交分数的最小间隔（秒）。 */
const SCORE_MIN_INTERVAL = 2;
/** 实时消息：单条最大字节数、每用户每房间 5 秒内最多条数。 */
const MAX_REALTIME_BYTES = 4 * 1024;
const REALTIME_WINDOW_MS = 5_000;
const REALTIME_MAX_IN_WINDOW = 20;
/** timeline.post：每用户每小应用每天最多条数。 */
const TIMELINE_DAILY_LIMIT = 5;

function brief(row: MiniappRow): MiniappBrief {
  return {
    uid: row.uid,
    slug: row.slug,
    name: row.name,
    version: row.version,
    icon: row.icon,
    category: row.category,
    mode: row.mode,
    orientation: row.orientation,
    capabilities: JSON.parse(row.capabilities) as string[],
    size_bytes: row.size_bytes,
    installed_at: row.installed_at,
    sha256: row.version_sha256 ?? '',
    prev_version: row.prev_version,
    enabled: row.enabled === 1,
  };
}

/** 客户端视角：只看得见已上架的。 */
function bySlug(slug: string): MiniappRow {
  const row = getDb().prepare('SELECT * FROM miniapps WHERE slug = ? AND enabled = 1').get(slug) as MiniappRow | undefined;
  if (!row) throw notFound('小应用');
  return row;
}

/** 管理端用：含已下架。 */
function bySlugAny(slug: string): MiniappRow {
  const row = getDb().prepare('SELECT * FROM miniapps WHERE slug = ?').get(slug) as MiniappRow | undefined;
  if (!row) throw notFound('小应用');
  return row;
}

/** 实例内用户 + 可选情侣作用域：未绑定或已互相屏蔽的用户用负数 user id，互不串数据。 */
function scopeOf(userId: number): { scopeId: number; coupleId: number | null; partnerId: number | null } {
  const couple = effectiveActiveCoupleOf(getDb(), userId);
  if (couple) return { scopeId: couple.id, coupleId: couple.id, partnerId: couple.partner_id };
  return { scopeId: -userId, coupleId: null, partnerId: null };
}

function dataRoot(): string {
  return path.join(config().dataDir, 'miniapps');
}

function appDir(slug: string): string {
  return path.join(dataRoot(), slug);
}
/** 历史版本目录：data/miniapps/.versions/<slug>/<version>-<sha12>/ */
function versionDir(slug: string, version: string, sha: string): string {
  return path.join(dataRoot(), '.versions', slug, `${version}-${sha.slice(0, 12)}`);
}
export interface MiniappVersion {
  version: string;
  sha256: string;
  size_bytes: number;
  installed_at: number;
  current: boolean;
}
export function listVersions(slug: string): MiniappVersion[] {
  const row = bySlugAny(slug);
  const rows = getDb()
    .prepare('SELECT version, sha256, size_bytes, installed_at FROM miniapp_versions WHERE slug = ? ORDER BY installed_at DESC, id DESC')
    .all(slug) as Array<{ version: string; sha256: string; size_bytes: number; installed_at: number }>;
  return rows.map((r) => ({ ...r, current: r.sha256 === row.version_sha256 }));
}

// ---------- 列表 / 详情 ----------

export function listApps(_viewerId: number, includeDisabled = false): MiniappBrief[] {
  const sql = includeDisabled
    ? 'SELECT * FROM miniapps ORDER BY installed_at DESC'
    : 'SELECT * FROM miniapps WHERE enabled = 1 ORDER BY installed_at DESC';
  const rows = getDb().prepare(sql).all() as MiniappRow[];
  return rows.map(brief);
}

export function getApp(slug: string, userId: number | null): { app: MiniappBrief; manifest: Record<string, unknown>; scope: { couple: boolean } } {
  const row = bySlug(slug);
  const app = brief(row);
  return {
    app,
    manifest: JSON.parse(row.manifest) as Record<string, unknown>,
    scope: { couple: userId !== null && effectiveActiveCoupleOf(getDb(), userId) !== null },
  };
}

export function appExists(slug: string): MiniappRow | null {
  const row = getDb().prepare('SELECT * FROM miniapps WHERE slug = ? AND enabled = 1').get(slug) as
    | MiniappRow
    | undefined;
  return row ?? null;
}

// ---------- 安装（管理员） ----------

interface Manifest {
  slug?: string;
  name?: string;
  version?: string;
  entry?: string;
  icon?: string;
  category?: string;
  mode?: Mode;
  orientation?: string;
  capabilities?: string[];
  sdkVersion?: number;
  /** 可选：分数上限，超过的提交直接拒绝。 */
  maxScore?: number;
}

function normalizeManifest(raw: Manifest, fallbackSlug: string): Required<Omit<Manifest, 'maxScore'>> & { maxScore: number | null } {
  const slug = String(raw.slug ?? fallbackSlug).toLowerCase();
  if (!SLUG_RE.test(slug)) throw new AppError('VALIDATION', `slug 不合法：${slug}`);
  const version = String(raw.version ?? '1.0.0');
  if (!VERSION_RE.test(version)) throw new AppError('VALIDATION', 'version 需要 x.y.z');
  const entry = String(raw.entry ?? 'index.html').replace(/^\/+/, '');
  if (!entry || entry.includes('..')) throw new AppError('VALIDATION', 'entry 不合法');
  const capabilities = (raw.capabilities ?? []).map(String).filter((c) => CAPABILITIES.has(c));
  const mode = (['solo', 'async', 'realtime', 'same-screen'] as const).includes(raw.mode as Mode)
    ? (raw.mode as Mode)
    : 'solo';
  return {
    slug,
    name: String(raw.name ?? slug).slice(0, 40) || slug,
    version,
    entry,
    icon: String(raw.icon ?? ''),
    category: String(raw.category ?? 'game').slice(0, 24),
    mode,
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    capabilities,
    sdkVersion: 1,
    maxScore: typeof raw.maxScore === 'number' && Number.isFinite(raw.maxScore) && raw.maxScore > 0 ? raw.maxScore : null,
  };
}

function writeFilesAt(dir: string, files: Map<string, Buffer>): void {
  // 先写临时目录再原子替换，避免半更新状态被 iframe 读到
  const tmp = `${dir}.tmp-${Date.now()}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [rel, buf] of files) {
    const target = path.join(tmp, rel);
    if (!target.startsWith(tmp)) throw new AppError('VALIDATION', `非法路径：${rel}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
  }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
}
function writeFiles(slug: string, files: Map<string, Buffer>): void {
  writeFilesAt(appDir(slug), files);
}
/** 回滚到某个历史版本（默认回滚到上一个版本）。 */
export function rollbackApp(adminId: number, slug: string, version?: string): MiniappBrief {
  const row = bySlugAny(slug);
  const db = getDb();
  const target = version
    ? (db.prepare('SELECT * FROM miniapp_versions WHERE slug = ? AND version = ? ORDER BY id DESC LIMIT 1').get(slug, version) as VersionRow | undefined)
    : (db.prepare('SELECT * FROM miniapp_versions WHERE slug = ? AND sha256 <> ? ORDER BY id DESC LIMIT 1').get(slug, row.version_sha256 ?? '') as VersionRow | undefined);
  if (!target) throw new AppError('NOT_FOUND', version ? '没有该版本的记录' : '没有可回滚的历史版本');
  if (target.sha256 === row.version_sha256) throw new AppError('CONFLICT', '当前已经是该版本');
  const dir = path.join(config().dataDir, target.dir);
  if (!fs.existsSync(dir)) throw new AppError('CONFLICT', '该版本的文件已不存在，无法回滚');
  const files = new Map<string, Buffer>();
  const walk = (base: string, prefix: string): void => {
    for (const name of fs.readdirSync(base)) {
      const abs = path.join(base, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      if (fs.statSync(abs).isDirectory()) walk(abs, rel);
      else files.set(rel, fs.readFileSync(abs));
    }
  };
  walk(dir, '');
  writeFiles(slug, files);
  // 从目标版本的 manifest 还原入口、元数据与声明能力，防止回滚后残留高版本权限
  const targetManifest = (() => {
    try {
      return JSON.parse(target.manifest) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  const restoredEntry = typeof targetManifest.entry === 'string' && targetManifest.entry.trim() ? targetManifest.entry.trim() : row.entry;
  const restoredIcon = typeof targetManifest.icon === 'string' ? targetManifest.icon : row.icon;
  const restoredCategory = typeof targetManifest.category === 'string' && targetManifest.category.trim() ? targetManifest.category.trim() : row.category;
  const restoredMode =
    targetManifest.mode === 'solo' ||
    targetManifest.mode === 'async' ||
    targetManifest.mode === 'realtime' ||
    targetManifest.mode === 'same-screen'
      ? targetManifest.mode
      : row.mode;
  const restoredOrientation =
    targetManifest.orientation === 'portrait' || targetManifest.orientation === 'landscape' || targetManifest.orientation === 'any'
      ? targetManifest.orientation
      : row.orientation;
  const restoredCaps = Array.isArray(targetManifest.capabilities)
    ? targetManifest.capabilities.filter((c): c is string => typeof c === 'string' && CAPABILITIES.has(c))
    : [];
  const now = nowSec();
  tx(() => {
    const conn = getDb();
    conn
      .prepare(
        `UPDATE miniapps SET version = ?, entry = ?, icon = ?, category = ?, mode = ?, orientation = ?,
           capabilities = ?, manifest = ?, size_bytes = ?, installed_by = ?, updated_at = ?,
           version_sha256 = ?, prev_version = ?, etag = ?
         WHERE slug = ?`,
      )
      .run(
        target.version,
        restoredEntry,
        restoredIcon,
        restoredCategory,
        restoredMode,
        restoredOrientation,
        JSON.stringify(restoredCaps),
        target.manifest,
        target.size_bytes,
        adminId,
        now,
        target.sha256,
        row.version,
        target.sha256,
        slug,
      );
    recordChange({ entity: 'miniapp', entityUid: slug, op: 'upsert', actorId: adminId }, conn);
  });
  return brief(bySlugAny(slug));
}
interface VersionRow {
  version: string;
  sha256: string;
  size_bytes: number;
  manifest: string;
  dir: string;
}

async function readZip(buf: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(new AppError('VALIDATION', '不是合法的 zip 包'));
      const files = new Map<string, Buffer>();
      let total = 0;
      let count = 0;
      zip.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName;
        if (name.endsWith('/')) {
          zip.readEntry();
          return;
        }
        if (name.includes('\0') || name.includes('..') || path.isAbsolute(name) || name.includes('\\')) {
          reject(new AppError('VALIDATION', `包内非法路径：${name}`));
          return;
        }
        // 拒绝符号链接等非普通文件（unix 权限位 0o120000）
        const mode = ((entry.externalFileAttributes >>> 16) & 0o170000) || 0o100000;
        if (mode !== 0o100000) {
          reject(new AppError('VALIDATION', `包内不允许符号链接/特殊文件：${name}`));
          return;
        }
        if (++count > MAX_FILES) {
          reject(new AppError('VALIDATION', `文件数超过 ${MAX_FILES}`));
          return;
        }
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) {
            reject(new AppError('VALIDATION', `读取包内文件失败：${name}`));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => {
            total += c.length;
            if (total > MAX_TOTAL_BYTES) {
              reject(new AppError('VALIDATION', `解压体积超过 ${MAX_TOTAL_BYTES / 1024 / 1024}MB`));
              stream.destroy();
              return;
            }
            chunks.push(c);
          });
          stream.on('end', () => {
            files.set(name, Buffer.concat(chunks));
            zip.readEntry();
          });
          stream.on('error', () => reject(new AppError('VALIDATION', `读取失败：${name}`)));
        });
      });
      zip.on('end', () => { zip.close(); resolve(files); });
      zip.on('error', (e: Error) => {
        zip.close();
        // yauzl 自身会拒绝 ../ 与绝对路径（invalid relative path），统一报"非法路径"
        reject(new AppError('VALIDATION', /relative path|absolute path/i.test(e.message) ? `包内非法路径：${e.message}` : 'zip 解析失败'));
      });
      zip.readEntry();
    });
  });
}

/** 支持 .zip（含 manifest.json 与入口文件）或单个 .html（自动生成 manifest）。 */
export async function installApp(
  adminId: number,
  file: { filename: string; data: Buffer },
): Promise<MiniappBrief> {
  const lower = file.filename.toLowerCase();
  const files = new Map<string, Buffer>();
  let raw: Manifest;
  let fallbackSlug: string;
  if (lower.endsWith('.zip')) {
    const entries = await readZip(file.data);
    // 允许包内套一层目录
    const prefix = detectPrefix([...entries.keys()]);
    for (const [name, buf] of entries) files.set(name.slice(prefix.length), buf);
    const manifestBuf = files.get('manifest.json');
    if (!manifestBuf) throw new AppError('VALIDATION', 'zip 内缺少 manifest.json');
    try {
      raw = JSON.parse(manifestBuf.toString('utf8')) as Manifest;
    } catch {
      throw new AppError('VALIDATION', 'manifest.json 不是合法 JSON');
    }
    fallbackSlug = path.basename(file.filename, '.zip').toLowerCase();
  } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    const base = path.basename(file.filename).replace(/\.html?$/i, '');
    fallbackSlug = base.toLowerCase().replace(/[^a-z0-9-]/g, '-') || 'miniapp';
    files.set('index.html', file.data);
    raw = { name: base, version: '1.0.0', entry: 'index.html', mode: 'solo' };
  } else {
    throw new AppError('VALIDATION', '只支持 .zip 小应用包或单个 .html');
  }
  const m = normalizeManifest(raw, fallbackSlug);
  if (!files.has(m.entry)) throw new AppError('VALIDATION', `包内找不到入口文件 ${m.entry}`);
  if (!m.icon) {
    const html = files.get(m.entry)?.toString('utf8') ?? '';
    const found = html.match(/<link[^>]+rel=["']?icon["']?[^>]*>/i);
    if (found) m.icon = 'data';
  }
  const total = [...files.values()].reduce((n, b) => n + b.length, 0);
  writeFiles(m.slug, files);
  const now = nowSec();
  const sha256 = crypto.createHash('sha256').update(file.data).digest('hex');
  // 保留一份不可变副本，用于回滚
  const vdir = versionDir(m.slug, m.version, sha256);
  writeFilesAt(vdir, files);
  const prev = getDb().prepare('SELECT version FROM miniapps WHERE slug = ?').get(m.slug) as { version: string } | undefined;
  const manifestJson = JSON.stringify({ ...m, sdkVersion: 1 });
  const uid = newUid(12);
  const existing = getDb().prepare('SELECT id FROM miniapps WHERE slug = ?').get(m.slug) as
    | { id: number }
    | undefined;
  tx(() => {
    const conn = getDb();
    if (existing) {
      conn
        .prepare(
          `UPDATE miniapps SET name = ?, version = ?, entry = ?, icon = ?, category = ?, mode = ?, orientation = ?,
             capabilities = ?, manifest = ?, size_bytes = ?, installed_by = ?, updated_at = ?, enabled = 1,
             version_sha256 = ?, prev_version = ?, etag = ?
           WHERE slug = ?`,
        )
        .run(
          m.name,
          m.version,
          m.entry,
          m.icon,
          m.category,
          m.mode,
          m.orientation,
          JSON.stringify(m.capabilities),
          manifestJson,
          total,
          adminId,
          now,
          sha256,
          prev?.version ?? null,
          sha256,
          m.slug,
        );
    } else {
      conn
        .prepare(
          `INSERT INTO miniapps (uid, slug, name, version, entry, icon, category, mode, orientation, capabilities,
             manifest, storage_key, size_bytes, enabled, installed_by, installed_at, updated_at,
             version_sha256, prev_version, etag)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, NULL, ?)`,
        )
        .run(
          uid,
          m.slug,
          m.name,
          m.version,
          m.entry,
          m.icon,
          m.category,
          m.mode,
          m.orientation,
          JSON.stringify(m.capabilities),
          manifestJson,
          `miniapps/${m.slug}`,
          total,
          adminId,
          now,
          now,
          sha256,
          sha256,
        );
    }
    conn
      .prepare(
        `INSERT INTO miniapp_versions (slug, version, sha256, size_bytes, manifest, installed_at, installed_by, dir, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')
         ON CONFLICT(slug, version, sha256) DO UPDATE SET installed_at = excluded.installed_at`,
      )
      .run(m.slug, m.version, sha256, total, manifestJson, now, adminId, path.relative(config().dataDir, vdir));
    recordChange({ entity: 'miniapp', entityUid: m.slug, op: 'upsert', actorId: adminId }, conn);
  });
  return brief(bySlug(m.slug));
}

function detectPrefix(names: string[]): string {
  if (names.length === 0) return '';
  const first = names[0] ?? '';
  const slash = first.indexOf('/');
  if (slash < 0) return '';
  const prefix = first.slice(0, slash + 1);
  return names.every((n) => n.startsWith(prefix)) ? prefix : '';
}

export function setEnabled(adminId: number, slug: string, enabled: boolean): MiniappBrief {
  const row = bySlugAny(slug);
  tx(() => {
    const conn = getDb();
    conn.prepare('UPDATE miniapps SET enabled = ?, updated_at = ? WHERE slug = ?').run(enabled ? 1 : 0, nowSec(), slug);
    recordChange({ entity: 'miniapp', entityUid: row.uid, op: 'upsert', actorId: adminId }, conn);
  });
  return brief(bySlugAny(slug));
}

// ---------- 状态 KV（CAS） ----------

export function getState(userId: number, slug: string): Record<string, { value: string; rev: number }> {
  const app = bySlug(slug);
  requireGrant(userId, app, 'storage');
  const { scopeId } = scopeOf(userId);
  const rows = getDb()
    .prepare('SELECT key, value, rev FROM miniapp_state WHERE miniapp_uid = ? AND scope_id = ?')
    .all(app.uid, scopeId) as Array<{ key: string; value: string; rev: number }>;
  const out: Record<string, { value: string; rev: number }> = {};
  for (const r of rows) out[r.key] = { value: r.value, rev: r.rev };
  return out;
}

export function setState(
  userId: number,
  slug: string,
  key: string,
  value: string,
  expectedRev: number | null,
): { key: string; rev: number } {
  if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)) throw new AppError('VALIDATION', 'key 不合法');
  if (Buffer.byteLength(value) > MAX_STATE_VALUE) throw new AppError('VALIDATION', `value 超过 ${MAX_STATE_VALUE} 字节`);
  const app = bySlug(slug);
  requireGrant(userId, app, 'storage');
  const { scopeId } = scopeOf(userId);
  return tx(() => {
    const conn = getDb();
    const row = conn
      .prepare('SELECT rev FROM miniapp_state WHERE miniapp_uid = ? AND scope_id = ? AND key = ?')
      .get(app.uid, scopeId, key) as { rev: number } | undefined;
    const current = row?.rev ?? 0;
    if (expectedRev !== null && expectedRev !== current) {
      throw new AppError('CONFLICT', '状态已被对方修改，请重新读取', { current_rev: current });
    }
    const usage = conn
      .prepare(
        `SELECT COUNT(*) AS keys, COALESCE(SUM(LENGTH(CAST(value AS BLOB))), 0) AS bytes
           FROM miniapp_state WHERE miniapp_uid = ? AND scope_id = ? AND key <> ?`,
      )
      .get(app.uid, scopeId, key) as { keys: number; bytes: number };
    if (usage.keys + 1 > MAX_STATE_KEYS) throw new AppError('VALIDATION', `共享存储最多 ${MAX_STATE_KEYS} 个键`);
    if (usage.bytes + Buffer.byteLength(value) > MAX_STATE_TOTAL) {
      throw new AppError('VALIDATION', `共享存储总量超过 ${MAX_STATE_TOTAL / 1024}KB`);
    }
    const rev = current + 1;
    conn
      .prepare(
        `INSERT INTO miniapp_state (miniapp_uid, scope_id, key, value, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(miniapp_uid, scope_id, key) DO UPDATE SET value = excluded.value, rev = excluded.rev,
           updated_at = excluded.updated_at`,
      )
      .run(app.uid, scopeId, key, value, rev, nowSec());
    return { key, rev };
  });
}

export function clearState(userId: number, slug: string): { cleared: number } {
  const app = bySlug(slug);
  requireGrant(userId, app, 'storage');
  const { scopeId } = scopeOf(userId);
  const r = getDb()
    .prepare('DELETE FROM miniapp_state WHERE miniapp_uid = ? AND scope_id = ?')
    .run(app.uid, scopeId);
  return { cleared: r.changes };
}

// ---------- 分数 ----------

export function submitScore(
  userId: number,
  slug: string,
  score: number,
  meta: Record<string, unknown> | null,
): { score: number; best: number } {
  if (!Number.isFinite(score)) throw new AppError('VALIDATION', 'score 不合法');
  const app = bySlug(slug);
  requireGrant(userId, app, 'scores');
  const { scopeId } = scopeOf(userId);
  const now = nowSec();
  const maxScore = manifestOf(app).maxScore;
  if (typeof maxScore === 'number' && score > maxScore) throw new AppError('VALIDATION', `分数超过上限 ${maxScore}`);
  const last = getDb()
    .prepare('SELECT MAX(created_at) AS t FROM miniapp_scores WHERE miniapp_uid = ? AND scope_id = ? AND user_id = ?')
    .get(app.uid, scopeId, userId) as { t: number | null };
  if (last.t !== null && now - last.t < SCORE_MIN_INTERVAL) throw new AppError('RATE_LIMITED', '提交太频繁了');
  getDb()
    .prepare('INSERT INTO miniapp_scores (miniapp_uid, scope_id, user_id, score, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(app.uid, scopeId, userId, score, JSON.stringify(meta ?? {}), now);
  const best = getDb()
    .prepare('SELECT MAX(score) AS best FROM miniapp_scores WHERE miniapp_uid = ? AND scope_id = ? AND user_id = ?')
    .get(app.uid, scopeId, userId) as { best: number | null };
  return { score, best: best.best ?? score };
}

export function listScores(userId: number, slug: string, limit = 20): Array<{ username: string; nickname: string; score: number; created_at: number }> {
  const app = bySlug(slug);
  requireGrant(userId, app, 'scores');
  const { scopeId } = scopeOf(userId);
  return getDb()
    .prepare(
      `SELECT u.username AS username, u.nickname AS nickname, s.score AS score, s.created_at AS created_at
         FROM miniapp_scores s JOIN users u ON u.id = s.user_id
        WHERE s.miniapp_uid = ? AND s.scope_id = ?
        ORDER BY s.score DESC, s.created_at DESC LIMIT ?`,
    )
    .all(app.uid, scopeId, Math.min(limit, 100)) as Array<{ username: string; nickname: string; score: number; created_at: number }>;
}

function manifestOf(app: MiniappRow): { maxScore?: number } {
  try {
    return JSON.parse(app.manifest) as { maxScore?: number };
  } catch {
    return {};
  }
}

// ---------- 能力授权（按作用域：换伴侣/解绑后失效） ----------

export function grantCapability(userId: number, slug: string, capability: string): { capability: string } {
  const app = bySlug(slug);
  const caps = JSON.parse(app.capabilities) as string[];
  if (!caps.includes(capability)) throw new AppError('FORBIDDEN', `该小应用未申请能力 ${capability}`);
  const { scopeId } = scopeOf(userId);
  getDb()
    .prepare(
      `INSERT INTO miniapp_grants (miniapp_uid, scope_id, user_id, capability, granted_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(miniapp_uid, scope_id, user_id, capability) DO UPDATE SET granted_at = excluded.granted_at`,
    )
    .run(app.uid, scopeId, userId, capability, nowSec());
  return { capability };
}

export function revokeCapability(userId: number, slug: string, capability: string): { capability: string; revoked: boolean } {
  const app = bySlug(slug);
  const { scopeId } = scopeOf(userId);
  const res = getDb()
    .prepare('DELETE FROM miniapp_grants WHERE miniapp_uid = ? AND scope_id = ? AND user_id = ? AND capability = ?')
    .run(app.uid, scopeId, userId, capability);
  if (capability === 'realtime') disconnectUser(userId);
  return { capability, revoked: res.changes > 0 };
}

export function listGrants(userId: number, slug: string): string[] {
  const app = bySlug(slug);
  const declared = new Set(JSON.parse(app.capabilities) as string[]);
  return (
    getDb()
      .prepare('SELECT capability FROM miniapp_grants WHERE miniapp_uid = ? AND scope_id = ? AND user_id = ?')
      .all(app.uid, scopeOf(userId).scopeId, userId) as Array<{ capability: string }>
  )
    .map((r) => r.capability)
    .filter((c) => declared.has(c));
}

function requireGrant(userId: number, app: MiniappRow, capability: string): void {
  const declared = JSON.parse(app.capabilities) as string[];
  if (!declared.includes(capability)) throw new AppError('FORBIDDEN', `该小应用未声明能力 ${capability}`);
  const granted = getDb()
    .prepare('SELECT 1 AS x FROM miniapp_grants WHERE miniapp_uid = ? AND scope_id = ? AND user_id = ? AND capability = ?')
    .get(app.uid, scopeOf(userId).scopeId, userId, capability);
  if (!granted) throw new AppError('FORBIDDEN', `需要用户授权 ${capability}`);
}

// ---------- 能力：照片 / 时间轴 ----------

export function photosRandom(userId: number, slug: string, count = 1): Array<{ uid: string; url: string; width: number | null; height: number | null; created_at: number }> {
  const app = bySlug(slug);
  requireGrant(userId, app, 'photos');
  const { coupleId } = scopeOf(userId);
  if (!coupleId) throw new AppError('FORBIDDEN', '未绑定情侣，无法读取共享照片');
  const n = Math.min(Math.max(count, 1), 5);
  const scope = entryScope(getDb(), userId, nowSec());
  const full = scope.fullWhere('e');
  const rows = getDb()
    .prepare(
      `SELECT a.uid AS uid, a.width AS width, a.height AS height, a.created_at AS created_at
         FROM attachments a JOIN entries e ON e.uid = a.entry_uid
        WHERE e.visibility = 'couple' AND e.couple_id = ? AND e.state = 'normal'
          AND e.kind <> 'capsule' AND e.kind <> 'comment' AND a.mime_type LIKE 'image/%'
          AND ${full.sql}
        ORDER BY RANDOM() LIMIT ?`,
    )
    .all(coupleId, ...full.params, n) as Array<{ uid: string; width: number | null; height: number | null; created_at: number }>;
  return rows.map((r) => ({ ...r, url: `/api/v1/attachments/${r.uid}` }));
}

export function timelinePost(
  userId: number,
  slug: string,
  content: string,
  attachmentUids: string[] = [],
): { uid: string } {
  const app = bySlug(slug);
  requireGrant(userId, app, 'timeline');
  const text = String(content ?? '').trim().slice(0, 500);
  if (!text) throw new AppError('VALIDATION', '内容不能为空');
  const { coupleId } = scopeOf(userId);
  if (!coupleId) throw new AppError('FORBIDDEN', '未绑定情侣，无法投递到并集时间轴');
  const today = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM entries
        WHERE author_id = ? AND source = 'miniapp' AND source_uid LIKE ? AND created_at >= ?`,
    )
    .get(userId, `miniapp:${app.slug}:%`, nowSec() - 86_400) as { n: number };
  if (today.n >= TIMELINE_DAILY_LIMIT) throw new AppError('RATE_LIMITED', `「${app.name}」今天已经发了 ${TIMELINE_DAILY_LIMIT} 条`);
  const entry = createEntry(userId, {
    refs: { miniapp: { slug: app.slug, name: app.name } },
    kind: 'memo',
    content: text,
    visibility: 'couple',
    source: 'miniapp',
    source_uid: `miniapp:${app.slug}:${newUid(8)}`,
    attachment_uids: attachmentUids.slice(0, 3),
  });
  return { uid: entry.uid };
}

// ---------- 实时通道（SSE，房间 = 小应用 + 作用域） ----------

type Subscriber = { userId: number; write: (chunk: string) => void; close: () => void };
const rooms = new Map<string, Set<Subscriber>>();
/** SSE 连接上限：每房间最多 8 条、全局最多 200 条，超过直接拒绝，避免单实例被连接打满。 */
const MAX_ROOM_CONNECTIONS = 8;
const MAX_TOTAL_CONNECTIONS = 200;
function totalConnections(): number {
  let n = 0;
  for (const set of rooms.values()) n += set.size;
  return n;
}

/** 主动断开指定用户的全部实时 SSE 连接（拉黑/解绑/停用账号/修改密码/撤销 realtime 授权时调用）。 */
export function disconnectUser(userId: number): void {
  for (const [key, set] of [...rooms.entries()]) {
    let changed = false;
    for (const s of [...set]) {
      if (s.userId === userId) {
        set.delete(s);
        changed = true;
        try {
          s.close();
        } catch {
          /* ignore */
        }
      }
    }
    if (set.size === 0) rooms.delete(key);
    else if (changed) broadcast(key, { type: 'presence', count: set.size });
  }
}

/** 服务优雅停机时断开所有 SSE 长连接，避免阻塞 HTTP server 关闭。 */
export function disconnectAll(): void {
  for (const set of [...rooms.values()]) {
    for (const s of [...set]) {
      try {
        s.close();
      } catch {
        /* ignore */
      }
    }
  }
  rooms.clear();
}

function roomKey(uid: string, scopeId: number): string {
  return `${uid}:${scopeId}`;
}

export function subscribe(
  userId: number,
  slug: string,
  sub: Omit<Subscriber, 'userId'>,
): { room: string; scopeId: number; leave: () => void } {
  const app = bySlug(slug);
  requireGrant(userId, app, 'realtime');
  const { scopeId } = scopeOf(userId);
  const key = roomKey(app.uid, scopeId);
  const set = rooms.get(key) ?? new Set<Subscriber>();
  if (set.size >= MAX_ROOM_CONNECTIONS) throw new AppError('RATE_LIMITED', '该小应用房间的实时连接已满');
  if (totalConnections() >= MAX_TOTAL_CONNECTIONS) throw new AppError('RATE_LIMITED', '实时连接数已达上限，请稍后再试');
  if (!rooms.has(key)) rooms.set(key, set);
  const entry: Subscriber = { userId, ...sub };
  set.add(entry);
  broadcast(key, { type: 'presence', count: set.size, user_id: userId }, entry);
  return {
    room: key,
    scopeId,
    leave: () => {
      if (!set.delete(entry)) return;
      if (set.size === 0) rooms.delete(key);
      else broadcast(key, { type: 'presence', count: set.size });
    },
  };
}

function broadcast(key: string, payload: unknown, except?: Subscriber): void {
  const set = rooms.get(key);
  if (!set) return;
  const chunk = `data: ${JSON.stringify(payload)}\n\n`;
  for (const s of set) {
    if (s === except) continue;
    s.write(chunk);
  }
}

const sendLog = new Map<string, number[]>();
export function publish(userId: number, slug: string, payload: unknown): { delivered: number } {
  const app = bySlug(slug);
  requireGrant(userId, app, 'realtime');
  const { scopeId } = scopeOf(userId);
  const key = roomKey(app.uid, scopeId);
  const size = Buffer.byteLength(JSON.stringify(payload ?? null));
  if (size > MAX_REALTIME_BYTES) throw new AppError('VALIDATION', `实时消息超过 ${MAX_REALTIME_BYTES} 字节`);
  const now = nowMs();
  const logKey = `${key}:${userId}`;
  const recent = (sendLog.get(logKey) ?? []).filter((t) => now - t < REALTIME_WINDOW_MS);
  if (recent.length >= REALTIME_MAX_IN_WINDOW) throw new AppError('RATE_LIMITED', '消息发得太快了');
  recent.push(now);
  sendLog.set(logKey, recent);
  const set = rooms.get(key);
  if (!set) return { delivered: 0 };
  const chunk = `data: ${JSON.stringify({ type: 'message', from: userId, payload, at: nowMs() })}\n\n`;
  let delivered = 0;
  for (const s of set) {
    s.write(chunk);
    delivered++;
  }
  return { delivered };
}

export function roomPresence(userId: number, slug: string): { count: number } {
  const app = bySlug(slug);
  requireGrant(userId, app, 'realtime');
  const { scopeId } = scopeOf(userId);
  return { count: rooms.get(roomKey(app.uid, scopeId))?.size ?? 0 };
}
