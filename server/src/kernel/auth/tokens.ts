import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import { getDb } from '../db/index.js';
import { nowSec } from '../clock.js';
import { newFamilyId } from '../ids.js';
import { AppError } from '../errors.js';

export type Role = 'admin' | 'member' | 'bot';

export interface AccessPayload {
  sub: number;
  ver: number;
  role: Role;
  typ: 'access';
}

export interface Requester {
  userId: number | null;
  role: Role | null;
  isAdmin: boolean;
}

export const ANONYMOUS: Requester = { userId: null, role: null, isAdmin: false };

export function signAccessToken(user: { id: number; role: Role; token_version: number }): string {
  const payload: AccessPayload = { sub: user.id, ver: user.token_version, role: user.role, typ: 'access' };
  return jwt.sign(payload, config().jwtSecret, { expiresIn: config().accessTokenTtlSec });
}

export function verifyAccessToken(token: string): AccessPayload | null {
  try {
    const payload = jwt.verify(token, config().jwtSecret) as unknown as AccessPayload;
    if (payload.typ !== 'access' || typeof payload.sub !== 'number') return null;
    return payload;
  } catch {
    return null;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface IssuedTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

/** 签发访问令牌 + 刷新令牌（新族）。 */
export function issueTokenPair(user: { id: number; role: Role; token_version: number }, familyId?: string): IssuedTokens {
  const db = getDb();
  const refresh = randomBytes(32).toString('hex');
  const family = familyId ?? newFamilyId();
  const now = nowSec();
  db.prepare(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(user.id, family, hashToken(refresh), now + config().refreshTokenTtlSec, now);
  return {
    access_token: signAccessToken(user),
    refresh_token: refresh,
    expires_in: config().accessTokenTtlSec,
  };
}

interface RefreshRow {
  id: number;
  user_id: number;
  family_id: string;
  expires_at: number;
  revoked_at: number | null;
}

/**
 * 刷新：旋转刷新令牌。旧令牌重用（已 revoked）→ 撤销整族并拒绝。
 */
export function rotateRefreshToken(refreshToken: string): IssuedTokens & { user_id: number } {
  const db = getDb();
  const now = nowSec();
  const row = db
    .prepare(
      `SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = ?`,
    )
    .get(hashToken(refreshToken)) as RefreshRow | undefined;
  if (!row) throw new AppError('AUTH_INVALID', '刷新令牌无效');
  if (row.revoked_at) {
    db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL').run(now, row.family_id);
    throw new AppError('AUTH_INVALID', '刷新令牌已失效，请重新登录');
  }
  if (row.expires_at <= now) throw new AppError('AUTH_INVALID', '刷新令牌已过期，请重新登录');

  const user = db
    .prepare(`SELECT id, role, status, token_version FROM users WHERE id = ?`)
    .get(row.user_id) as { id: number; role: Role; status: string; token_version: number } | undefined;
  if (!user) throw new AppError('AUTH_INVALID', '用户不存在');
  if (user.status !== 'active') throw new AppError('USER_DISABLED', '账号已被停用');

  const run = db.transaction(() => {
    db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(now, row.id);
    const refresh = randomBytes(32).toString('hex');
    db.prepare(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(user.id, row.family_id, hashToken(refresh), now + config().refreshTokenTtlSec, now);
    return {
      user_id: user.id,
      access_token: signAccessToken(user),
      refresh_token: refresh,
      expires_in: config().accessTokenTtlSec,
    };
  });
  return run();
}

/** 登出：撤销该刷新令牌所在族。 */
export function revokeRefreshFamily(refreshToken: string): void {
  const db = getDb();
  const row = db.prepare('SELECT family_id FROM refresh_tokens WHERE token_hash = ?').get(hashToken(refreshToken)) as
    | { family_id: string }
    | undefined;
  if (!row) return;
  db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL').run(
    nowSec(),
    row.family_id,
  );
}

export function revokeAllForUser(userId: number): void {
  getDb()
    .prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .run(nowSec(), userId);
}
