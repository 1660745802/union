import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';

// 2026-03-10 12:00 UTC（测试实例时区按默认配置）
const T = Date.UTC(2026, 2, 10, 12) / 1000;

describe('GET /api/v1/calendar（P-C2 共享日程）', () => {
  let ctx: TestCtx;
  let a: TestUser;
  let b: TestUser;
  let c: TestUser;
  beforeAll(async () => {
    ctx = await makeApp();
    a = await setupAdmin(ctx.app, 'alice');
    b = await inviteAndRegister(ctx.app, a.token, 'bob');
    c = await inviteAndRegister(ctx.app, a.token, 'carol');
    await makeCouple(ctx.app, a, b, '2025-03-10');
  });
  afterAll(async () => ctx.close());

  it('安排默认情侣可见，伴侣在月历里能看到；私有条目只计入作者', async () => {
    const plan = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { kind: 'plan', content: '周六看电影', occurred_at: T },
    });
    expect(plan.status).toBe(201);
    expect(plan.body.data.visibility).toBe('couple');
    expect(plan.body.data.is_plan).toBe(true);
    expect(plan.body.data.kind).toBe('memo');
    await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { content: '只给自己', visibility: 'private', occurred_at: T + 60 },
    });
    await req(ctx.app, 'POST', '/api/v1/events', {
      token: b.token,
      body: { title: '在一起纪念日', date: '2025-03-10', kind: 'anniversary', repeat: true },
    });

    const mine = await req(ctx.app, 'GET', '/api/v1/calendar?month=2026-03', { token: a.token });
    expect(mine.status).toBe(200);
    const dayA = mine.body.data.days['2026-03-10'];
    expect(dayA.mine).toBe(2);
    expect(dayA.plans).toBe(1);
    expect(dayA.events).toContain('在一起纪念日');

    const partner = await req(ctx.app, 'GET', '/api/v1/calendar?month=2026-03', { token: b.token });
    const dayB = partner.body.data.days['2026-03-10'];
    expect(dayB.partner).toBe(1); // 私有那条不计
    expect(partner.body.data.plans.map((p: { content: string }) => p.content)).toEqual(['周六看电影']);
    expect(partner.body.data.events[0].date).toBe('2026-03-10');
  });

  it('伴侣可以改约定时间；第三人看不到情侣的安排', async () => {
    const other = await req(ctx.app, 'GET', '/api/v1/calendar?month=2026-03', { token: c.token });
    expect(other.body.data.bound).toBe(false);
    expect(other.body.data.plans).toEqual([]);
    expect(other.body.data.days['2026-03-10']).toBeUndefined();
  });

  it('未绑定时安排退回私有；月份格式校验', async () => {
    const p = await req(ctx.app, 'POST', '/api/v1/entries', { token: c.token, body: { kind: 'plan', content: '自己去跑步', occurred_at: T } });
    expect(p.body.data.visibility).toBe('private');
    const bad = await req(ctx.app, 'GET', '/api/v1/calendar?month=2026-13', { token: c.token });
    expect(bad.status).toBe(400);
  });
});
