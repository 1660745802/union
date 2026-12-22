import bcrypt from 'bcryptjs';
import { config } from '../../config.js';
import { getDb, tx, type Db } from '../../kernel/db/index.js';
import { getAttachmentRow, isImageMime } from '../media/service.js';
import { nowSec } from '../../kernel/clock.js';
import { newInviteCode, newUid } from '../../kernel/ids.js';
import { AppError } from '../../kernel/errors.js';
import { bumpRev, recordChange } from '../../kernel/sync.js';
import { revokeAllForUser } from '../../kernel/auth/tokens.js';
import { findUserById, findUserByUsername, toPublicUser, type UserRow } from '../../kernel/users.js';
import { VISIBILITIES, type Visibility } from '../../kernel/access/index.js';
import { issueTokenPair, rotateRefreshToken, revokeRefreshFamily, type IssuedTokens } from '../../kernel/auth/tokens.js';
import { disconnectUser } from '../miniapps/service.js';

const BCRYPT_COST = 10;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('union-timing-equalizer-dummy', BCRYPT_COST);
export const USERNAME_RE = /^[a-zA-Z0-9_]{2,32}$/;

function hashPassword(pw: string): string {
  return bcrypt.hashSync(pw, BCRYPT_COST);
}
function verifyPassword(pw: string, hash: string): boolean {
  return bcrypt.compareSync(pw, hash);
}

export function setupStatus() {
  const db = getDb();
  const count = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  return {
    needs_setup: count === 0,
    registration_mode: config().allowRegistration,
    site_name: config().siteName,
    invites_required: config().allowRegistration === 'invite',
  };
}

/** 首次初始化：创建 admin 账号。已有用户时拒绝。 */
export function setupAdmin(input: { username: string; password: string; nickname?: string }) {
  return tx(() => {
    const db = getDb();
    const n = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    if (n > 0) throw new AppError('ALREADY_SETUP', '已完成初始化');
    const now = nowSec();
    const res = db
      .prepare(
        `INSERT INTO users (uid, username, password_hash, nickname, role, status, default_visibility, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'admin', 'active', 'couple', ?, ?)`,
      )
      .run(newUid(), input.username, hashPassword(input.password), input.nickname?.trim() || input.username, now, now);
    const user = findUserById(db, Number(res.lastInsertRowid))!;
    return { user: toPublicUser(user, true), tokens: issueTokenPair(user) };
  });
}

function consumeInvite(db: Db, code: string, userId: number | null): void {
  const now = nowSec();
  const row = db.prepare('SELECT id, used_by, expires_at FROM invite_codes WHERE code = ?').get(code) as
    | { id: number; used_by: number | null; expires_at: number | null }
    | undefined;
  if (!row) throw new AppError('INVITE_INVALID', '邀请码无效');
  if (row.used_by !== null) throw new AppError('INVITE_INVALID', '邀请码已被使用');
  if (row.expires_at !== null && row.expires_at <= now) throw new AppError('INVITE_INVALID', '邀请码已过期');
  if (userId !== null) {
    // 注册流程：在事务里标记使用（失败回滚则不消耗）
    db.prepare('UPDATE invite_codes SET used_by = ?, used_at = ? WHERE id = ? AND used_by IS NULL').run(userId, now, row.id);
  }
}

/** 注册（open 直接注册；invite 需要邀请码；closed 拒绝）。 */
export function register(input: { username: string; password: string; nickname?: string; invite_code?: string }) {
  return tx(() => {
    const db = getDb();
    const mode = config().allowRegistration;
    if (mode === 'closed') throw new AppError('REGISTRATION_CLOSED', '本站已关闭注册');

    let inviteId: number | null = null;
    let invitedBy: number | null = null;
    if (mode === 'invite') {
      if (!input.invite_code) throw new AppError('INVITE_INVALID', '需要邀请码');
      const now = nowSec();
      const row = db
        .prepare('SELECT id, used_by, expires_at, created_by FROM invite_codes WHERE code = ?')
        .get(input.invite_code.trim()) as { id: number; used_by: number | null; expires_at: number | null; created_by: number } | undefined;
      if (!row || row.used_by !== null || (row.expires_at !== null && row.expires_at <= now)) {
        throw new AppError('INVITE_INVALID', '邀请码无效或已使用');
      }
      inviteId = row.id;
      invitedBy = row.created_by;
    }

    if (findUserByUsername(db, input.username)) throw new AppError('CONFLICT', '用户名已被占用');

    const now = nowSec();
    const res = db
      .prepare(
        `INSERT INTO users (uid, username, password_hash, nickname, role, status, default_visibility, invited_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'member', 'active', 'couple', ?, ?, ?)`,
      )
      .run(newUid(), input.username, hashPassword(input.password), input.nickname?.trim() || input.username, invitedBy, now, now);
    const userId = Number(res.lastInsertRowid);

    if (inviteId !== null) {
      const upd = db.prepare('UPDATE invite_codes SET used_by = ?, used_at = ? WHERE id = ? AND used_by IS NULL').run(userId, now, inviteId);
      if (upd.changes !== 1) throw new AppError('INVITE_INVALID', '邀请码已被使用');
    }

    const user = findUserById(db, userId)!;
    return { user: toPublicUser(user, true), tokens: issueTokenPair(user) };
  });
}

export function login(username: string, password: string) {
  const db = getDb();
  const user = findUserByUsername(db, username);
  // 无论账号是否存在均执行一次 bcrypt 对比，抹平响应耗时差异，防用户名枚举时间侧信道
  const hash = user ? user.password_hash : DUMMY_PASSWORD_HASH;
  const matched = verifyPassword(password, hash);
  if (!user || !matched) {
    throw new AppError('AUTH_INVALID', '用户名或密码错误');
  }
  if (user.status !== 'active') throw new AppError('USER_DISABLED', '账号已被停用');
  return { user: toPublicUser(user, true), tokens: issueTokenPair(user) };
}

export function refresh(refreshToken: string): IssuedTokens {
  const rotated = rotateRefreshToken(refreshToken);
  return { access_token: rotated.access_token, refresh_token: rotated.refresh_token, expires_in: rotated.expires_in };
}

export function logout(refreshToken: string | undefined): void {
  if (refreshToken) revokeRefreshFamily(refreshToken);
}

export function getMe(userId: number) {
  const user = findUserById(getDb(), userId);
  if (!user) throw new AppError('NOT_FOUND', '用户不存在');
  return toPublicUser(user, true);
}

const PATCHABLE_VIS = new Set<string>(VISIBILITIES);

export function updateMe(
  userId: number,
  patch: { nickname?: string; bio?: string; avatar_attachment_uid?: string | null; default_visibility?: Visibility; solo_mode?: boolean },
) {
  return tx(() => {
    const db = getDb();
    const user = findUserById(db, userId)!;
    const sets: string[] = [];
    const args: unknown[] = [];
    if (patch.nickname !== undefined) {
      sets.push('nickname = ?');
      args.push(patch.nickname.trim());
    }
    if (patch.bio !== undefined) {
      sets.push('bio = ?');
      args.push(patch.bio.trim());
    }
    if (patch.avatar_attachment_uid !== undefined) {
      if (patch.avatar_attachment_uid !== null) {
        // 头像必须是自己上传的图片：防借他人附件或非图片当头像
        const att = getAttachmentRow(patch.avatar_attachment_uid);
        if (!att || att.uploader_id !== userId || !isImageMime(att.mime_type)) {
          throw new AppError('VALIDATION', '头像需要用自己上传的图片');
        }
      }
      sets.push('avatar_attachment_uid = ?');
      args.push(patch.avatar_attachment_uid);
    }
    if (patch.default_visibility !== undefined && PATCHABLE_VIS.has(patch.default_visibility)) {
      sets.push('default_visibility = ?');
      args.push(patch.default_visibility);
    }
    if (patch.solo_mode !== undefined) {
      sets.push('solo_mode = ?');
      args.push(patch.solo_mode ? 1 : 0);
    }
    if (sets.length > 0) {
      sets.push('updated_at = ?');
      args.push(nowSec(), userId);
      db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...args);
      recordChange({ entity: 'profile', entityUid: user.uid, op: 'upsert', authorId: userId, actorId: userId });
    }
    return toPublicUser(findUserById(db, userId)!, true);
  });
}

export function changePassword(userId: number, currentPassword: string, newPassword: string) {
  return tx(() => {
    const db = getDb();
    const user = findUserById(db, userId)!;
    if (!verifyPassword(currentPassword, user.password_hash)) {
      throw new AppError('AUTH_INVALID', '当前密码不正确');
    }
    db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      nowSec(),
      userId,
    );
    revokeAllForUser(userId);
    disconnectUser(userId);
    return { ok: true };
  });
}

// ── 管理端 ─────────────────────────────────────────────

export function createInvite(createdBy: number, input: { note?: string; expires_in_sec?: number | null }) {
  const db = getDb();
  const now = nowSec();
  let code = newInviteCode();
  for (let i = 0; i < 5; i++) {
    const exists = db.prepare('SELECT 1 AS x FROM invite_codes WHERE code = ?').get(code);
    if (!exists) break;
    code = newInviteCode();
  }
  const expiresAt =
    input.expires_in_sec && input.expires_in_sec > 0 ? now + input.expires_in_sec : null;
  const res = db
    .prepare('INSERT INTO invite_codes (code, created_by, note, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(code, createdBy, input.note ?? '', expiresAt, now);
  return getInvite(Number(res.lastInsertRowid));
}

function getInvite(id: number) {
  const row = getDb()
    .prepare(
      `SELECT i.id, i.code, i.note, i.created_by, i.used_by, i.expires_at, i.created_at, i.used_at,
              c.username AS created_by_username, u.username AS used_by_username
         FROM invite_codes i
         LEFT JOIN users c ON c.id = i.created_by
         LEFT JOIN users u ON u.id = i.used_by
        WHERE i.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!row) throw new AppError('NOT_FOUND', '邀请码不存在');
  return row;
}

const MY_INVITE_LIMIT = 5;

/** 我手里还没用掉、也没过期的邀请数。 */
function openInviteCount(userId: number): number {
  return (
    getDb()
      .prepare('SELECT COUNT(*) AS n FROM invite_codes WHERE created_by = ? AND used_by IS NULL AND (expires_at IS NULL OR expires_at > ?)')
      .get(userId, nowSec()) as { n: number }
  ).n;
}

function toMyInvite(r: { id: number; code: string; expires_at: number | null; created_at: number; used_by: number | null; used_at: number | null }) {
  const now = nowSec();
  const used = r.used_by !== null;
  return {
    id: r.id,
    code: r.code,
    expires_at: r.expires_at,
    created_at: r.created_at,
    status: used ? 'used' : r.expires_at !== null && r.expires_at <= now ? 'expired' : 'open',
    used_at: used ? r.used_at : null,
  };
}

/** 我的邀请：只看得到码本身和它的状态，看不到谁用了。 */
export function listMyInvites(userId: number) {
  const rows = getDb()
    .prepare(
      `SELECT id, code, expires_at, created_at, used_by, used_at FROM invite_codes
        WHERE created_by = ? ORDER BY id DESC LIMIT 50`,
    )
    .all(userId) as Parameters<typeof toMyInvite>[0][];
  return { items: rows.map(toMyInvite), limit: MY_INVITE_LIMIT, open_count: openInviteCount(userId) };
}

export function createMyInvite(userId: number, days: number) {
  return tx(() => {
    if (openInviteCount(userId) >= MY_INVITE_LIMIT) {
      throw new AppError('CONFLICT', `手里最多同时留 ${MY_INVITE_LIMIT} 个邀请，先用掉或删掉一个吧`);
    }
    const inv = createInvite(userId, { expires_in_sec: days * 86400 });
    return toMyInvite(inv as Parameters<typeof toMyInvite>[0]);
  });
}

export function deleteMyInvite(userId: number, id: number) {
  const db = getDb();
  const row = db.prepare('SELECT created_by, used_by FROM invite_codes WHERE id = ?').get(id) as
    | { created_by: number; used_by: number | null }
    | undefined;
  if (!row || row.created_by !== userId) throw new AppError('NOT_FOUND', '没有找到这个邀请');
  if (row.used_by !== null) throw new AppError('CONFLICT', '已经被用掉的邀请不能删除');
  db.prepare('DELETE FROM invite_codes WHERE id = ?').run(id);
}

export function listInvites() {
  return getDb()
    .prepare(
      `SELECT i.id, i.code, i.note, i.created_by, i.used_by, i.expires_at, i.created_at, i.used_at,
              c.username AS created_by_username, u.username AS used_by_username
         FROM invite_codes i
         LEFT JOIN users c ON c.id = i.created_by
         LEFT JOIN users u ON u.id = i.used_by
        ORDER BY i.id DESC LIMIT 200`,
    )
    .all();
}

export function deleteInvite(id: number) {
  const db = getDb();
  const row = db.prepare('SELECT used_by FROM invite_codes WHERE id = ?').get(id) as { used_by: number | null } | undefined;
  if (!row) throw new AppError('NOT_FOUND', '邀请码不存在');
  if (row.used_by !== null) throw new AppError('CONFLICT', '已使用的邀请码不可删除');
  db.prepare('DELETE FROM invite_codes WHERE id = ?').run(id);
}

export function listUsers() {
  const rows = getDb().prepare(`SELECT * FROM users ORDER BY id ASC`).all() as UserRow[];
  return rows.map((u) => ({ ...toPublicUser(u, true), uid: u.uid }));
}

export function setUserStatus(adminId: number, userUid: string, status: 'active' | 'disabled') {
  return tx(() => {
    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE uid = ?').get(userUid) as UserRow | undefined;
    if (!user) throw new AppError('NOT_FOUND', '用户不存在');
    if (user.id === adminId && status === 'disabled') throw new AppError('CONFLICT', '不能停用自己');
    if (user.role === 'admin' && status === 'disabled') throw new AppError('CONFLICT', '管理员不能被停用');
    db.prepare('UPDATE users SET status = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?').run(
      status,
      nowSec(),
      user.id,
    );
    if (status === 'disabled') {
      revokeAllForUser(user.id);
      disconnectUser(user.id);
    }
    bumpRev(db);
    recordChange({ entity: 'profile', entityUid: user.uid, op: 'upsert', authorId: user.id, actorId: adminId });
    return toPublicUser(findUserById(db, user.id)!, true);
  });
}

export function setUserRole(adminId: number, userUid: string, role: 'admin' | 'member') {
  return tx(() => {
    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE uid = ?').get(userUid) as UserRow | undefined;
    if (!user) throw new AppError('NOT_FOUND', '用户不存在');
    if (user.role === role) return toPublicUser(user, true);
    // 全站只有一个管理员：不能提升别人，也不能把管理员降下来
    throw new AppError('CONFLICT', '只能有一个管理员');
  });
}

export function adminResetPassword(adminId: number, userUid: string, newPassword: string) {
  return tx(() => {
    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE uid = ?').get(userUid) as UserRow | undefined;
    if (!user) throw new AppError('NOT_FOUND', '用户不存在');
    if (user.role === 'bot') throw new AppError('FORBIDDEN', '不能重置系统小助手的密码');
    db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      nowSec(),
      user.id,
    );
    revokeAllForUser(user.id);
    disconnectUser(user.id);
    return { ok: true };
  });
}
