import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { makeApp, req, setupAdmin, registerDirect, makeCouple, type TestCtx } from './helpers.js';
import { getDb } from '../src/kernel/db/index.js';
import { dayKey } from '../src/modules/rituals/service.js';
import { nowSec } from '../src/kernel/clock.js';

// P-C1 首页「今天」聚合卡：GET /api/v1/today
let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
});
afterEach(async () => {
  await ctx.close();
});

describe('GET /api/v1/today', () => {
  it('未绑定：单人模式，只给已记录天数与那年今日', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '一个人的日记', visibility: 'private' } });
    const r = await req(ctx.app, 'GET', '/api/v1/today', { token: a.token });
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.bound).toBe(false);
    expect(d.together).toBeNull();
    expect(d.question).toBeNull();
    expect(d.partner_latest).toBeNull();
    expect(d.recorded_days).toBe(1);
  });

  it('已绑定：第 N 天、最近纪念日、今日一问三态、伴侣最新只取情侣级', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    const b = await registerDirect(ctx.app, 'bob');
    const start = dayKey(nowSec() - 9 * 86400);
    await makeCouple(ctx.app, a, b, start);

    const soon = dayKey(nowSec() + 5 * 86400);
    const later = dayKey(nowSec() + 40 * 86400);
    await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: '远的', date: later } });
    await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: '近的', date: soon } });

    // b 发情侣级，然后再发私有、公开；a 看到的最新应是情侣级那条
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: '给你的', visibility: 'couple' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: '私有的', visibility: 'private' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: '公开的', visibility: 'public' } });

    let d = (await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data;
    expect(d.bound).toBe(true);
    expect(d.partner.username).toBe('bob');
    expect(d.together.days).toBe(9);
    expect(d.together.day_number).toBe(10);
    expect(d.next_event.title).toBe('近的');
    expect(d.next_event.days_left).toBe(5);
    expect(d.partner_latest.content).toBe('给你的');
    expect(d.partner_latest.visibility).toBe('couple');
    // 未答
    expect(d.question).toMatchObject({ answered: false, partner_answered: false, revealed: false });
    expect(typeof d.question.text).toBe('string');

    // 我已答、等 ta
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: '想去海边' } });
    d = (await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data;
    expect(d.question).toMatchObject({ answered: true, partner_answered: false, revealed: false });
    // 对方视角：ta 已答，但答案不出现在聚合接口里
    const db = (await req(ctx.app, 'GET', '/api/v1/today', { token: b.token })).body.data;
    expect(db.question).toMatchObject({ answered: false, partner_answered: true, revealed: false });
    expect(JSON.stringify(db.question)).not.toContain('想去海边');

    // 已揭晓
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: b.token, body: { answer: '山里' } });
    d = (await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data;
    expect(d.question.revealed).toBe(true);
  });

  it('伴侣没有情侣级内容时 partner_latest 为 null；未登录 401', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    const b = await registerDirect(ctx.app, 'bob');
    await makeCouple(ctx.app, a, b);
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: '私有的', visibility: 'private' } });
    const d = (await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data;
    expect(d.partner_latest).toBeNull();
    expect((await req(ctx.app, 'GET', '/api/v1/today')).status).toBe(401);
  });
});

describe('那年今日不泄露', () => {
  it('伴侣的私有条目、未解锁胶囊不出现；未绑定也能用', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    const b = await registerDirect(ctx.app, 'bob');
    await makeCouple(ctx.app, a, b);
    const mk = async (token: string, content: string, visibility: string) =>
      (await req(ctx.app, 'POST', '/api/v1/entries', { token, body: { content, visibility } })).body.data.uid as string;
    const mine = await mk(a.token, '我去年的', 'private');
    const pPriv = await mk(b.token, 'ta 的私有', 'private');
    const pCouple = await mk(b.token, 'ta 的情侣级', 'couple');
    // 全部挪到去年同一天
    const lastYear = Math.floor(Date.now() / 1000) - 365 * 86400;
    const conn = getDb();
    for (const uid of [mine, pPriv, pCouple]) conn.prepare('UPDATE entries SET occurred_at = ? WHERE uid = ?').run(lastYear, uid);
    const r = await req(ctx.app, 'GET', '/api/v1/on-this-day', { token: a.token });
    expect(r.status).toBe(200);
    const contents = r.body.data.years.flatMap((y: any) => y.items.map((i: any) => i.content));
    // 闰年边界时去年同日可能不同（2/29），只在月日一致时断言
    const sameDay = dayKey(lastYear).slice(5, 10) === dayKey().slice(5, 10);
    if (sameDay) {
      expect(contents).toContain('我去年的');
      expect(contents).toContain('ta 的情侣级');
    }
    expect(contents).not.toContain('ta 的私有');

    const c = await registerDirect(ctx.app, 'carol');
    expect((await req(ctx.app, 'GET', '/api/v1/on-this-day', { token: c.token })).status).toBe(200);
  });
});
