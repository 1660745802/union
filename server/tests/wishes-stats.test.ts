import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { makeApp, req, setupAdmin, registerDirect, makeCouple, type TestCtx, type TestUser } from './helpers.js';
import { setClock, resetClock } from '../src/kernel/clock.js';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp({ ALLOW_REGISTRATION: 'open', TZ: 'UTC' });
});
afterEach(async () => {
  resetClock();
  await ctx.close();
});

async function pair(): Promise<[TestUser, TestUser]> {
  await setupAdmin(ctx.app, 'root');
  const a = await registerDirect(ctx.app, 'alice', '爱丽丝');
  const b = await registerDirect(ctx.app, 'bob', '鲍勃');
  await makeCouple(ctx.app, a, b, '2024-01-01');
  return [a, b];
}

describe('P-C7 99 件小事模板与批量', () => {
  it('模板 60 条五类；批量去重、最多 10 条、99 件上限', async () => {
    const [a, b] = await pair();
    const t = await req(ctx.app, 'GET', '/api/v1/wishes/templates', { token: a.token });
    expect(t.status).toBe(200);
    expect(t.body.data.items).toHaveLength(60);
    expect(new Set(t.body.data.items.map((i: any) => i.cat))).toEqual(new Set(['eat', 'go', 'do', 'learn', 'mark']));

    await req(ctx.app, 'POST', '/api/v1/wishes', { token: a.token, body: { title: '一起看一次日出' } });
    const batch = await req(ctx.app, 'POST', '/api/v1/wishes/batch', {
      token: b.token,
      body: { titles: ['一起看一次日出', '一起看一次海', '一起看一次海', '  '] },
    });
    expect(batch.status).toBe(201);
    expect(batch.body.data.items.map((w: any) => w.title)).toEqual(['一起看一次海']);
    expect(batch.body.data.skipped).toHaveLength(3);

    const tooMany = await req(ctx.app, 'POST', '/api/v1/wishes/batch', {
      token: a.token,
      body: { titles: Array.from({ length: 11 }, (_, i) => `x${i}`) },
    });
    expect(tooMany.status).toBe(400);

    // 填到 99 件
    let n = 2;
    while (n < 99) {
      const titles = Array.from({ length: Math.min(10, 99 - n) }, (_, i) => `件${n + i}`);
      const r = await req(ctx.app, 'POST', '/api/v1/wishes/batch', { token: a.token, body: { titles } });
      n += r.body.data.items.length;
    }
    const over = await req(ctx.app, 'POST', '/api/v1/wishes', { token: a.token, body: { title: '第 100 件' } });
    expect(over.status).toBe(409);
    const overBatch = await req(ctx.app, 'POST', '/api/v1/wishes/batch', { token: a.token, body: { titles: ['再来一件'] } });
    expect(overBatch.body.data.items).toHaveLength(0);
    expect(overBatch.body.data.skipped).toEqual(['再来一件']);
  });

  it('未绑定情侣不能用批量', async () => {
    await setupAdmin(ctx.app, 'root');
    const solo = await registerDirect(ctx.app, 'solo');
    const r = await req(ctx.app, 'POST', '/api/v1/wishes/batch', { token: solo.token, body: { titles: ['a'] } });
    expect(r.status).toBe(409);
  });
});

describe('P-C8 今日一问 streak', () => {
  it('只统计两人都答的天数；断一天后 current_run 重新计，累计不清零', async () => {
    const [a, b] = await pair();
    const day = (d: string) => { const t = Date.parse(`${d}T12:00:00Z`); setClock(() => t); };
    const dbg = async (label: string) => { const q = await req(ctx.app, 'GET', '/api/v1/questions/today', { token: a.token }); console.log(label, q.status, JSON.stringify(q.body).slice(0, 200)); };
    (globalThis as any).__dbg = dbg;
    const both = async () => {
      const ra = await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: 'a' } });
      const rb = await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: b.token, body: { answer: 'b' } });
      console.log('ANS', ra.status, JSON.stringify(ra.body).slice(0,150), rb.status, JSON.stringify(rb.body).slice(0,150));
    };
    day('2026-03-01'); await (globalThis as any).__dbg('D1'); await both(); await (globalThis as any).__dbg('D1b');
    day('2026-03-02'); await both();
    day('2026-03-03'); await both();
    day('2026-03-04'); // 只有 a 答
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: 'a' } });
    day('2026-03-05'); await both();

    let s = (await req(ctx.app, 'GET', '/api/v1/questions/stats', { token: a.token })).body.data;
    expect(s).toMatchObject({ total_days: 4, current_run: 1, best_run: 3, last_together_day: '2026-03-05', answered_today: 'both' });

    // 第二天还没答：今天不算断，current_run 仍是 1
    day('2026-03-06');
    s = (await req(ctx.app, 'GET', '/api/v1/questions/stats', { token: b.token })).body.data;
    expect(s).toMatchObject({ total_days: 4, current_run: 1, answered_today: 'none' });
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: b.token, body: { answer: 'b' } });
    s = (await req(ctx.app, 'GET', '/api/v1/questions/stats', { token: b.token })).body.data;
    expect(s.answered_today).toBe('mine');
  });
});
