import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireAdmin, requireUserId } from '../../kernel/http.js';
import { AppError } from '../../kernel/errors.js';
import * as svc from './service.js';
import { VISIBILITIES, normalizeVisibility } from '../../kernel/access/index.js';

const username = z
  .string()
  .regex(svc.USERNAME_RE, '用户名需为 2–32 位字母、数字或下划线');
const password = z.string().min(8, '密码至少 8 位').max(128, '密码过长');

const setupSchema = z.object({ username, password, nickname: z.string().max(40).optional() });
const registerSchema = z.object({
  username,
  password,
  nickname: z.string().max(40).optional(),
  invite_code: z.string().max(64).optional(),
});
const loginSchema = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) });
const refreshSchema = z.object({ refresh_token: z.string().min(10).max(256) });
const logoutSchema = z.object({ refresh_token: z.string().min(1).max(2048).optional() }).optional();
const patchMeSchema = z.object({
  nickname: z.string().min(1).max(40).optional(),
  bio: z.string().max(300).optional(),
  avatar_attachment_uid: z.string().max(32).nullable().optional(),
  default_visibility: z.preprocess(normalizeVisibility, z.enum(VISIBILITIES)).optional(),
  solo_mode: z.boolean().optional(),
});
const changePwSchema = z.object({ current_password: z.string().min(1).max(128), new_password: password });
const inviteSchema = z.object({
  note: z.string().max(120).optional(),
  expires_in_sec: z.number().int().positive().max(60 * 60 * 24 * 60).nullable().optional(),
});
const myInviteSchema = z.object({ days: z.number().int().min(1).max(30).default(7) });
const statusSchema = z.object({ status: z.enum(['active', 'disabled']) });
const roleSchema = z.object({ role: z.enum(['admin', 'member']) });
const resetPwSchema = z.object({ new_password: password });

export async function identityRoutes(app: FastifyInstance): Promise<void> {
  // ── 初始化与注册开关 ──────────────────────────────
  app.get('/api/v1/setup/status', async (_req, reply) => ok(reply, svc.setupStatus()));

  app.post(
    '/api/v1/setup',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(setupSchema, req.body);
      const result = svc.setupAdmin(body);
      return ok(reply, result, 201);
    },
  );

  app.post(
    '/api/v1/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(registerSchema, req.body);
      const result = svc.register(body);
      return ok(reply, result, 201);
    },
  );

  app.post(
    '/api/v1/auth/login',
    {
      config: {
        // 限流在 preHandler 阶段按 IP+归一化小写账号 计数，避免大小写变体绕过
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          keyGenerator: (req) => {
            const u = (req.body as { username?: string } | undefined)?.username;
            return `${req.ip}|${typeof u === 'string' ? u.trim().toLowerCase().slice(0, 64) : ''}`;
          },
        },
      },
    },
    async (req, reply) => {
      const body = parse(loginSchema, req.body);
      return ok(reply, svc.login(body.username, body.password));
    },
  );

  app.post(
    '/api/v1/auth/refresh',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(refreshSchema, req.body);
      return ok(reply, svc.refresh(body.refresh_token));
    },
  );

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const body = parse(logoutSchema, req.body ?? undefined);
    svc.logout(body?.refresh_token);
    return ok(reply, { ok: true });
  });

  // ── 当前用户 ─────────────────────────────────────
  app.get('/api/v1/me', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.getMe(userId));
  });

  app.patch('/api/v1/me', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(patchMeSchema, req.body);
    return ok(reply, svc.updateMe(userId, body as Parameters<typeof svc.updateMe>[1]));
  });

  app.post(
    '/api/v1/me/password',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const userId = requireUserId(req);
      const body = parse(changePwSchema, req.body);
      return ok(reply, svc.changePassword(userId, body.current_password, body.new_password));
    },
  );

  // ── 我的邀请 ─────────────────────────────────────
  app.get('/api/v1/invites', async (req, reply) => ok(reply, svc.listMyInvites(requireUserId(req))));

  app.post('/api/v1/invites', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(myInviteSchema, req.body ?? {});
    return ok(reply, svc.createMyInvite(userId, body.days), 201);
  });

  app.delete('/api/v1/invites/:id', async (req, reply) => {
    const userId = requireUserId(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) throw new AppError('VALIDATION', '无效的 id');
    svc.deleteMyInvite(userId, id);
    return ok(reply, { ok: true });
  });

  // ── 管理端：邀请码 / 用户 ─────────────────────────
  app.get('/api/v1/admin/invites', async (req, reply) => {
    requireAdmin(req);
    return ok(reply, svc.listInvites());
  });

  app.post('/api/v1/admin/invites', async (req, reply) => {
    const adminId = requireAdmin(req);
    const body = parse(inviteSchema, req.body ?? {});
    return ok(reply, svc.createInvite(adminId, body), 201);
  });

  app.delete('/api/v1/admin/invites/:id', async (req, reply) => {
    requireAdmin(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) throw new AppError('VALIDATION', '无效的 id');
    svc.deleteInvite(id);
    return ok(reply, { ok: true });
  });

  app.get('/api/v1/admin/users', async (req, reply) => {
    requireAdmin(req);
    return ok(reply, svc.listUsers());
  });

  app.post('/api/v1/admin/users/:uid/status', async (req, reply) => {
    const adminId = requireAdmin(req);
    const body = parse(statusSchema, req.body);
    return ok(reply, svc.setUserStatus(adminId, (req.params as { uid: string }).uid, body.status));
  });

  app.post('/api/v1/admin/users/:uid/role', async (req, reply) => {
    const adminId = requireAdmin(req);
    const body = parse(roleSchema, req.body);
    return ok(reply, svc.setUserRole(adminId, (req.params as { uid: string }).uid, body.role));
  });

  app.post('/api/v1/admin/users/:uid/reset-password', async (req, reply) => {
    const adminId = requireAdmin(req);
    const body = parse(resetPwSchema, req.body);
    return ok(reply, svc.adminResetPassword(adminId, (req.params as { uid: string }).uid, body.new_password));
  });

}
