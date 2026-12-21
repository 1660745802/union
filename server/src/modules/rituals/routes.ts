import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireUserId } from '../../kernel/http.js';
import { dayKey } from '../../kernel/calendar.js';
import * as svc from './service.js';
import * as milestones from './milestones.js';

const dateRe = /^\d{4}-\d{2}-\d{2}$/;

const eventSchema = z.object({
  title: z.string().min(1).max(80),
  date: z.string().regex(dateRe, 'date 需要是 YYYY-MM-DD'),
  kind: z.enum(['anniversary', 'custom']).optional(),
  repeat: z.boolean().optional(),
  remind_days: z.number().int().min(0).max(30).optional(),
  note: z.string().max(500).optional(),
  calendar: z.enum(['solar', 'lunar']).optional(),
  remind_7: z.boolean().optional(),
  remind_1: z.boolean().optional(),
});

const wishSchema = z.object({ title: z.string().min(1).max(80), note: z.string().max(300).optional() });
const wishPatchSchema = z.object({ title: z.string().min(1).max(80).optional(), note: z.string().max(300).optional(), done: z.boolean().optional() });
const completeSchema = z.object({ content: z.string().max(2000).optional() }); // 愿望完成暂不支持挂附件
const answerSchema = z.object({ answer: z.string().min(1).max(500) });

export async function ritualRoutes(app: FastifyInstance): Promise<void> {
  // 纪念日
  app.get('/api/v1/events', async (req, reply) => {
    const userId = requireUserId(req);
    const q = req.query as { upcoming?: string };
    const items = q.upcoming ? svc.upcomingEvents(userId, Number(q.upcoming) || 30) : svc.listEvents(userId);
    return ok(reply, { items });
  });

  app.post('/api/v1/events', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(eventSchema, req.body);
    return ok(reply, { event: svc.createEvent(userId, body) }, 201);
  });

  app.patch('/api/v1/events/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(eventSchema.partial(), req.body);
    return ok(reply, { event: svc.patchEvent(userId, (req.params as { uid: string }).uid, body) });
  });

  // 纪念日当天聚合：往年这一天两个人记下的内容（P-C5）
  app.get('/api/v1/events/:uid/memories', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.eventMemories(userId, (req.params as { uid: string }).uid));
  });

  app.delete('/api/v1/events/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    svc.deleteEvent(userId, (req.params as { uid: string }).uid);
    return ok(reply, { deleted: true });
  });

  // P-C1 首页聚合卡
  // 桌面小组件（P-C3）：伴侣最新情侣级照片 + 天数 + 下一个纪念日
  app.get('/api/v1/widget', async (req, reply) => {
    const userId = requireUserId(req);
    reply.header('Cache-Control', 'no-store');
    return ok(reply, svc.widgetSummary(userId));
  });

  // 月历：两人当月条目数、安排、纪念日角标（P-C2）
  app.get('/api/v1/calendar', async (req, reply) => {
    const userId = requireUserId(req);
    const month = String((req.query as { month?: string }).month ?? dayKey().slice(0, 7));
    return ok(reply, svc.calendarMonth(userId, month));
  });

  app.get('/api/v1/today', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.todaySummary(userId));
  });

  app.get('/api/v1/together', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.togetherDays(userId) ?? { days: 0, day_number: 0, start_date: null });
  });

  // 99 件小事
  app.get('/api/v1/wishes', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.listWishes(userId));
  });

  app.post('/api/v1/wishes', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(wishSchema, req.body);
    return ok(reply, { wish: svc.createWish(userId, body) }, 201);
  });

  app.get('/api/v1/wishes/templates', async (req, reply) => {
    requireUserId(req);
    return ok(reply, svc.wishTemplates());
  });

  app.post('/api/v1/wishes/batch', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(z.object({ titles: z.array(z.string().max(80)).min(1).max(svc.WISH_BATCH_LIMIT) }), req.body);
    return ok(reply, svc.createWishesBatch(userId, body.titles), 201);
  });

  app.patch('/api/v1/wishes/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(wishPatchSchema, req.body);
    return ok(reply, { wish: svc.patchWish(userId, (req.params as { uid: string }).uid, body) });
  });

  app.delete('/api/v1/wishes/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    svc.deleteWish(userId, (req.params as { uid: string }).uid);
    return ok(reply, { deleted: true });
  });

  app.post('/api/v1/wishes/:uid/complete', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(completeSchema, req.body ?? {});
    return ok(reply, svc.completeWish(userId, (req.params as { uid: string }).uid, body), 201);
  });

  // 今日一问
  app.get('/api/v1/questions/today', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, { question: svc.todayQuestion(userId), replay: svc.questionOnThisDay(userId) });
  });

  app.post('/api/v1/questions/today/answer', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(answerSchema, req.body);
    return ok(reply, svc.answerQuestion(userId, body.answer), 201);
  });

  app.get('/api/v1/questions/stats', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.questionStats(userId));
  });

  app.get('/api/v1/questions/history', async (req, reply) => {
    const userId = requireUserId(req);
    const limit = Number((req.query as { limit?: string }).limit) || 20;
    return ok(reply, { items: svc.questionHistory(userId, Math.min(100, Math.max(1, limit))) });
  });

  // 记忆
  app.get('/api/v1/on-this-day', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.onThisDay(userId));
  });

  app.get('/api/v1/entries/random', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, { entry: svc.randomMemory(userId) });
  });

  app.get('/api/v1/recap/year/:year', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, { recap: svc.yearlyRecap(userId, (req.params as { year: string }).year) });
  });

  app.get('/api/v1/recap/:month', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, { recap: svc.monthlyRecap(userId, (req.params as { month: string }).month) });
  });

  // 关系里程碑自动回顾（A2）
  app.get('/api/v1/milestones', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, milestones.listMilestones(userId));
  });

  app.get('/api/v1/milestone-recap', async (req, reply) => {
    const userId = requireUserId(req);
    const q = parse(z.object({ key: z.string().min(1).max(200) }), req.query);
    return ok(reply, { recap: milestones.milestoneRecap(userId, q.key) });
  });
}
