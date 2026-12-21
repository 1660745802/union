import type { Db } from './db/index.js';
import type { Role } from './auth/tokens.js';

export interface UserRow {
  id: number;
  uid: string;
  username: string;
  password_hash: string;
  nickname: string;
  avatar_attachment_uid: string | null;
  bio: string;
  role: Role;
  status: 'active' | 'disabled';
  default_visibility: string;
  token_version: number;
  created_at: number;
  updated_at: number;
  solo_mode?: number;
}

export interface UserBrief {
  uid: string;
  username: string;
  nickname: string;
  avatar_attachment_uid: string | null;
  /** 站务小助手（role='bot'）发的内容，客户端据此特殊呈现 */
  is_bot: boolean;
}

export const USER_COLUMNS =
  'id, uid, username, password_hash, nickname, avatar_attachment_uid, bio, role, status, default_visibility, token_version, created_at, updated_at, solo_mode';

export function findUserById(conn: Db, id: number): UserRow | undefined {
  return conn.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as UserRow | undefined;
}

export function findUserByUid(conn: Db, uid: string): UserRow | undefined {
  return conn.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE uid = ?`).get(uid) as UserRow | undefined;
}

export function findUserByUsername(conn: Db, username: string): UserRow | undefined {
  return conn.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE username = ?`).get(username) as UserRow | undefined;
}

/**
 * 站务小助手账号 id，口径与 ai/helper.ts ensureHelperUser 一致（但只查不建）：
 * 1) 站里 username=bot 的启用管理员优先（用户定的「发帖管理」账号）；2) 否则取 ai_settings.helper_user_id。
 * 不依赖小助手是否已发过帖。ai_settings 表不存在时（极早期库）按无处理。
 */
export function helperAccountId(conn: Db): number | null {
  try {
    const bot = conn.prepare(`SELECT id FROM users WHERE username = 'bot' AND role = 'admin' AND status = 'active'`).get() as
      | { id: number }
      | undefined;
    if (bot) return bot.id;
    const r = conn.prepare(`SELECT value FROM ai_settings WHERE key = 'helper_user_id'`).get() as { value: string } | undefined;
    const n = Number(r?.value);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function userBrief(
  row: Pick<UserRow, 'uid' | 'username' | 'nickname' | 'avatar_attachment_uid' | 'role'> & { id?: number },
  helperId: number | null = null,
): UserBrief {
  return {
    uid: row.uid,
    username: row.username,
    nickname: row.nickname || row.username,
    avatar_attachment_uid: row.avatar_attachment_uid,
    // role=bot，或被设为小助手发帖账号（可能是保持 admin 角色的 bot 管理员）
    is_bot: row.role === 'bot' || (helperId !== null && row.id === helperId),
  };
}

/** 公开字段（不含密码哈希、token 等）。作者本人看自己时才带 default_visibility/role 等。 */
export function toPublicUser(row: UserRow, self = false) {
  return {
    uid: row.uid,
    username: row.username,
    nickname: row.nickname || row.username,
    avatar_attachment_uid: row.avatar_attachment_uid,
    bio: row.bio,
    created_at: row.created_at,
    ...(self
      ? { role: row.role, status: row.status, default_visibility: row.default_visibility, solo_mode: !!row.solo_mode }
      : {}),
  };
}

export function getUserBriefMap(conn: Db, ids: number[]): Map<number, UserBrief> {
  const map = new Map<number, UserBrief>();
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return map;
  const placeholders = uniq.map(() => '?').join(',');
  const rows = conn
    .prepare(`SELECT id, uid, username, nickname, avatar_attachment_uid, role FROM users WHERE id IN (${placeholders})`)
    .all(...uniq) as Array<UserBrief & { id: number; role: Role}>;
  const helperId = helperAccountId(conn);
  for (const r of rows) {
    map.set(r.id, userBrief(r, helperId));
  }
  return map;
}
