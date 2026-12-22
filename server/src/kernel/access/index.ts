/**
 * 可见性矩阵 —— 全站唯一实现。
 *
 * 规则（REQUIREMENTS.md §3 / ARCHITECTURE.md §2.5）：三档可见性
 *   查看者等级：访客 0 / 已登录用户 1 / 情侣 3 / 作者 4 / 被屏蔽 -1
 *   阈值：public 1（需登录）/ couple 3 / private 4；访客（rank 0）看不到任何条目
 *   canView ⇔ 无屏蔽 && rank ≥ threshold(visibility)，再叠加时空胶囊规则
 *
 * 任何读路径（时间线、动态、广场、主页、详情、评论、附件、搜索、统计、导出、同步）
 * 都必须经过本模块；禁止在路由/服务里另写一套判断。
 */
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';

export const VISIBILITIES = ['public', 'couple', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const VIS_THRESHOLD: Record<Visibility, number> = {
  public: 1,
  couple: 3,
  private: 4,
};

/** 旧客户端可能还在写 registered / friends，一律按 public 处理（不报错）。 */
export function normalizeVisibility(v: unknown): unknown {
  return v === 'registered' || v === 'friends' ? 'public' : v;
}

export function isVisibility(v: unknown): v is Visibility {
  return typeof v === 'string' && (VISIBILITIES as readonly string[]).includes(v);
}

export interface AccessEntry {
  id: number;
  uid: string;
  author_id: number;
  parent_uid: string | null;
  kind: string;
  visibility: Visibility;
  locked_until: number | null;
  deleted_at: number | null;
  state: string;
  /** 情侣级条目发布时所属情侣；NULL = 作者发布时未绑定（只有作者自己可见）。 */
  couple_id?: number | null;
}

export type EntryViewMode = 'full' | 'envelope' | 'none';

export function isBlockedEitherWay(conn: Db, a: number, b: number): boolean {
  if (a === b) return false;
  const row = conn
    .prepare(
      `SELECT 1 AS x FROM user_blocks
        WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1`,
    )
    .get(a, b, b, a);
  return !!row;
}

export function activeCoupleBetween(conn: Db, a: number, b: number): { id: number } | null {
  if (a === b) return null;
  const row = conn
    .prepare(
      `SELECT id FROM couples
        WHERE status = 'active'
          AND ((user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?))
        LIMIT 1`,
    )
    .get(a, b, b, a) as { id: number } | undefined;
  return row ?? null;
}

export function activeCoupleOf(conn: Db, userId: number): { id: number; partner_id: number } | null {
  const row = conn
    .prepare(
      `SELECT id, user_a_id, user_b_id FROM couples
        WHERE status = 'active' AND (user_a_id = ? OR user_b_id = ?) LIMIT 1`,
    )
    .get(userId, userId) as { id: number; user_a_id: number; user_b_id: number } | undefined;
  if (!row) return null;
  return { id: row.id, partner_id: row.user_a_id === userId ? row.user_b_id : row.user_a_id };
}

/** 有效活动情侣：排除任一方向已屏蔽的伴侣，供仪式、日历、回顾、小应用、通知等情侣业务域使用。 */
export function effectiveActiveCoupleOf(conn: Db, userId: number): { id: number; partner_id: number } | null {
  const c = activeCoupleOf(conn, userId);
  if (!c) return null;
  return isBlockedEitherWay(conn, userId, c.partner_id) ? null : c;
}

function isUserActive(conn: Db, userId: number): boolean {
  const row = conn.prepare(`SELECT status FROM users WHERE id = ?`).get(userId) as { status: string } | undefined;
  return row?.status === 'active';
}

/**
 * 查看者对作者内容的等级。
 * 被屏蔽（任一方向）→ -1；作者本人 → 4；active 情侣 → 3；已登录 → 1；未登录 → 0。
 */
export function viewerRank(conn: Db, viewerId: number | null, authorId: number): number {
  if (viewerId !== null && viewerId === authorId) return 4;
  if (viewerId === null) return 0;
  if (isBlockedEitherWay(conn, viewerId, authorId)) return -1;
  if (activeCoupleBetween(conn, viewerId, authorId)) return 3;
  return 1;
}

function isCapsuleLocked(entry: AccessEntry, now: number): boolean {
  return entry.kind === 'capsule' && entry.locked_until !== null && entry.locked_until > now;
}

function resolveRoot(conn: Db, entry: AccessEntry): AccessEntry {
  if (!entry.parent_uid) return entry;
  const root = conn
    .prepare(
      `SELECT id, uid, author_id, parent_uid, kind, visibility, locked_until, deleted_at, state, couple_id
         FROM entries WHERE uid = ? AND parent_uid IS NULL`,
    )
    .get(entry.parent_uid) as AccessEntry | undefined;
  return root ?? entry;
}

/**
 * 条目对查看者的展示模式：
 *  - full：完整可见
 *  - envelope：情侣可见但胶囊未解锁 → 封存信封（无标题/正文/附件/评论）
 *  - none：不可见
 * 评论继承根条目的可见性与胶囊状态。
 */
export function entryViewMode(conn: Db, viewerId: number | null, entry: AccessEntry, now: number): EntryViewMode {
  if (entry.deleted_at !== null) return 'none';
  const root = resolveRoot(conn, entry);
  if (root.deleted_at !== null) return 'none';

  const isAuthor = viewerId !== null && viewerId === root.author_id;
  if (isAuthor) {
    // 评论作者被停用后，对其以外的人（含根条目作者）隐藏；作者本人看自己条目不受影响
    if (entry.parent_uid && entry.author_id !== viewerId && !isUserActive(conn, entry.author_id)) return 'none';
    return 'full';
  }

  // 账号停用后，其公开/情侣内容与评论立即对外下线
  if (!isUserActive(conn, root.author_id)) return 'none';
  if (entry.parent_uid && entry.author_id !== viewerId && !isUserActive(conn, entry.author_id)) return 'none';

  const rank = viewerRank(conn, viewerId, root.author_id);
  if (rank < 0) return 'none';

  // 胶囊只允许 couple / private；private 已由等级判定挡住。旧客户端的 registered / friends 按 public 处理
  const vis = (normalizeVisibility(root.visibility) as Visibility) ?? 'public';
  if (vis === 'private' || rank < VIS_THRESHOLD[vis]) return 'none';

  // 情侣级内容归属发布时的那一对：解绑后新伴侣看不到旧情侣的内容；发布时未绑定（couple_id 为空）的只有作者可见。
  if (root.visibility === 'couple') {
    const couple = viewerId !== null ? activeCoupleBetween(conn, viewerId, root.author_id) : null;
    if (!couple || root.couple_id === null || root.couple_id === undefined || couple.id !== root.couple_id) return 'none';
  }

  if (isCapsuleLocked(root, now)) {
    // 锁定期间：作者见全文（上面已返回），情侣只得到信封，其他人完全不可见
    return rank >= 3 ? 'envelope' : 'none';
  }
  return 'full';
}

export function canViewEntry(conn: Db, viewerId: number | null, entry: AccessEntry, now: number): boolean {
  return entryViewMode(conn, viewerId, entry, now) === 'full';
}

export function canInteractEntry(conn: Db, viewerId: number | null, entry: AccessEntry, now: number): boolean {
  if (viewerId === null) return false;
  return canViewEntry(conn, viewerId, entry, now);
}

export interface AttachmentAccessRow {
  uid: string;
  uploader_id: number;
  entry_uid: string | null;
}

/** 附件可见性继承所属条目；未挂载附件仅上传者可见。 */
export function canServeAttachment(
  conn: Db,
  viewerId: number | null,
  attachment: AttachmentAccessRow,
  now: number,
): 'full' | 'none' {
  if (attachment.entry_uid === null) {
    return viewerId !== null && viewerId === attachment.uploader_id ? 'full' : 'none';
  }
  const entry = conn
    .prepare(
      `SELECT id, uid, author_id, parent_uid, kind, visibility, locked_until, deleted_at, state, couple_id
         FROM entries WHERE uid = ?`,
    )
    .get(attachment.entry_uid) as AccessEntry | undefined;
  if (!entry) return 'none';
  return canViewEntry(conn, viewerId, entry, now) ? 'full' : 'none';
}

export function assertVisible(mode: EntryViewMode, what = '条目'): void {
  if (mode === 'none') throw new AppError('NOT_FOUND', `${what}不存在`);
}
