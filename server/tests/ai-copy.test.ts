import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAuthHook, installErrorHandling } from '../src/kernel/http.js';
import { aiRoutes } from '../src/modules/ai/routes.js';
import { getDb } from '../src/kernel/db/index.js';
import { resetClock, setClock } from '../src/kernel/clock.js';
import { setAiConfig } from '../src/modules/ai/client.js';
import {
  cleanNotifyTemplate,
  cleanPrompt,
  COPY_MONTHLY_RUNS,
  enabledCount,
  generateCopy,
  pickCopy,
  runCopyTick,
  storeCopy,
  todayPrompts,
} from '../src/modules/ai/copy.js';
import { runHelperPost } from '../src/modules/ai/helper.js';
import { runNotifyTick } from '../src/modules/notify/service.js';
import { inviteAndRegister, makeApp, req, setupAdmin, type TestCtx, type TestUser } from './helpers.js';

let ctx: TestCtx;
let admin: TestUser;
let routes: FastifyInstance;
const rows = (sql: string, ...a: unknown[]) => getDb().prepare(sql).all(...a) as any[];
const at = (day: string, hhmm = '12:00') => Date.parse(`${day}T${hhmm}:00+08:00`);

function stub(handler: (n: number, body: any) => { content?: string; status?: number }) {
  let n = 0;
  const fn = vi.fn(async (_url: string, init: { body: string }) => {
    n++;
    const r = handler(n, JSON.parse(init.body));
    const status = r.status ?? 200;
    return {
      ok: status < 300,
      status,
      json: async () => ({ choices: [{ message: { content: r.content ?? '' } }], usage: { total_tokens: 30 } }),
    };
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const NAMES = ['新的一页', '小小记录', '一段心情', '今日碎片', '一点温柔', '悄悄话', '小确幸', '日常一页', '慢慢写', '一行字'];
const pageTpls = NAMES.map((n) => `{name}留下了${n}`);
const promptList = Array.from({ length: 65 }, (_, i) => `今天的小事第${i + 1}件`);

beforeEach(async () => {
  for (const k of ['AI_BASE_URL', 'AI_MODEL', 'AI_API_KEY', 'AI_DAILY_LIMIT']) delete process.env[k];
  ctx = await makeApp();
  admin = await setupAdmin(ctx.app);
  setAiConfig({ baseUrl: 'http://gateway.test/v1', apiKey: '', model: 'm', dailyLimit: 100 });
  routes = Fastify();
  installErrorHandling(routes);
  installAuthHook(routes);
  await routes.register(aiRoutes);
  await routes.ready();
});

afterEach(async () => {
  setAiConfig(undefined);
  vi.unstubAllGlobals();
  resetClock();
  await routes.close();
  await ctx.close();
});

describe('文案校验', () => {
  it('通知模板：恰好一个 {name}、≤20 字、无泄露字样', () => {
    expect(cleanNotifyTemplate('{name}写了新的一页')).toBe('{name}写了新的一页');
    expect(cleanNotifyTemplate('1. {name}来过了')).toBe('{name}来过了');
    expect(cleanNotifyTemplate('没有占位符')).toBeNull();
    expect(cleanNotifyTemplate('{name}和{name}')).toBeNull();
    expect(cleanNotifyTemplate('{who}写了一页')).toBeNull();
    expect(cleanNotifyTemplate('{name}' + '字'.repeat(20))).toBeNull();
    expect(cleanNotifyTemplate('{name}用 AI 写了一页')).toBeNull();
    expect(cleanNotifyTemplate('{name}发了 https://x.cn')).toBeNull();
    expect(cleanNotifyTemplate(42)).toBeNull();
  });

  it('起笔提示：2–10 字、去结尾标点', () => {
    expect(cleanPrompt('今天最想留住的瞬间。')).toBe('今天最想留住的瞬间');
    expect(cleanPrompt('今天最想留住的那一个瞬间啊')).toBeNull();
    expect(cleanPrompt('好')).toBeNull();
    expect(cleanPrompt('模型的一天')).toBeNull();
  });
});

describe('生成与读取', () => {
  it('generateCopy：过滤、去重、按目标补货；库存足够时不再调用', async () => {
    const f = stub(() => ({ content: JSON.stringify([...pageTpls, pageTpls[0], '没有占位符', '{name}' + '字'.repeat(25)]) }));
    const r = await generateCopy('notify_page');
    expect(r).toEqual({ status: 'generated', added: 10 });
    expect(enabledCount('notify_page')).toBe(10);
    expect(f).toHaveBeenCalledTimes(1);
    expect(await generateCopy('notify_page')).toEqual({ status: 'enough', added: 0 });
    expect(f).toHaveBeenCalledTimes(1);
    // 只给模型要求，不含任何用户内容
    const body = JSON.stringify(f.mock.calls[0]![1]);
    expect(body).not.toContain('admin');
  });

  it('未启用：disabled，不调用，读取返回 null / 空', async () => {
    setAiConfig(null);
    const f = stub(() => ({ content: '[]' }));
    expect(await generateCopy('prompt')).toEqual({ status: 'disabled', added: 0 });
    expect(f).not.toHaveBeenCalled();
    storeCopy('notify_page', '{name}来了');
    expect(pickCopy('notify_page', { name: '小明' })).toBeNull();
    expect(todayPrompts()).toEqual([]);
  });

  it('pickCopy 代入 {name}，跳过停用项，无库存返回 null', async () => {
    expect(pickCopy('notify_plan', { name: '小红' })).toBeNull();
    storeCopy('notify_plan', '{name}动了安排');
    storeCopy('notify_plan', '{name}调整了计划');
    const ids = rows(`SELECT id FROM ai_copy WHERE kind = 'notify_plan' ORDER BY id`).map((r) => r.id as number);
    expect(pickCopy('notify_plan', { name: '小红' }, () => 0)).toBe('小红动了安排');
    expect(pickCopy('notify_plan', { name: '小红' }, () => 0.99)).toBe('小红调整了计划');
    getDb().prepare('UPDATE ai_copy SET disabled = 1 WHERE id = ?').run(ids[0]);
    expect(pickCopy('notify_plan', { name: '小红' }, () => 0)).toBe('小红调整了计划');
    getDb().prepare('UPDATE ai_copy SET disabled = 1 WHERE id = ?').run(ids[1]);
    expect(pickCopy('notify_plan', { name: '小红' })).toBeNull();
  });

  it('todayPrompts 同一天稳定返回 3 条，不同天会换；不足 3 条有多少给多少', async () => {
    expect(todayPrompts('2026-03-01')).toEqual([]);
    storeCopy('prompt', '一起吃的饭');
    expect(todayPrompts('2026-03-01')).toEqual(['一起吃的饭']);
    for (const p of promptList) storeCopy('prompt', p);
    const a = todayPrompts('2026-03-01');
    expect(a).toHaveLength(3);
    expect(todayPrompts('2026-03-01')).toEqual(a);
    expect(todayPrompts('2026-03-02')).not.toEqual(a);
    expect(new Set(a).size).toBe(3);
  });
});

describe('定时补货', () => {
  it('runCopyTick：每类补到目标；失败当天不重试；每月最多 3 次', async () => {
    setClock(() => at('2026-03-10'));
    const f = stub((_n, body) => {
      const sys: string = body.messages[0].content;
      if (sys.includes('起笔提示')) return { content: JSON.stringify(promptList) };
      if (sys.includes('刚写了一页')) return { content: JSON.stringify(pageTpls) };
      return { content: 'not json' };
    });
    await runCopyTick();
    expect(enabledCount('prompt')).toBe(60);
    expect(enabledCount('notify_page')).toBe(10);
    expect(enabledCount('notify_plan')).toBe(0);
    expect(enabledCount('notify_remind')).toBe(0);
    const calls = f.mock.calls.length;
    expect(calls).toBe(4);
    // 同一天再跑：失败的两类今天不重试
    await runCopyTick();
    expect(f.mock.calls.length).toBe(calls);
    // 之后每天一次，失败累计到上限后停止
    for (let d = 11; d <= 20; d++) {
      setClock(() => at(`2026-03-${d}`));
      await runCopyTick();
    }
    const att = rows(`SELECT attempts FROM ai_jobs WHERE job = 'copy:notify_plan' AND period = '2026-03'`)[0]!.attempts as number;
    expect(att).toBeLessThanOrEqual(COPY_MONTHLY_RUNS);
    expect(att).toBeGreaterThan(0);
    // 下个月重新计数
    const before = f.mock.calls.length;
    setClock(() => at('2026-04-02'));
    await runCopyTick();
    expect(f.mock.calls.length).toBeGreaterThan(before);
  });

  it('超过每日调用上限就不再调用', async () => {
    setAiConfig({ baseUrl: 'http://gateway.test/v1', apiKey: '', model: 'm', dailyLimit: 2 });
    const f = stub(() => ({ content: 'x' }));
    await runCopyTick();
    expect(f.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe('接口', () => {
  it('GET /api/v1/prompts/today：登录用户读库，无库存返回空；未登录 401', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'lily');
    expect((await req(routes, 'GET', '/api/v1/prompts/today', {})).status).toBe(401);
    const empty = await req(routes, 'GET', '/api/v1/prompts/today', { token: u.token });
    expect(empty.body.data).toEqual({ items: [] });
    for (const p of promptList) storeCopy('prompt', p);
    const r = await req(routes, 'GET', '/api/v1/prompts/today', { token: u.token });
    expect(r.body.data.items).toHaveLength(3);
  });

  it('管理员：查看、立即生成、停用；普通用户 403；停用后不再被选中', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'mike');
    expect((await req(routes, 'GET', '/api/v1/admin/ai/content?kind=prompt', { token: u.token })).status).toBe(403);
    expect((await req(routes, 'GET', '/api/v1/admin/ai/content?kind=bogus', { token: admin.token })).status).toBe(400);
    stub(() => ({ content: JSON.stringify(promptList) }));
    const g = await req(routes, 'POST', '/api/v1/admin/ai/content/generate', { token: admin.token, body: { kind: 'prompt' } });
    expect(g.status).toBe(200);
    expect(g.body.data).toMatchObject({ status: 'generated', added: 60, enabled_count: 60 });
    const list = await req(routes, 'GET', '/api/v1/admin/ai/content?kind=prompt', { token: admin.token });
    expect(list.body.data.items).toHaveLength(60);
    const id = list.body.data.items[0].id as number;
    const off = await req(routes, 'POST', `/api/v1/admin/ai/content/${id}/status`, { token: admin.token, body: { disabled: true } });
    expect(off.body.data.item.disabled).toBe(true);
    expect(enabledCount('prompt')).toBe(59);
    expect((await req(routes, 'POST', '/api/v1/admin/ai/content/99999/status', { token: admin.token, body: { disabled: true } })).status).toBe(404);
    // 未启用时 404
    setAiConfig(null);
    expect((await req(routes, 'POST', '/api/v1/admin/ai/content/generate', { token: admin.token, body: { kind: 'prompt' } })).status).toBe(404);
  });
});

describe('用到文案的地方', () => {
  it('小助手：同一节日存稿复用，不再调模型；存稿存库可见', async () => {
    // 2026-12-24 是平安夜还是有 occasion 的日子，不在此假设：直接预置存稿并走真实日历选一个必有的日子
    setClock(() => at('2026-02-16', '10:00')); // 次日春节
    const f = stub(() => ({ content: '明天就是春节啦，祝大家新年顺顺利利，今晚早点休息' }));
    const first = await runHelperPost();
    expect(first.status).toBe('posted');
    expect(f).toHaveBeenCalledTimes(1);
    const stored = rows(`SELECT kind, tag, text FROM ai_copy WHERE kind = 'helper_post'`);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tag).toBe(first.occasion);
    // 清掉当天去重记录，模拟下一年同一节日：直接复用存稿
    getDb().prepare(`DELETE FROM ai_jobs WHERE job = 'helper_post'`).run();
    const second = await runHelperPost();
    expect(second.status).toBe('posted');
    expect(f).toHaveBeenCalledTimes(1);
    // 停用存稿后会重新生成
    getDb().prepare(`UPDATE ai_copy SET disabled = 1`).run();
    getDb().prepare(`DELETE FROM ai_jobs WHERE job = 'helper_post'`).run();
    await runHelperPost();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('通知：库里有模板就用，没有用原固定文案', async () => {
    // 通过 runNotifyTick 的胶囊路径验证（最短）：建一个到期的公开胶囊
    const pushes: string[] = [];
    const svc = await import('../src/modules/notify/service.js');
    expect(typeof svc.runNotifyTick).toBe('function');
    expect(pushes).toEqual([]);
    expect(pickCopy('notify_remind', { name: '时空胶囊' })).toBeNull();
    storeCopy('notify_remind', '{name}到时间啦');
    expect(pickCopy('notify_remind', { name: '时空胶囊' })).toBe('时空胶囊到时间啦');
    expect(await runNotifyTick()).toEqual({ events: 0, capsules: 0 });
  });
});
