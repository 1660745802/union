import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireAdmin, requireUserId } from '../../kernel/http.js';
import { getDb } from '../../kernel/db/index.js';
import { AppError } from '../../kernel/errors.js';
import { dayKey } from '../../kernel/calendar.js';
import { aiEnabled, usedToday } from './client.js';
import { adminSettingsView, saveAiSettings, testConnection } from './settings.js';
import { generateQuestionsNow, listAiQuestions, setQuestionDisabled, unusedQuestionCount } from './questions.js';
import { listWeekly } from './report.js';
import { listFlags, resolveFlag } from './moderation.js';
import { COPY_KINDS, generateCopy, listCopy, setCopyDisabled, todayPrompts, type CopyKind } from './copy.js';

const disableSchema = z.object({ disabled: z.boolean() });
const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  base_url: z.string().max(300).optional(),
  model: z.string().max(120).optional(),
  daily_limit: z.number().int().min(0).max(100_000).optional(),
  api_key: z.string().max(500).optional(),
  helper_posts: z.boolean().optional(),
  helper_comments: z.boolean().optional(),
});
const flagStatusSchema = z.object({ status: z.enum(['dismissed', 'handled', 'open']) });
const flagQuerySchema = z.object({ status: z.enum(['open', 'dismissed', 'handled', 'all']).default('open') });
const copyKindSchema = z.object({ kind: z.enum(COPY_KINDS) });
const copyGenSchema = z.object({ kind: z.enum(['notify_page', 'notify_plan', 'notify_remind', 'prompt']) });

/**
 * 管理端接口（/api/v1/admin/ai/*）：全部需要管理员。模块未配置时读接口返回 enabled:false / 空列表，不报错。
 * 唯一的用户端读接口是 GET /api/v1/prompts/today：只读库里预生成的起笔提示，没有就返回空列表（前端用内置的）。
 */
export async function aiRoutes(app: FastifyInstance): Promise<void> {
  // 5xx 计数（周报里的「报错数」）。本插件不做封装隔离，钩子对其后注册的所有路由生效。
  app.addHook('onResponse', async (_req, reply) => {
    if (reply.statusCode < 500 || !aiEnabled()) return;
    try {
      getDb()
        .prepare(`INSERT INTO ops_counters (day, key, n) VALUES (?, 'http_5xx', 1) ON CONFLICT(day, key) DO UPDATE SET n = n + 1`)
        .run(dayKey());
    } catch {
      /* 计数失败不影响响应 */
    }
  });

  // ── 管理端：配置 ──

  app.get('/api/v1/admin/ai/settings', async (req, reply) => {
    requireAdmin(req);
    return ok(reply, { ...adminSettingsView(), used_today: usedToday(), unused_questions: unusedQuestionCount() });
  });

  app.put('/api/v1/admin/ai/settings', async (req, reply) => {
    requireAdmin(req);
    const body = parse(settingsSchema, req.body ?? {});
    return ok(reply, saveAiSettings(body));
  });

  app.post('/api/v1/admin/ai/test', async (req, reply) => {
    requireAdmin(req);
    return ok(reply, await testConnection());
  });

  // ── 管理端：概览 ──

  app.get('/api/v1/admin/ai/status', async (req, reply) => {
    requireAdmin(req);
    if (!aiEnabled()) return ok(reply, { enabled: false });
    const failed = getDb()
      .prepare(`SELECT COUNT(*) AS n FROM ai_runs WHERE day = ? AND status = 'fail'`)
      .get(dayKey()) as { n: number };
    const v = adminSettingsView();
    return ok(reply, {
      enabled: true,
      used_today: usedToday(),
      failed_today: failed.n,
      daily_limit: v.daily_limit,
      helper_posts: v.helper_posts,
      helper_comments: v.helper_comments,
      unused_questions: unusedQuestionCount(),
    });
  });

  // ── 管理端：题库 ──

  app.get('/api/v1/admin/ai/questions', async (req, reply) => {
    requireAdmin(req);
    return ok(reply, { enabled: aiEnabled(), ...listAiQuestions() });
  });

  app.post('/api/v1/admin/ai/questions/generate', async (req, reply) => {
    requireAdmin(req);
    const r = await generateQuestionsNow();
    if (r.status === 'disabled') throw new AppError('NOT_FOUND', '接口不存在');
    return ok(reply, { status: r.status, added: r.added, unused: r.unused });
  });

  app.post('/api/v1/admin/ai/questions/:uid/status', async (req, reply) => {
    requireAdmin(req);
    const body = parse(disableSchema, req.body);
    return ok(reply, { question: setQuestionDisabled((req.params as { uid: string }).uid, body.disabled) });
  });

  // ── 管理端：周报 / 审核标记 ──

  app.get('/api/v1/admin/ai/weekly', async (req, reply) => {
    requireAdmin(req);
    const items = listWeekly(8);
    return ok(reply, { enabled: aiEnabled(), latest: items[0] ?? null, items });
  });

  app.get('/api/v1/admin/ai/flags', async (req, reply) => {
    requireAdmin(req);
    const q = parse(flagQuerySchema, req.query ?? {});
    return ok(reply, { enabled: aiEnabled(), items: listFlags(q.status) });
  });

  app.post('/api/v1/admin/ai/flags/:id/status', async (req, reply) => {
    const adminId = requireAdmin(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) throw new AppError('VALIDATION', '无效的 id');
    const body = parse(flagStatusSchema, req.body);
    return ok(reply, { flag: resolveFlag(id, adminId, body.status) });
  });

  // ── 管理端：文案库 ──

  app.get('/api/v1/admin/ai/content', async (req, reply) => {
    requireAdmin(req);
    const q = parse(copyKindSchema, req.query ?? {});
    return ok(reply, { enabled: aiEnabled(), kind: q.kind, ...listCopy(q.kind) });
  });

  app.post('/api/v1/admin/ai/content/generate', async (req, reply) => {
    requireAdmin(req);
    const body = parse(copyGenSchema, req.body);
    const r = await generateCopy(body.kind as CopyKind, { force: true });
    if (r.status === 'disabled') throw new AppError('NOT_FOUND', '接口不存在');
    return ok(reply, { status: r.status, added: r.added, ...listCopy(body.kind as CopyKind) });
  });

  app.post('/api/v1/admin/ai/content/:id/status', async (req, reply) => {
    requireAdmin(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) throw new AppError('VALIDATION', '无效的 id');
    const body = parse(disableSchema, req.body);
    const item = setCopyDisabled(id, body.disabled);
    if (!item) throw new AppError('NOT_FOUND', '内容不存在');
    return ok(reply, { item });
  });

  // ── 用户端：今日起笔提示（只读库） ──

  app.get('/api/v1/prompts/today', async (req, reply) => {
    requireUserId(req);
    return ok(reply, { items: todayPrompts() });
  });
}
// 让 addHook 作用于父级作用域（等同 fastify-plugin，不额外引依赖）
(aiRoutes as unknown as Record<symbol, unknown>)[Symbol.for('skip-override')] = true;
