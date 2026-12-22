import { afterCommit, getDb, tx, type Db } from '../../kernel/db/index.js';
import { emit } from '../../kernel/events.js';
import { nowMs, nowSec } from '../../kernel/clock.js';
import { newUid } from '../../kernel/ids.js';
import { AppError } from '../../kernel/errors.js';
import { bumpRev, recordChange } from '../../kernel/sync.js';
import { localDisk } from '../../kernel/storage.js';
import { getUserBriefMap, helperAccountId, findUserById, type UserBrief, type UserRow } from '../../kernel/users.js';
import {
  VISIBILITIES,
  VIS_THRESHOLD,
  activeCoupleBetween,
  canInteractEntry,
  canViewEntry,
  entryViewMode,
  isBlockedEitherWay,
  viewerRank,
  type AccessEntry,
  type Visibility,
} from '../../kernel/access/index.js';
import { entryScope } from '../../kernel/access/scope.js';

export type Kind = 'memo' | 'capsule' | 'question' | 'wish_done' | 'milestone' | 'plan' | 'comment';
export const CREATABLE_KINDS: Kind[] = ['memo', 'capsule', 'question', 'wish_done', 'milestone', 'plan'];

export interface EntryRow {
  id: number;
  uid: string;
  author_id: number;
  kind: Kind;
  parent_uid: string | null;
  title: string;
  content: string;
  occurred_at: number;
  created_at: number;
  updated_at: number;
  updated_at_ms: number;
  state: 'normal' | 'archived';
  visibility: Visibility;
  pinned: number;
  locked_until: number | null;
  location_name: string | null;
  lat: number | null;
  lng: number | null;
  mood: string;
  refs: string;
  source: 'web' | 'android' | 'import' | 'system' | 'ai' | 'miniapp';
  source_uid: string | null;
  client_id: string | null;
  deleted_at: number | null;
  couple_id: number | null;
  is_plan: number;
}

const ENTRY_COLS = `id, uid, author_id, kind, parent_uid, title, content, occurred_at, created_at, updated_at, updated_at_ms,
  state, visibility, pinned, locked_until, location_name, lat, lng, mood, refs, source, source_uid, client_id, deleted_at, couple_id, is_plan`;

export interface Cursor {
  occurred_at: number;
  id: number;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.occurred_at}:${c.id}`).toString('base64url');
}
export function decodeCursor(raw: string | undefined | null): Cursor | null {
  if (!raw) return null;
  try {
    const [a, b] = Buffer.from(raw, 'base64url').toString('utf8').split(':');
    const occurred_at = Number(a);
    const id = Number(b);
    if (!Number.isFinite(occurred_at) || !Number.isInteger(id)) return null;
    return { occurred_at, id };
  } catch {
    return null;
  }
}

export function getEntryByUid(conn: Db, uid: string): EntryRow | undefined {
  return conn.prepare(`SELECT ${ENTRY_COLS} FROM entries WHERE uid = ?`).get(uid) as EntryRow | undefined;
}

export function parseTags(content: string): string[] {
  const out = new Set<string>();
  const re = /(^|\s)#([^\s#,，。！？!?;；:：]{1,30})/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    if (m[2]) out.add(m[2].toLowerCase());
  }
  return [...out];
}

function setTagsTx(conn: Db, entryId: number, content: string): string[] {
  const tags = parseTags(content);
  conn.prepare('DELETE FROM entry_tags WHERE entry_id = ?').run(entryId);
  for (const name of tags) {
    conn.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name);
    const t = conn.prepare('SELECT id FROM tags WHERE name = ?').get(name) as { id: number };
    conn.prepare('INSERT OR IGNORE INTO entry_tags (entry_id, tag_id) VALUES (?, ?)').run(entryId, t.id);
  }
  return tags;
}

function tagsOf(conn: Db, entryId: number): string[] {
  return (
    conn
      .prepare('SELECT t.name FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ? ORDER BY t.name')
      .all(entryId) as { name: string }[]
  ).map((r) => r.name);
}

interface StoredAttachment {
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
  created_at: number;
}

function attachmentsOf(conn: Db, entryUid: string) {
  const rows = conn
    .prepare(
      `SELECT uid, filename, mime_type, size_bytes, width, height, created_at FROM attachments WHERE entry_uid = ? ORDER BY id ASC`,
    )
    .all(entryUid) as { uid: string; filename: string; mime_type: string; size_bytes: number; width: number | null; height: number | null; created_at: number }[];
  return rows.map((a) => ({
    uid: a.uid,
    filename: a.filename,
    mime_type: a.mime_type,
    size_bytes: a.size_bytes,
    width: a.width,
    height: a.height,
    created_at: a.created_at,
    url: `/api/v1/attachments/${a.uid}`,
  }));
}

function reactionsOf(conn: Db, entryId: number, viewerId: number | null) {
  const rows = conn
    .prepare(
      `SELECT r.stamp, r.user_id, u.uid AS user_uid, u.username, u.nickname, u.avatar_attachment_uid
         FROM reactions r JOIN users u ON u.id = r.user_id WHERE r.entry_id = ? ORDER BY r.created_at ASC`,
    )
    .all(entryId) as { stamp: string; user_id: number; user_uid: string; username: string; nickname: string; avatar_attachment_uid: string | null }[];
  return rows.map((r) => ({
    stamp: r.stamp,
    user: { uid: r.user_uid, username: r.username, nickname: r.nickname || r.username, avatar_attachment_uid: r.avatar_attachment_uid },
    mine: viewerId === r.user_id,
  }));
}

function commentCountOf(conn: Db, entryUid: string): number {
  const r = conn
    .prepare(`SELECT COUNT(*) AS n FROM entries WHERE parent_uid = ? AND kind = 'comment' AND deleted_at IS NULL`)
    .get(entryUid) as { n: number };
  return r.n;
}

function locationOf(row: EntryRow) {
  if (row.location_name === null && row.lat === null && row.lng === null) return null;
  return { name: row.location_name, lat: row.lat, lng: row.lng };
}

/** 今日一问揭晓条目：结构化展示（问题 + 两位作答者各自的答案），不再裸露「我：/ta：」原文。 */
function questionOf(
  conn: Db,
  viewerId: number | null,
  refs: unknown,
  entryCoupleId: number | null,
  authorId: number,
): unknown {
  const qu = (refs as { question_uid?: string } | null)?.question_uid;
  if (!qu) return null;
  const q = conn.prepare('SELECT id, text FROM questions WHERE uid = ?').get(qu) as { id: number; text: string } | undefined;
  if (!q) return null;
  // 答案只保留与条目同情侣的那一对，绝不跨情侣泄露
  let answers: Array<{ user_id: number; answer: string }> = [];
  if (entryCoupleId != null) {
    answers = conn
      .prepare('SELECT user_id, answer FROM question_answers WHERE question_id = ? AND couple_id = ? ORDER BY created_at')
      .all(q.id, entryCoupleId) as Array<{ user_id: number; answer: string }>;
  } else {
    // 兼容无 couple_id 的旧数据或作者将问答条目改为 private/public：
    // 严格限定在条目作者本人参与的那一对作答记录内，绝不跨用户返回其他情侣的答案。
    const own = conn
      .prepare('SELECT user_id, answer, couple_id FROM question_answers WHERE question_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(q.id, authorId) as { user_id: number; answer: string; couple_id: number | null } | undefined;
    if (own) {
      if (own.couple_id != null) {
        answers = conn
          .prepare('SELECT user_id, answer FROM question_answers WHERE question_id = ? AND couple_id = ? ORDER BY created_at')
          .all(q.id, own.couple_id) as Array<{ user_id: number; answer: string }>;
      } else {
        const all = conn
          .prepare('SELECT user_id, answer FROM question_answers WHERE question_id = ? AND user_id != ? ORDER BY created_at')
          .all(q.id, authorId) as Array<{ user_id: number; answer: string }>;
        const partner = all.find((b) => activeCoupleBetween(conn, authorId, b.user_id));
        if (partner) answers = [own, partner];
      }
    }
  }
  if (answers.length < 2) return null;
  const briefs = getUserBriefMap(conn, answers.map((a) => a.user_id));
  // 先放查看者自己，再放 ta；访客按作答顺序。
  answers.sort((a, b) => Number(b.user_id === viewerId) - Number(a.user_id === viewerId));
  return {
    text: q.text,
    answers: answers.map((a) => ({ author: briefs.get(a.user_id) ?? briefOf(conn, a.user_id), answer: a.answer })),
  };
}

interface PreloadedEntryRelations {
  tags?: string[];
  attachments?: ReturnType<typeof attachmentsOf>;
  reactions?: ReturnType<typeof reactionsOf>;
  commentCount?: number;
}

export function serializeEntry(
  conn: Db,
  viewerId: number | null,
  row: EntryRow,
  author?: UserBrief,
  preloaded?: PreloadedEntryRelations,
) {
  const now = nowSec();
  const mode = entryViewMode(conn, viewerId, row, now);
  const brief = author ?? briefOf(conn, row.author_id);
  const base = {
    uid: row.uid,
    kind: row.kind,
    author: brief,
    visibility: row.visibility,
    state: row.state,
    pinned: !!row.pinned,
    occurred_at: row.occurred_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    updated_at_ms: row.updated_at_ms,
    locked: mode === 'envelope',
    locked_until: row.locked_until,
    parent_uid: row.parent_uid,
    viewer_can_edit: viewerId === row.author_id,
    is_plan: !!row.is_plan,
  };
  if (mode === 'envelope') {
    return {
      ...base,
      title: null,
      content: null,
      mood: null,
      location: null,
      refs: null,
      tags: [] as string[],
      attachments: [] as unknown[],
      reactions: [] as unknown[],
      comment_count: 0,
    };
  }
  let refs: unknown = null;
  if (row.refs && row.refs !== '{}') {
    try {
      refs = JSON.parse(row.refs);
    } catch {
      refs = null;
    }
  }
  return {
    ...base,
    title: row.title,
    content: row.content,
    question: row.kind === 'question' ? questionOf(conn, viewerId, refs, row.couple_id, row.author_id) : null,
    mood: row.mood || null,
    location: locationOf(row),
    refs,
    tags: preloaded?.tags ?? tagsOf(conn, row.id),
    attachments: preloaded?.attachments ?? attachmentsOf(conn, row.uid),
    reactions: preloaded?.reactions ?? reactionsOf(conn, row.id, viewerId),
    comment_count: row.kind === 'comment' ? 0 : (preloaded?.commentCount ?? commentCountOf(conn, row.uid)),
  };
}

function briefOf(conn: Db, userId: number): UserBrief {
  const m = getUserBriefMap(conn, [userId]);
  const b = m.get(userId);
  if (b) return b;
  const u = findUserById(conn, userId);
  return u
    ? { uid: u.uid, username: u.username, nickname: u.nickname || u.username, avatar_attachment_uid: u.avatar_attachment_uid, is_bot: u.role === 'bot' || helperAccountId(conn) === u.id }
    : { uid: '', username: 'unknown', nickname: '已注销', avatar_attachment_uid: null, is_bot: false };
}

/** 批量序列化条目列表：固定 5 条查询拉齐作者/标签/附件/回应/评论数，消除每页 300+ 次 N+1 查询。 */
function serializeMany(conn: Db, viewerId: number | null, rows: EntryRow[]) {
  if (rows.length === 0) return [];
  const briefs = getUserBriefMap(conn, rows.map((r) => r.author_id));
  const ids = rows.map((r) => r.id);
  const uids = rows.map((r) => r.uid);
  const idPh = ids.map(() => '?').join(',');
  const uidPh = uids.map(() => '?').join(',');

  const tagsMap = new Map<number, string[]>();
  const tagRows = conn
    .prepare(
      `SELECT et.entry_id, t.name FROM entry_tags et JOIN tags t ON t.id = et.tag_id
        WHERE et.entry_id IN (${idPh}) ORDER BY t.name ASC`,
    )
    .all(...ids) as Array<{ entry_id: number; name: string }>;
  for (const t of tagRows) {
    let arr = tagsMap.get(t.entry_id);
    if (!arr) {
      arr = [];
      tagsMap.set(t.entry_id, arr);
    }
    arr.push(t.name);
  }

  const attMap = new Map<string, ReturnType<typeof attachmentsOf>>();
  const attRows = conn
    .prepare(
      `SELECT entry_uid, uid, filename, mime_type, size_bytes, width, height, created_at
         FROM attachments WHERE entry_uid IN (${uidPh}) ORDER BY id ASC`,
    )
    .all(...uids) as Array<{
    entry_uid: string;
    uid: string;
    filename: string;
    mime_type: string;
    size_bytes: number;
    width: number | null;
    height: number | null;
    created_at: number;
  }>;
  for (const a of attRows) {
    let arr = attMap.get(a.entry_uid);
    if (!arr) {
      arr = [];
      attMap.set(a.entry_uid, arr);
    }
    arr.push({
      uid: a.uid,
      filename: a.filename,
      mime_type: a.mime_type,
      size_bytes: a.size_bytes,
      width: a.width,
      height: a.height,
      created_at: a.created_at,
      url: `/api/v1/attachments/${a.uid}`,
    });
  }

  const reactMap = new Map<number, ReturnType<typeof reactionsOf>>();
  const reactRows = conn
    .prepare(
      `SELECT r.entry_id, r.stamp, r.user_id, u.uid AS user_uid, u.username, u.nickname, u.avatar_attachment_uid
         FROM reactions r JOIN users u ON u.id = r.user_id
        WHERE r.entry_id IN (${idPh}) ORDER BY r.created_at ASC`,
    )
    .all(...ids) as Array<{
    entry_id: number;
    stamp: string;
    user_id: number;
    user_uid: string;
    username: string;
    nickname: string;
    avatar_attachment_uid: string | null;
  }>;
  for (const r of reactRows) {
    let arr = reactMap.get(r.entry_id);
    if (!arr) {
      arr = [];
      reactMap.set(r.entry_id, arr);
    }
    arr.push({
      stamp: r.stamp,
      user: { uid: r.user_uid, username: r.username, nickname: r.nickname || r.username, avatar_attachment_uid: r.avatar_attachment_uid },
      mine: viewerId === r.user_id,
    });
  }

  const countMap = new Map<string, number>();
  const countRows = conn
    .prepare(
      `SELECT parent_uid, COUNT(*) AS n FROM entries
        WHERE parent_uid IN (${uidPh}) AND kind = 'comment' AND deleted_at IS NULL
        GROUP BY parent_uid`,
    )
    .all(...uids) as Array<{ parent_uid: string; n: number }>;
  for (const c of countRows) countMap.set(c.parent_uid, c.n);

  return rows.map((r) =>
    serializeEntry(conn, viewerId, r, briefs.get(r.author_id), {
      tags: tagsMap.get(r.id) ?? [],
      attachments: attMap.get(r.uid) ?? [],
      reactions: reactMap.get(r.id) ?? [],
      commentCount: countMap.get(r.uid) ?? 0,
    }),
  );
}

export interface ListParams {
  cursor?: string | null;
  limit?: number;
  kind?: string | null;
  tag?: string | null;
  from?: number | null;
  to?: number | null;
  q?: string | null;
}

function clampLimit(limit?: number): number {
  const n = Number(limit ?? 20);
  if (!Number.isFinite(n)) return 20;
  return Math.min(Math.max(Math.trunc(n), 1), 50);
}

function cursorClause(cursor: Cursor | null): { sql: string; args: unknown[] } {
  if (!cursor) return { sql: '', args: [] };
  return { sql: ' AND (e.occurred_at < ? OR (e.occurred_at = ? AND e.id < ?))', args: [cursor.occurred_at, cursor.occurred_at, cursor.id] };
}

function filterClause(p: ListParams): { sql: string; args: unknown[] } {
  const parts: string[] = [];
  const args: unknown[] = [];
  if (p.kind) {
    parts.push(' AND e.kind = ?');
    args.push(p.kind);
  }
  if (p.tag) {
    parts.push(' AND EXISTS (SELECT 1 FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = e.id AND t.name = ?)');
    args.push(p.tag.toLowerCase());
  }
  if (p.from != null) {
    parts.push(' AND e.occurred_at >= ?');
    args.push(p.from);
  }
  if (p.to != null) {
    parts.push(' AND e.occurred_at <= ?');
    args.push(p.to);
  }
  if (p.q) {
    parts.push(` AND (e.content LIKE ? ESCAPE '\\' OR e.title LIKE ? ESCAPE '\\')`);
    const like = `%${p.q.replace(/[%_]/g, (m) => '\\' + m)}%`;
    args.push(like, like);
  }
  return { sql: parts.join(''), args };
}

const SCAN_BATCH = 60;
const SCAN_ROUNDS = 12;
interface PageResult { items: unknown[]; next_cursor: string | null }
/**
 * 分页取条目：SQL 按 (occurred_at DESC, id DESC) 批量扫描，逐行过可见性，
 * 直到凑满 limit 条或扫到底。next_cursor 始终取「扫描到的最后一行」，
 * 因此即使一整页都被过滤掉，游标也会前进（不会停滞/丢历史）。
 */
function pageEntries(
  conn: Db,
  viewerId: number | null,
  params: ListParams,
  where: string,
  args: unknown[],
  accept: (row: EntryRow) => boolean,
): PageResult {
  const limit = clampLimit(params.limit);
  let cursor = decodeCursor(params.cursor);
  const f = filterClause(params);
  const now = nowSec();
  const kept: EntryRow[] = [];
  let lastScanned: EntryRow | null = null;
  let exhausted = false;
  for (let round = 0; round < SCAN_ROUNDS && kept.length <= limit; round++) {
    const cur = cursorClause(cursor);
    const rows = conn
      .prepare(`SELECT ${ENTRY_COLS} FROM entries e WHERE ${where}${cur.sql}${f.sql} ORDER BY e.occurred_at DESC, e.id DESC LIMIT ?`)
      .all(...args, ...cur.args, ...f.args, SCAN_BATCH) as EntryRow[];
    if (rows.length === 0) {
      exhausted = true;
      break;
    }
    for (const r of rows) {
      if (accept(r)) {
        kept.push(r);
        if (kept.length > limit) break;
      }
    }
    lastScanned = rows[rows.length - 1]!;
    if (rows.length < SCAN_BATCH) {
      exhausted = true;
      break;
    }
    cursor = { occurred_at: lastScanned.occurred_at, id: lastScanned.id };
  }
  const page = kept.slice(0, limit);
  const hasMore = kept.length > limit || !exhausted;
  const nextCursor = hasMore
    ? kept.length > limit
      ? encodeCursor({ occurred_at: page[page.length - 1]!.occurred_at, id: page[page.length - 1]!.id })
      : lastScanned
        ? encodeCursor({ occurred_at: lastScanned.occurred_at, id: lastScanned.id })
        : null
    : null;
  return { items: serializeMany(conn, viewerId, page), next_cursor: nextCursor };
}

/** 未绑定情侣时只有自己；绑定后含伴侣。 */
function activeCoupleIdOf(conn: Db, userId: number): number | null {
  const row = conn
    .prepare(`SELECT id FROM couples WHERE status = 'active' AND (user_a_id = ? OR user_b_id = ?)`)
    .get(userId, userId) as { id: number } | undefined;
  return row?.id ?? null;
}

/** "今天"并集时间轴：我 + 伴侣（已绑定） 的所有可见条目；未绑定则只有我自己的。 */
export function listTimeline(viewerId: number, params: ListParams) {
  const conn = getDb();
  const couple = conn
    .prepare(`SELECT user_a_id, user_b_id FROM couples WHERE status='active' AND (user_a_id = ? OR user_b_id = ?)`)
    .get(viewerId, viewerId) as { user_a_id: number; user_b_id: number } | undefined;
  const authorIds = [viewerId];
  if (couple) authorIds.push(couple.user_a_id === viewerId ? couple.user_b_id : couple.user_a_id);
  const placeholders = authorIds.map(() => '?').join(',');
  const scope = entryScope(conn, viewerId, nowSec());
  const vis = scope.visibleWhere('e');
  return pageEntries(
    conn,
    viewerId,
    params,
    `e.author_id IN (${placeholders}) AND e.kind != 'comment' AND e.state = 'normal' AND ${vis.sql}`,
    [...authorIds, ...vis.params],
    (r) => scope.mode(r) !== 'none',
  );
}

/** 我的（scope=me，全部状态，含归档）或 "我们的"（scope=couple，我+伴侣可见的条目，含归档）。 */
export function listEntries(viewerId: number, scope: 'me' | 'couple', params: ListParams) {
  const conn = getDb();
  let authorIds = [viewerId];
  if (scope === 'couple') {
    const c = conn
      .prepare(`SELECT user_a_id, user_b_id FROM couples WHERE status='active' AND (user_a_id = ? OR user_b_id = ?)`)
      .get(viewerId, viewerId) as { user_a_id: number; user_b_id: number } | undefined;
    if (c) authorIds = [viewerId, c.user_a_id === viewerId ? c.user_b_id : c.user_a_id];
  }
  const placeholders = authorIds.map(() => '?').join(',');
  const es = entryScope(conn, viewerId, nowSec());
  const vis = es.visibleWhere('e');
  return pageEntries(
    conn,
    viewerId,
    params,
    `e.author_id IN (${placeholders}) AND e.kind != 'comment' AND ${vis.sql}`,
    [...authorIds, ...vis.params],
    (r) => es.mode(r) !== 'none',
  );
}

/** 广场：本站已登录用户可见的公开条目。 */
export function listSquare(viewerId: number, params: ListParams) {
  const conn = getDb();
  const scope = entryScope(conn, viewerId, nowSec());
  const full = scope.fullWhere('e');
  return pageEntries(
    conn,
    viewerId,
    params,
    `e.visibility = 'public' AND e.kind != 'comment' AND e.state = 'normal' AND e.locked_until IS NULL AND ${full.sql}`,
    full.params,
    (r) => scope.mode(r) === 'full',
  );
}

/** 某用户主页上对 viewer 可见的条目（分页）。 */
export function listUserEntries(viewerId: number | null, authorId: number, params: ListParams) {
  const conn = getDb();
  if (viewerId !== null && viewerId !== authorId && isBlockedEitherWay(conn, viewerId, authorId)) {
    return { items: [], next_cursor: null, hidden: true };
  }
  const scope = entryScope(conn, viewerId, nowSec());
  const full = scope.fullWhere('e');
  const res = pageEntries(
    conn,
    viewerId,
    params,
    `e.author_id = ? AND e.kind != 'comment' AND e.state = 'normal' AND ${full.sql}`,
    [authorId, ...full.params],
    (r) => scope.mode(r) === 'full',
  );
  return { ...res, hidden: false };
}

export function getEntry(viewerId: number | null, uid: string) {
  const conn = getDb();
  const row = getEntryByUid(conn, uid);
  if (!row || row.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
  const mode = entryViewMode(conn, viewerId, row, nowSec());
  if (mode === 'none') throw new AppError('NOT_FOUND', '条目不存在');
  return serializeEntry(conn, viewerId, row);
}

export interface CreateInput {
  kind: Kind;
  title?: string;
  content: string;
  occurred_at?: number;
  visibility?: Visibility;
  state?: 'normal' | 'archived';
  pinned?: boolean;
  locked_until?: number | null;
  location?: { name?: string; lat?: number; lng?: number } | null;
  mood?: string | null;
  refs?: unknown;
  parent_uid?: string | null;
  client_id?: string | null;
  attachment_uids?: string[];
  is_plan?: boolean;
  source?: EntryRow['source'];
  source_uid?: string | null;
}

export function validateCapsule(kind: Kind, visibility: Visibility, lockedUntil: number | null | undefined, requireFuture = true) {
  if (kind === 'capsule') {
    if (visibility !== 'couple' && visibility !== 'private') {
      throw new AppError('VALIDATION', '时空胶囊只能设为「情侣可见」或「私有」');
    }
    if (!requireFuture) return;
    if (!lockedUntil || lockedUntil <= nowSec()) {
      throw new AppError('VALIDATION', '胶囊需要未来的开启时间 locked_until');
    }
  }
}

/** 情侣级内容必须真的有一对情侣（未绑定时不写"发出去没人能看到"的条目）。 */
function assertCoupleForVisibility(conn: Db, authorId: number, visibility: Visibility): number | null {
  const coupleId = activeCoupleIdOf(conn, authorId);
  if (visibility === 'couple' && coupleId === null) {
    throw new AppError('COUPLE_NOT_ACTIVE', '还没有绑定情侣：绑定后才能发布「情侣可见」的内容');
  }
  return coupleId;
}

/** 把已上传（未挂载）的附件挂到条目上（事务内；条目的归属由调用方保证）。 */
export function attachAttachmentsTx(conn: Db, userId: number, entryUid: string, attachmentUids: string[]): void {
  for (const auid of attachmentUids) {
    const att = conn.prepare('SELECT id, uploader_id, entry_uid FROM attachments WHERE uid = ?').get(auid) as
      | { id: number; uploader_id: number; entry_uid: string | null }
      | undefined;
    if (!att || att.uploader_id !== userId) throw new AppError('NOT_FOUND', '附件不存在');
    if (att.entry_uid !== null && att.entry_uid !== entryUid) throw new AppError('CONFLICT', '附件已属于其他条目');
    conn.prepare('UPDATE attachments SET entry_uid = ? WHERE id = ?').run(entryUid, att.id);
  }
}

function entryEventView(row: EntryRow) {
  return { uid: row.uid, visibility: row.visibility, kind: row.kind, is_plan: !!row.is_plan, source: row.source };
}

export function createEntry(authorId: number, rawInput: CreateInput) {
  // 「安排」不是独立的 kind：存为 memo + is_plan=1（表上 kind 有 CHECK 约束，避免重建表）
  const input: CreateInput = rawInput.kind === 'plan' ? { ...rawInput, kind: 'memo', is_plan: true } : rawInput;
  return tx(() => {
    const conn = getDb();
    if (input.client_id) {
      const dup = conn.prepare(`SELECT ${ENTRY_COLS} FROM entries WHERE author_id = ? AND client_id = ?`).get(authorId, input.client_id) as EntryRow | undefined;
      if (dup) return serializeEntry(conn, authorId, dup);
    }
    const author = findUserById(conn, authorId)!;
    // 未显式指定且默认是 couple 但当前未绑定 → 退回 private（不放大可见范围，也不报错打断）
    let visibility = (input.visibility ?? (author.default_visibility as Visibility)) || 'couple';
    // 安排（plan）默认情侣可见（P-C2），与用户的默认可见性无关
    if (input.visibility === undefined && input.is_plan) visibility = 'couple';
    if (input.visibility === undefined && visibility === 'couple' && activeCoupleIdOf(conn, authorId) === null) visibility = 'private';
    const hasAttachments = (input.attachment_uids?.length ?? 0) > 0;
    // 系统生成的仪式条目（一问揭晓、完成小事、里程碑）正文留空，内容由 question / refs 承载。
    const systemKind = input.kind === 'question' || input.kind === 'wish_done' || input.kind === 'milestone';
    if (input.kind !== 'comment' && !systemKind && !input.content.trim() && !hasAttachments) {
      throw new AppError('VALIDATION', '写点什么，或者附上一张图');
    }

    let parentUid: string | null = null;
    const kind: Kind = input.kind;
    if (kind === 'comment') {
      if (!input.parent_uid) throw new AppError('VALIDATION', '评论需要 parent_uid');
      const target = getEntryByUid(conn, input.parent_uid);
      if (!target || target.deleted_at !== null) throw new AppError('NOT_FOUND', '被评论的条目不存在');
      if (entryViewMode(conn, authorId, target, nowSec()) !== 'full') throw new AppError('NOT_FOUND', '被评论的条目不存在');
      if (!canInteractEntry(conn, authorId, target, nowSec())) throw new AppError('FORBIDDEN', '无法评论');
      // 评论扁平挂在根条目上，可见性继承根条目
      const rootUid = target.kind === 'comment' && target.parent_uid ? target.parent_uid : target.uid;
      const root = rootUid === target.uid ? target : getEntryByUid(conn, rootUid);
      if (!root) throw new AppError('NOT_FOUND', '被评论的条目不存在');
      parentUid = root.uid;
      const now = nowSec();
      const res = conn
        .prepare(
          `INSERT INTO entries (uid, author_id, kind, parent_uid, title, content, occurred_at, created_at, updated_at, updated_at_ms, state, visibility, locked_until, refs, source, source_uid, client_id, couple_id)
           VALUES (?, ?, 'comment', ?, '', ?, ?, ?, ?, ?, 'normal', ?, NULL, '{}', ?, ?, ?, ?)`,
        )
        .run(
          newUid(),
          authorId,
          parentUid,
          input.content,
          input.occurred_at ?? now,
          now,
          now,
          nowMs(),
          root.visibility,
          input.source ?? 'web',
          input.source_uid ?? null,
          input.client_id ?? null,
          root.couple_id ?? null,
        );
      const entryId = Number(res.lastInsertRowid);
      setTagsTx(conn, entryId, input.content);
      const row = conn.prepare(`SELECT ${ENTRY_COLS} FROM entries WHERE id = ?`).get(entryId) as EntryRow;
      recordChange({ entity: 'entry', entityUid: row.uid, op: 'upsert', authorId, coupleId: root.couple_id ?? null, visibility: root.visibility, actorId: authorId });
      return serializeEntry(conn, authorId, row);
    }

    validateCapsule(input.kind, visibility, input.locked_until ?? null);
    // 胶囊不参与置顶：时间线里它靠锁定态呈现，置顶会让排序语义混乱
    if (input.kind === 'capsule' && input.pinned) throw new AppError('VALIDATION', '胶囊不能置顶');
    const coupleId = assertCoupleForVisibility(conn, authorId, visibility);
    const now = nowSec();
    const res = conn
      .prepare(
        `INSERT INTO entries (uid, author_id, kind, parent_uid, title, content, occurred_at, created_at, updated_at, updated_at_ms, state, visibility, pinned, locked_until,
                              location_name, lat, lng, mood, refs, source, source_uid, client_id, couple_id, is_plan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newUid(),
        authorId,
        kind,
        parentUid,
        input.title ?? '',
        input.content,
        input.occurred_at ?? now,
        now,
        now,
        nowMs(),
        kind === 'capsule' ? 'normal' : input.state ?? 'normal',
        visibility,
        input.pinned ? 1 : 0,
        kind === 'capsule' ? input.locked_until ?? null : null,
        input.location?.name ?? null,
        input.location?.lat ?? null,
        input.location?.lng ?? null,
        input.mood ?? '',
        input.refs !== undefined && input.refs !== null ? JSON.stringify(input.refs) : '{}',
        input.source ?? 'web',
        input.source_uid ?? null,
        input.client_id ?? null,
        visibility === 'couple' ? coupleId : null,
        input.is_plan ? 1 : 0,
      );
    const entryId = Number(res.lastInsertRowid);
    setTagsTx(conn, entryId, input.content);
    const row = conn.prepare(`SELECT ${ENTRY_COLS} FROM entries WHERE id = ?`).get(entryId) as EntryRow;
    // 附件与条目同一个事务：要么都成功，要么一起回滚
    if (input.attachment_uids?.length) attachAttachmentsTx(conn, authorId, row.uid, input.attachment_uids);
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'upsert', authorId, coupleId: visibility === 'couple' ? coupleId : null, visibility, actorId: authorId });
    const serialized = serializeEntry(conn, authorId, row);
    // 提交后才广播（通知等副作用不在事务里做）
    afterCommit(() => emit('entry:created', { authorId, entry: entryEventView(row) }));
    return serialized;
  });
}

export interface PatchInput {
  title?: string;
  content?: string;
  occurred_at?: number;
  visibility?: Visibility;
  state?: 'normal' | 'archived';
  pinned?: boolean;
  locked_until?: number | null;
  location?: { name?: string; lat?: number; lng?: number } | null;
  mood?: string | null;
  refs?: unknown;
}

export function patchEntry(authorId: number, uid: string, input: PatchInput) {
  return tx(() => {
    const conn = getDb();
    const row = getEntryByUid(conn, uid);
    if (!row || row.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
    if (row.author_id !== authorId) throw new AppError('FORBIDDEN', '只有作者可以编辑');
    if (row.kind === 'comment') {
      if (
        input.visibility !== undefined ||
        input.state !== undefined ||
        input.pinned !== undefined ||
        input.locked_until !== undefined ||
        input.refs !== undefined
      ) {
        throw new AppError('VALIDATION', '评论不支持修改可见性或元数据');
      }
    }
    if (
      input.refs !== undefined &&
      (row.kind === 'question' || row.kind === 'wish_done' || row.kind === 'milestone')
    ) {
      throw new AppError('VALIDATION', '系统生成条目的关联信息不能修改');
    }
    const sets: string[] = [];
    const args: unknown[] = [];
    const vis = input.visibility ?? row.visibility;
    if (row.kind === 'capsule') {
      // 已解锁的胶囊也要能改：只有「重新上锁」或可见性变化时才校验开启时间/可见性组合
      const relocking = input.locked_until !== undefined && input.locked_until !== null && input.locked_until !== row.locked_until;
      validateCapsule('capsule', vis, relocking ? input.locked_until : row.locked_until, relocking);
      if (input.pinned) throw new AppError('VALIDATION', '胶囊不能置顶');
    }
    const coupleId = input.visibility !== undefined && vis === 'couple' ? assertCoupleForVisibility(conn, authorId, vis) : row.couple_id ?? null;
    const push = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      args.push(val);
    };
    if (input.title !== undefined) push('title', input.title);
    if (input.content !== undefined) push('content', input.content);
    if (input.occurred_at !== undefined) push('occurred_at', input.occurred_at);
    if (input.visibility !== undefined) push('visibility', input.visibility);
    if (input.state !== undefined) push('state', input.state);
    if (input.pinned !== undefined) push('pinned', input.pinned ? 1 : 0);
    if (input.locked_until !== undefined) push('locked_until', input.locked_until);
    if (input.location !== undefined) {
      push('location_name', input.location?.name ?? null);
      push('lat', input.location?.lat ?? null);
      push('lng', input.location?.lng ?? null);
    }
    if (input.mood !== undefined) push('mood', input.mood ?? '');
    if (input.refs !== undefined) push('refs', input.refs === null ? '{}' : JSON.stringify(input.refs));
    push('updated_at', nowSec());
    push('updated_at_ms', nowMs());
    args.push(row.id);
    conn.prepare(`UPDATE entries SET ${sets.join(', ')} WHERE id = ?`).run(...args);
    if (input.content !== undefined) setTagsTx(conn, row.id, input.content);
    // 评论继承根条目可见性：若根条目可见性变更，需级联到其评论
    if (input.visibility !== undefined && input.visibility !== row.visibility) {
      conn.prepare(`UPDATE entries SET visibility = ?, couple_id = ? WHERE parent_uid = ? AND kind = 'comment'`).run(
        input.visibility,
        vis === 'couple' ? coupleId : null,
        row.uid,
      );
      conn.prepare(`UPDATE entries SET couple_id = ? WHERE id = ?`).run(vis === 'couple' ? coupleId : null, row.id);
    }
    const updated = conn.prepare(`SELECT ${ENTRY_COLS} FROM entries WHERE id = ?`).get(row.id) as EntryRow;
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'upsert', authorId, coupleId: updated.couple_id ?? null, visibility: updated.visibility, actorId: authorId });
    // 可见范围收窄 = 可见性图变化：原本能看到的人收不到新记录（被同步过滤），只能靠 rev 让他们重建快照
    if (VIS_THRESHOLD[updated.visibility as Visibility] > VIS_THRESHOLD[row.visibility as Visibility]) bumpRev(conn);
    const serialized = serializeEntry(conn, authorId, updated);
    afterCommit(() => emit('entry:updated', { authorId, entry: entryEventView(updated) }));
    return serialized;
  });
}

export function deleteEntry(authorId: number, uid: string) {
  return tx(() => {
    const conn = getDb();
    const row = getEntryByUid(conn, uid);
    if (!row || row.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
    if (row.author_id !== authorId) throw new AppError('FORBIDDEN', '只有作者可以删除');
    const now = nowSec();
    conn.prepare('UPDATE entries SET deleted_at = ?, updated_at = ?, updated_at_ms = ? WHERE id = ?').run(now, now, nowMs(), row.id);
    if (row.kind !== 'comment') {
      conn.prepare(`UPDATE entries SET deleted_at = ? WHERE parent_uid = ? AND kind = 'comment' AND deleted_at IS NULL`).run(now, row.uid);
    }
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'delete', authorId, coupleId: row.couple_id ?? null, visibility: row.visibility, actorId: authorId });
    return { ok: true };
  });
}

export function togglePin(authorId: number, uid: string, pinned: boolean) {
  return tx(() => {
    const conn = getDb();
    const row = getEntryByUid(conn, uid);
    if (!row || row.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
    if (row.author_id !== authorId) throw new AppError('FORBIDDEN', '只有作者可以置顶');
    if (row.kind === 'capsule' && pinned) throw new AppError('VALIDATION', '胶囊不能置顶');
    conn.prepare('UPDATE entries SET pinned = ?, updated_at_ms = ? WHERE id = ?').run(pinned ? 1 : 0, nowMs(), row.id);
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'upsert', authorId, coupleId: row.couple_id ?? null, visibility: row.visibility, actorId: authorId }, conn);
    return serializeEntry(conn, authorId, getEntryByUid(conn, uid)!);
  });
}

// ── 回应（印章） ─────────────────────────────────────────

export function addReaction(viewerId: number, entryUid: string, stamp: string) {
  return tx(() => {
    const conn = getDb();
    const row = getEntryByUid(conn, entryUid);
    if (!row || row.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
    if (!canInteractEntry(conn, viewerId, row, nowSec())) throw new AppError('NOT_FOUND', '条目不存在');
    conn.prepare('INSERT OR IGNORE INTO reactions (uid, entry_id, user_id, stamp, created_at) VALUES (?, ?, ?, ?, ?)').run(
      newUid(),
      row.id,
      viewerId,
      stamp,
      nowSec(),
    );
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'upsert', authorId: row.author_id, coupleId: row.couple_id ?? null, visibility: row.visibility, actorId: viewerId }, conn);
    return { reactions: reactionsOf(conn, row.id, viewerId) };
  });
}

export function removeReaction(viewerId: number, entryUid: string, stamp: string) {
  return tx(() => {
    const conn = getDb();
    const row = getEntryByUid(conn, entryUid);
    if (!row || row.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
    if (!canInteractEntry(conn, viewerId, row, nowSec())) throw new AppError('NOT_FOUND', '条目不存在');
    conn.prepare('DELETE FROM reactions WHERE entry_id = ? AND user_id = ? AND stamp = ?').run(row.id, viewerId, stamp);
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'upsert', authorId: row.author_id, coupleId: row.couple_id ?? null, visibility: row.visibility, actorId: viewerId }, conn);
    return { reactions: reactionsOf(conn, row.id, viewerId) };
  });
}

// ── 评论 ────────────────────────────────────────────────

export function listComments(
  viewerId: number | null,
  entryUid: string,
  params: { cursor?: string | null; limit?: number; order?: 'asc' | 'desc' } = {},
) {
  const conn = getDb();
  const root = getEntryByUid(conn, entryUid);
  if (!root || root.deleted_at !== null) throw new AppError('NOT_FOUND', '条目不存在');
  if (entryViewMode(conn, viewerId, root, nowSec()) !== 'full') throw new AppError('NOT_FOUND', '条目不存在');
  const limit = clampLimit(params.limit);
  const desc = params.order === 'desc';
  const cursor = decodeCursor(params.cursor);
  // 翻页方向与排序一致：asc 时 cursor 指向「已看到的最后一条」，下一页是它之后的（更新）；
  // desc 时（Web 详情页「查看更早的评论」）下一页是它之前的（更早）。
  const cmp = desc ? '<' : '>';
  const after = cursor ? ` AND (created_at ${cmp} ? OR (created_at = ? AND id ${cmp} ?))` : '';
  const args: unknown[] = [root.uid];
  if (cursor) args.push(cursor.occurred_at, cursor.occurred_at, cursor.id);
  args.push(limit + 1);
  const order = desc ? 'ORDER BY created_at DESC, id DESC' : 'ORDER BY created_at ASC, id ASC';
  const rows = conn
    .prepare(
      `SELECT ${ENTRY_COLS} FROM entries WHERE parent_uid = ? AND kind = 'comment' AND deleted_at IS NULL${after} ${order} LIMIT ?`,
    )
    .all(...args) as EntryRow[];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: serializeMany(conn, viewerId, page),
    next_cursor: rows.length > limit && last ? encodeCursor({ occurred_at: last.created_at, id: last.id }) : null,
  };
}

// ── 搜索 ────────────────────────────────────────────────

export function searchEntries(viewerId: number | null, q: string, params: ListParams = {}) {
  const conn = getDb();
  if (!q.trim()) return { items: [], next_cursor: null };
  const like = `%${q.trim().replace(/[%_]/g, (m) => '\\' + m)}%`;
  const scope = entryScope(conn, viewerId, nowSec());
  const full = scope.fullWhere('e');
  return pageEntries(
    conn,
    viewerId,
    params,
    `e.kind != 'comment' AND e.state = 'normal' AND ${full.sql}
      AND (e.title LIKE ? ESCAPE '\\' OR e.content LIKE ? ESCAPE '\\'
           OR EXISTS (SELECT 1 FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = e.id AND t.name LIKE ? ESCAPE '\\'))`,
    [...full.params, like, like, like],
    (r) => scope.mode(r) === 'full',
  );
}

/** 我删除的条目（按删除时间倒序，分页）。 */
export function listTrash(authorId: number, params: ListParams) {
  const conn = getDb();
  const limit = clampLimit(params.limit);
  const before = params.from ?? null;
  const args: unknown[] = [authorId];
  let sql = `SELECT ${ENTRY_COLS} FROM entries e WHERE e.author_id = ? AND e.deleted_at IS NOT NULL AND e.kind != 'comment'`;
  if (before) {
    sql += ' AND e.deleted_at < ?';
    args.push(before);
  }
  sql += ' ORDER BY e.deleted_at DESC, e.id DESC LIMIT ?';
  args.push(limit + 1);
  const rows = conn.prepare(sql).all(...args) as EntryRow[];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: serializeMany(conn, authorId, page),
    next_cursor: rows.length > limit && last ? String(last.deleted_at) : null,
  };
}

/** 恢复条目（作者本人）。同时恢复与它同一次删除的评论。 */
export function restoreEntry(authorId: number, uid: string) {
  return tx(() => {
    const conn = getDb();
    const row = getEntryByUid(conn, uid);
    if (!row) throw new AppError('NOT_FOUND', '条目不存在');
    if (row.author_id !== authorId) throw new AppError('FORBIDDEN', '只有作者可以恢复');
    if (row.deleted_at === null) return serializeEntry(conn, authorId, row);
    const deletedAt = row.deleted_at;
    const now = nowSec();
    conn
      .prepare('UPDATE entries SET deleted_at = NULL, updated_at = ?, updated_at_ms = ? WHERE id = ?')
      .run(now, nowMs(), row.id);
    if (row.kind !== 'comment') {
      conn
        .prepare(`UPDATE entries SET deleted_at = NULL, updated_at = ?, updated_at_ms = ? WHERE parent_uid = ? AND kind = 'comment' AND deleted_at = ?`)
        .run(now, nowMs(), row.uid, deletedAt);
    }
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'upsert', authorId, coupleId: row.couple_id ?? null, visibility: row.visibility, actorId: authorId });
    return serializeEntry(conn, authorId, getEntryByUid(conn, uid)!);
  });
}

/** 彻底删除（作者本人，仅回收站里的条目）。 */
export function purgeEntry(authorId: number, uid: string) {
  const purged = tx(() => {
    const conn = getDb();
    const row = getEntryByUid(conn, uid);
    if (!row) throw new AppError('NOT_FOUND', '条目不存在');
    if (row.author_id !== authorId) throw new AppError('FORBIDDEN', '只有作者可以彻底删除');
    if (row.deleted_at === null) throw new AppError('CONFLICT', '条目不在回收站，请先删除');
    // 先记下要清理的磁盘文件，行删成功后再删（事务回滚不丢数据）
    const attRows = conn
      .prepare(
        `SELECT a.storage_key AS sk, a.thumb_key AS tk FROM attachments a
          WHERE a.entry_uid = ? OR a.entry_uid IN (SELECT uid FROM entries WHERE parent_uid = ? AND kind = 'comment')`,
      )
      .all(row.uid, row.uid) as Array<{ sk: string | null; tk: string | null }>;
    const diskKeys = attRows.flatMap((r) => [r.sk, r.tk]).filter((k): k is string => !!k);
    const commentIds = row.kind === 'comment' ? [] : (conn.prepare(`SELECT id FROM entries WHERE parent_uid = ? AND kind = 'comment'`).all(row.uid) as { id: number }[]).map((r) => r.id);
    const ids = [row.id, ...commentIds];
    for (const id of ids) {
      conn.prepare('DELETE FROM reactions WHERE entry_id = ?').run(id);
      conn.prepare('DELETE FROM entry_tags WHERE entry_id = ?').run(id);
    }
    conn.prepare('DELETE FROM attachments WHERE entry_uid = ?').run(row.uid);
    if (commentIds.length) {
      conn.prepare(`DELETE FROM attachments WHERE entry_uid IN (SELECT uid FROM entries WHERE parent_uid = ? AND kind = 'comment')`).run(row.uid);
      conn.prepare(`DELETE FROM entries WHERE parent_uid = ? AND kind = 'comment'`).run(row.uid);
    }
    conn.prepare('DELETE FROM entries WHERE id = ?').run(row.id);
    recordChange({ entity: 'entry', entityUid: row.uid, op: 'delete', authorId, coupleId: row.couple_id ?? null, visibility: row.visibility, actorId: authorId });
    return { ok: true, diskKeys };
  });
  for (const k of purged.diskKeys) {
    try {
      localDisk.remove(k);
    } catch {
      /* 文件可能已被孤儿清理移除 */
    }
  }
  return { ok: true };
}

/**
 * 月历（P-C2）：我和伴侣在 [from, to) 内的条目（不含评论），逐条过可见性。
 * 返回原始行，供日历按天聚合；上限 3000 行，足够一个月。
 */
export function listCalendarRows(viewerId: number, authorIds: number[], from: number, to: number) {
  const conn = getDb();
  const ph = authorIds.map(() => '?').join(',');
  const now = nowSec();
  const scope = entryScope(conn, viewerId, now);
  const vis = scope.visibleWhere('e');
  const rows = conn
    .prepare(
      `SELECT ${ENTRY_COLS} FROM entries e
        WHERE e.author_id IN (${ph}) AND e.kind != 'comment' AND e.state = 'normal'
          AND e.occurred_at >= ? AND e.occurred_at < ? AND ${vis.sql}
        ORDER BY e.occurred_at ASC, e.id ASC LIMIT 3000`,
    )
    .all(...authorIds, from, to, ...vis.params) as EntryRow[];
  return rows
    .filter((r) => scope.mode(r) !== 'none')
    .map((r) => ({ row: r, entry: serializeEntry(conn, viewerId, r) }));
}

/** 该作者是否已用过这个 client_id（离线重放时为 true，用于跳过重复通知）。 */
