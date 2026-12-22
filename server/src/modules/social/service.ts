import { getDb, tx } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { dayKey } from '../../kernel/calendar.js';
import { newUid } from '../../kernel/ids.js';
import { AppError } from '../../kernel/errors.js';
import { bumpRev, recordChange } from '../../kernel/sync.js';
import { findUserByUid, findUserById, userBrief, type UserRow } from '../../kernel/users.js';
import { activeCoupleOf, isBlockedEitherWay } from '../../kernel/access/index.js';
import { disconnectUser } from '../miniapps/service.js';

type CoupleRow = {
  id: number;
  uid: string;
  user_a_id: number;
  user_b_id: number;
  requested_by: number;
  status: 'pending' | 'active' | 'ended';
  start_date: string | null;
  unbind_requested_by: number | null;
  unbind_requested_at: number | null;
  created_at: number;
  accepted_at: number | null;
  ended_at: number | null;
};

function partnerIdOf(c: CoupleRow, userId: number): number {
  return c.user_a_id === userId ? c.user_b_id : c.user_a_id;
}

function coupleDto(c: CoupleRow, viewerId: number) {
  const db = getDb();
  const partner = findUserById(db, partnerIdOf(c, viewerId));
  return {
    uid: c.uid,
    status: c.status,
    start_date: c.start_date,
    created_at: c.created_at,
    accepted_at: c.accepted_at,
    ended_at: c.ended_at,
    partner: partner ? userBrief(partner) : null,
    requested_by_me: c.requested_by === viewerId,
    unbind_requested_by_me: c.unbind_requested_by === viewerId,
    unbind_requested_at: c.unbind_requested_at,
  };
}

function pendingCoupleOf(db = getDb(), userId: number): CoupleRow | undefined {
  return db
    .prepare(`SELECT * FROM couples WHERE status = 'pending' AND (user_a_id = ? OR user_b_id = ?) ORDER BY id DESC LIMIT 1`)
    .get(userId, userId) as CoupleRow | undefined;
}

export function getCoupleState(userId: number) {
  const db = getDb();
  const active = activeCoupleOf(db, userId);
  if (active) {
    const c = db.prepare('SELECT * FROM couples WHERE id = ?').get(active.id) as CoupleRow;
    return { status: 'active' as const, couple: coupleDto(c, userId), pending: null, history_count: 0 };
  }
  const pending = pendingCoupleOf(db, userId);
  if (pending) return { status: 'pending' as const, couple: coupleDto(pending, userId), pending: null, history_count: 0 };
  const history = db
    .prepare(`SELECT COUNT(*) AS n FROM couples WHERE status = 'ended' AND (user_a_id = ? OR user_b_id = ?)`)
    .get(userId, userId) as { n: number };
  return { status: 'none' as const, couple: null, pending: null, history_count: history.n };
}

/** 绑定请求：targetUsername 为对方用户名。对方已有 active 或请求方已有 active → COUPLE_EXISTS。 */
export function requestCouple(userId: number, targetUsername: string) {
  return tx(() => {
    const db = getDb();
    const me = findUserById(db, userId)!;
    const target = db.prepare('SELECT * FROM users WHERE username = ?').get(targetUsername) as UserRow | undefined;
    if (!target) throw new AppError('NOT_FOUND', '对方不存在');
    if (target.id === userId) throw new AppError('VALIDATION', '不能与自己绑定');
    if (target.status !== 'active') throw new AppError('NOT_FOUND', '对方不存在');
    if (isBlockedEitherWay(db, userId, target.id)) throw new AppError('BLOCKED', '无法发送请求');

    if (activeCoupleOf(db, userId)) throw new AppError('COUPLE_EXISTS', '你已绑定了情侣');
    if (activeCoupleOf(db, target.id)) throw new AppError('COUPLE_EXISTS', '对方已绑定了情侣');

    // 对方已向我发出 pending 请求 → 视为接受
    const myPending = pendingCoupleOf(db, userId);
    if (myPending && myPending.requested_by === target.id && partnerIdOf(myPending, target.id) === userId) {
      return acceptCoupleTx(userId, myPending.uid);
    }
    if (pendingCoupleOf(db, userId)) throw new AppError('COUPLE_EXISTS', '你有待处理的绑定请求');
    if (pendingCoupleOf(db, target.id)) throw new AppError('CONFLICT', '对方有待处理的绑定请求');

    const now = nowSec();
    const res = db
      .prepare(
        `INSERT INTO couples (uid, user_a_id, user_b_id, requested_by, status, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`,
      )
      .run(newUid(), userId, target.id, userId, now);
    const c = db.prepare('SELECT * FROM couples WHERE id = ?').get(Number(res.lastInsertRowid)) as CoupleRow;
    return { couple: coupleDto(c, userId), requested_nickname: target.nickname || target.username, requested_username: target.username, requested_uid: target.uid, requester_nickname: me.nickname || me.username };
  });
}

/** 接受请求（只有被请求方可以接受）。 */
export function acceptCouple(userId: number, coupleUid: string, startDate?: string) {
  return tx(() => acceptCoupleTx(userId, coupleUid, startDate));
}
function acceptCoupleTx(userId: number, coupleUid: string, startDate?: string) {
  const db = getDb();
  const c = db.prepare('SELECT * FROM couples WHERE uid = ?').get(coupleUid) as CoupleRow | undefined;
  if (!c) throw new AppError('NOT_FOUND', '请求不存在');
  if (c.status !== 'pending') throw new AppError('COUPLE_NOT_ACTIVE', '请求已失效');
  if (partnerIdOf(c, c.requested_by) !== userId) throw new AppError('FORBIDDEN', '只有被邀请的一方可以接受');
  if (activeCoupleOf(db, c.user_a_id) || activeCoupleOf(db, c.user_b_id)) {
    throw new AppError('COUPLE_EXISTS', '其中一方已绑定其他情侣');
  }
  const now = nowSec();
  const effectiveStartDate = startDate ?? dayKey(now);
  // 互斥索引兜底
  try {
    db.prepare(
      `UPDATE couples SET status = 'active', accepted_at = ?, start_date = ? WHERE id = ?`,
    ).run(now, effectiveStartDate, c.id);
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes('UNIQUE') || msg.includes('COUPLE_EXISTS')) throw new AppError('COUPLE_EXISTS', '其中一方已绑定其他情侣');
    throw e;
  }
  bumpRev(db);
  const updated = db.prepare('SELECT * FROM couples WHERE id = ?').get(c.id) as CoupleRow;
  for (const uid of [c.user_a_id, c.user_b_id]) {
    const u = findUserById(db, uid);
    if (u) recordChange({ entity: 'profile', entityUid: u.uid, op: 'upsert', authorId: c.requested_by, coupleId: c.id, actorId: userId });
  }
  // 绑定生效后：双方 couple 级内容开始对彼此可见（viewerRank 实时计算），无需变更 visibility；
  // 但历史条目若希望仅在绑定期间可见也由其归属 couple_id 决定。这里刷新 rev 让客户端重新同步。
  return { couple: coupleDto(updated, userId) };
}

export function declineCouple(userId: number, coupleUid: string) {
  return tx(() => {
    const db = getDb();
    const c = db.prepare('SELECT * FROM couples WHERE uid = ?').get(coupleUid) as CoupleRow | undefined;
    if (!c) throw new AppError('NOT_FOUND', '请求不存在');
    if (c.status !== 'pending') throw new AppError('COUPLE_NOT_ACTIVE', '请求已失效');
    if (partnerIdOf(c, c.requested_by) !== userId && c.requested_by !== userId) {
      throw new AppError('FORBIDDEN', '无权操作');
    }
    db.prepare(`UPDATE couples SET status = 'ended', ended_at = ? WHERE id = ?`).run(nowSec(), c.id);
    return { ok: true };
  });
}

/** 申请解绑：任一方发起，需对方确认。 */
export function requestUnbind(userId: number, coupleUid: string) {
  return tx(() => {
    const db = getDb();
    const c = db.prepare('SELECT * FROM couples WHERE uid = ?').get(coupleUid) as CoupleRow | undefined;
    if (!c || (c.user_a_id !== userId && c.user_b_id !== userId)) throw new AppError('NOT_FOUND', '没有进行中的绑定');
    if (c.status !== 'active') throw new AppError('COUPLE_NOT_ACTIVE', '没有进行中的绑定');
    if (c.unbind_requested_by === userId) throw new AppError('CONFLICT', '已发起解绑，等待对方确认');
    if (c.unbind_requested_by !== null) {
      // 对方已经发起解绑 → 视为确认
      return confirmUnbind(userId, coupleUid);
    }
    db.prepare('UPDATE couples SET unbind_requested_by = ?, unbind_requested_at = ? WHERE id = ?').run(userId, nowSec(), c.id);
    const updated = db.prepare('SELECT * FROM couples WHERE id = ?').get(c.id) as CoupleRow;
    return { couple: coupleDto(updated, userId), pending_confirmation: true as const };
  });
}

/**
 * 确认解绑。couple 级内容按 couple_id 归属，解绑后自动对前伴侣不可见、也不会被新伴侣看到。
 * downgradeMine=true 时把"我"在这段关系里的情侣级条目改为 private（彻底收回）。
 */
export function confirmUnbind(userId: number, coupleUid: string, downgradeMine = false) {
  return tx(() => {
    const db = getDb();
    const c = db.prepare('SELECT * FROM couples WHERE uid = ?').get(coupleUid) as CoupleRow | undefined;
    if (!c || (c.user_a_id !== userId && c.user_b_id !== userId)) throw new AppError('NOT_FOUND', '没有进行中的绑定');
    if (c.status !== 'active') throw new AppError('COUPLE_NOT_ACTIVE', '没有进行中的绑定');
    if (c.unbind_requested_by === null || c.unbind_requested_by === userId) {
      throw new AppError('CONFLICT', '需要由另一方发起解绑请求');
    }
    db.prepare(`UPDATE couples SET status = 'ended', ended_at = ?, unbind_requested_by = NULL, unbind_requested_at = NULL WHERE id = ?`).run(
      nowSec(),
      c.id,
    );
    bumpRev(db);
    for (const uid of [c.user_a_id, c.user_b_id]) {
      const u = findUserById(db, uid);
      if (u) recordChange({ entity: 'profile', entityUid: u.uid, op: 'upsert', authorId: c.requested_by, coupleId: c.id, actorId: userId });
    }
    const downgraded = downgradeMine ? downgradeCoupleEntries(db, userId, c.id) : 0;
    disconnectUser(c.user_a_id);
    disconnectUser(c.user_b_id);
    return { ok: true as const, ended: true as const, downgraded };
  });
}

/** 撤回解绑申请（仅发起方，且对方尚未确认）。 */
export function withdrawUnbind(userId: number, coupleUid: string) {
  return tx(() => {
    const db = getDb();
    const c = db.prepare('SELECT * FROM couples WHERE uid = ?').get(coupleUid) as CoupleRow | undefined;
    if (!c || c.status !== 'active') throw new AppError('COUPLE_NOT_ACTIVE', '没有进行中的绑定');
    if (c.unbind_requested_by !== userId) throw new AppError('FORBIDDEN', '只有发起方可以撤回');
    db.prepare('UPDATE couples SET unbind_requested_by = NULL, unbind_requested_at = NULL WHERE id = ?').run(c.id);
    const updated = db.prepare('SELECT * FROM couples WHERE id = ?').get(c.id) as CoupleRow;
    return { couple: coupleDto(updated, userId) };
  });
}

// ── 屏蔽 ──────────────────────────────────────────────

export function listBlocks(userId: number) {
  const rows = getDb()
    .prepare(
      `SELECT b.blocked_id, b.created_at FROM user_blocks b WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
    )
    .all(userId) as { blocked_id: number; created_at: number }[];
  return rows
    .map((r) => {
      const u = findUserById(getDb(), r.blocked_id);
      return u ? { user: userBrief(u), created_at: r.created_at } : null;
    })
    .filter(Boolean);
}

export function blockUser(userId: number, targetUid: string) {
  return tx(() => {
    const db = getDb();
    const target = findUserByUid(db, targetUid);
    if (!target) throw new AppError('NOT_FOUND', '用户不存在');
    if (target.id === userId) throw new AppError('VALIDATION', '不能屏蔽自己');
    db.prepare('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(
      userId,
      target.id,
      nowSec(),
    );
    bumpRev(db);
    disconnectUser(userId);
    disconnectUser(target.id);
    return { ok: true };
  });
}

export function unblockUser(userId: number, targetUid: string) {
  return tx(() => {
    const db = getDb();
    const target = findUserByUid(db, targetUid);
    if (!target) throw new AppError('NOT_FOUND', '用户不存在');
    db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').run(userId, target.id);
    bumpRev(db);
    disconnectUser(userId);
    disconnectUser(target.id);
    return { ok: true };
  });
}

/** 修改当前绑定情侣的「在一起日期」（双方任一方可修改，同步触发变更记录）。 */
export function updateCoupleStartDate(userId: number, startDate: string) {
  return tx(() => {
    const db = getDb();
    const active = activeCoupleOf(db, userId);
    if (!active) throw new AppError('COUPLE_NOT_ACTIVE', '还没有绑定情侣');
    db.prepare(`UPDATE couples SET start_date = ? WHERE id = ?`).run(startDate, active.id);
    const updated = db.prepare('SELECT * FROM couples WHERE id = ?').get(active.id) as CoupleRow;
    for (const uid of [updated.user_a_id, updated.user_b_id]) {
      const u = findUserById(db, uid);
      if (u) recordChange({ entity: 'profile', entityUid: u.uid, op: 'upsert', authorId: uid, coupleId: updated.id, actorId: userId });
    }
    return { couple: coupleDto(updated, userId) };
  });
}

// ── 用户搜索 / 个人资料 ──────────────────────────────

export function searchUsers(userId: number | null, q: string) {
  const db = getDb();
  const like = `%${q.replace(/[%_]/g, (m) => '\\' + m)}%`;
  const rows = db
    .prepare(
      `SELECT * FROM users WHERE status = 'active' AND (username LIKE ? ESCAPE '\\' OR nickname LIKE ? ESCAPE '\\') ORDER BY id ASC LIMIT 30`,
    )
    .all(like, like) as UserRow[];
  return rows
    .filter((u) => u.id !== userId)
    .filter((u) => (userId === null ? true : !isBlockedEitherWay(db, userId, u.id)))
    .map((u) => userBrief(u));
}

/** 查看某用户主页（资料 + 权限可见的条目由 entries 模块提供，这里只返回关系上下文）。 */
export function userProfileContext(viewerId: number | null, targetUid: string) {
  const db = getDb();
  const target = findUserByUid(db, targetUid);
  if (!target) throw new AppError('NOT_FOUND', '用户不存在');
  const isSelf = viewerId === target.id;
  const blocked = viewerId !== null && !isSelf ? isBlockedEitherWay(db, viewerId, target.id) : false;
  let relation: 'self' | 'couple' | 'none' | 'blocked' = 'none';
  if (isSelf) relation = 'self';
  else if (blocked) relation = 'blocked';
  else if (viewerId !== null) {
    const c = activeCoupleOf(db, viewerId);
    if (c && c.partner_id === target.id) relation = 'couple';
  }
  return { target, isSelf, blocked, relation };
}

/** 把作者在某段（已结束的）关系里的情侣级条目改为 private。返回改动条数。 */
function downgradeCoupleEntries(db: ReturnType<typeof getDb>, authorId: number, coupleId: number): number {
  const rows = db
    .prepare(`SELECT uid FROM entries WHERE author_id = ? AND couple_id = ? AND visibility = 'couple' AND parent_uid IS NULL`)
    .all(authorId, coupleId) as { uid: string }[];
  db.prepare(
    `UPDATE entries SET visibility = 'private', updated_at = ?, updated_at_ms = ?
      WHERE author_id = ? AND couple_id = ? AND visibility = 'couple'`,
  ).run(nowSec(), Date.now(), authorId, coupleId);
  for (const r of rows) recordChange({ entity: 'entry', entityUid: r.uid, op: 'upsert', authorId, coupleId, visibility: 'private', actorId: authorId });
  return rows.length;
}
/** 解绑之后，作者也可以随时把某段旧关系里的情侣级内容收回为 private。 */
export function downgradePastCouple(userId: number, coupleUid: string) {
  return tx(() => {
    const db = getDb();
    const c = db.prepare('SELECT * FROM couples WHERE uid = ?').get(coupleUid) as CoupleRow | undefined;
    if (!c || (c.user_a_id !== userId && c.user_b_id !== userId)) throw new AppError('NOT_FOUND', '没有这段关系');
    if (c.status !== 'ended') throw new AppError('CONFLICT', '只能收回已结束关系里的内容');
    const n = downgradeCoupleEntries(db, userId, c.id);
    if (n > 0) bumpRev(db);
    return { downgraded: n };
  });
}
