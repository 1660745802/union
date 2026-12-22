import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { AppError } from './errors.js';
import { getDb } from './db/index.js';
import { ANONYMOUS, verifyAccessToken, type Requester, type Role } from './auth/tokens.js';
import { nowSec } from './clock.js';

declare module 'fastify' {
  interface FastifyRequest {
    requester: Requester;
    authError: AppError | null;
  }
}

export function ok(reply: FastifyReply, data: unknown, status = 200): FastifyReply {
  return reply.code(status).send({ data });
}

/**
 * 解析 Authorization: Bearer <token> 并校验用户状态与 token_version。
 * 不抛错：有效则注入 requester；无效则记录 authError（受保护路由调用 requireUserId 时抛出）。
 * 公开路由即使带了过期令牌也可匿名访问。
 */
export function resolveRequester(request: FastifyRequest): void {
  request.requester = ANONYMOUS;
  request.authError = null;
  const header = request.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return;
  try {
    const payload = verifyAccessToken(header.slice(7));
    if (!payload) throw new AppError('AUTH_INVALID', '令牌无效或已过期');
    const row = getDb()
      .prepare(`SELECT role, status, token_version FROM users WHERE id = ?`)
      .get(payload.sub) as { role: Role; status: string; token_version: number } | undefined;
    if (!row) throw new AppError('AUTH_INVALID', '用户不存在');
    if (row.status !== 'active') throw new AppError('USER_DISABLED', '账号已被停用');
    if (row.token_version !== payload.ver) throw new AppError('AUTH_INVALID', '令牌已失效，请重新登录');
    request.requester = { userId: payload.sub, role: row.role, isAdmin: row.role === 'admin' };
  } catch (err) {
    request.authError = err instanceof AppError ? err : new AppError('AUTH_INVALID', '令牌无效或已过期');
  }
}

export function viewerOf(request: FastifyRequest): number | null {
  return request.requester?.userId ?? null;
}

export function requireUserId(request: FastifyRequest): number {
  if (request.authError) throw request.authError;
  if (!request.requester?.userId) throw new AppError('AUTH_REQUIRED', '请先登录');
  return request.requester.userId;
}

export function requireAdmin(request: FastifyRequest): number {
  const userId = requireUserId(request);
  if (!request.requester.isAdmin) throw new AppError('FORBIDDEN', '需要管理员权限');
  return userId;
}

export function parse<S extends ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const res = schema.safeParse(value);
  if (!res.success) {
    const first = res.error.issues[0];
    const path = first?.path?.join('.') ?? '';
    throw new AppError('VALIDATION', first ? `${path ? path + ': ' : ''}${first.message}` : '参数校验失败', res.error.issues);
  }
  return res.data;
}

export function now(): number {
  return nowSec();
}

export function installErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({
        error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) },
      });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: err.issues[0]?.message ?? '参数校验失败' } });
    }
    const anyErr = err as { statusCode?: number; message?: string };
    if (anyErr.statusCode && anyErr.statusCode >= 400 && anyErr.statusCode < 500) {
      const code = anyErr.statusCode === 429 ? 'RATE_LIMITED' : 'VALIDATION';
      return reply.code(anyErr.statusCode).send({ error: { code, message: anyErr.message ?? '请求无效' } });
    }
    request.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: '服务器内部错误' } });
  });
  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
  });
}

export function installAuthHook(app: FastifyInstance): void {
  app.decorateRequest('requester', null as unknown as Requester);
  app.decorateRequest('authError', null);
  app.addHook('onRequest', async (request) => {
    resolveRequester(request);
  });
}
