import { afterEach, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx } from './helpers.js';
import { dayKey } from '../src/modules/rituals/service.js';

let ctx: TestCtx | null = null;
afterEach(async () => {
  await ctx?.close();
  ctx = null;
});

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

describe('关系里程碑自动回顾', () => {
  it('列出第 100/365 天与周年里程碑，回顾只统计可见内容', async () => {
    ctx = await makeApp();
    const app = ctx.app;
    const admin = await setupAdmin(app);
    const a = await inviteAndRegister(app, admin.token, 'alice');
    const b = await inviteAndRegister(app, admin.token, 'bob');
    const today = dayKey();
    const start = addDays(today, -120);
    await makeCouple(app, a, b, start);

    // 双方各写一条（落在第 100 天回顾窗口内），另有 b 的私密条目（a 的回顾不应计入）
    const midTs = Math.floor(new Date(`${addDays(start, 50)}T12:00:00+08:00`).getTime() / 1000);
    const shared = await req(app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '一起看了海', occurred_at: midTs } });
    expect(shared.status).toBe(201);
    const priv = await req(app, 'POST', '/api/v1/entries', { token: b.token, body: { content: 'b 的私密日记', visibility: 'private', occurred_at: midTs } });
    expect(priv.status).toBe(201);

    const list = await req(app, 'GET', '/api/v1/milestones', { token: a.token });
    expect(list.status).toBe(200);
    const items = list.body.data.items as Array<{ key: string; type: string; date: string; reached: boolean; days_until: number; day?: number }>;
    const d100 = items.find((i) => i.key === 'days-100');
    expect(d100).toBeTruthy();
    expect(d100!.date).toBe(addDays(start, 99));
    expect(d100!.reached).toBe(true);
    const d365 = items.find((i) => i.key === 'days-365');
    expect(d365!.reached).toBe(false);
    expect(d365!.days_until).toBe(364 - 120);

    const recap = await req(app, 'GET', '/api/v1/milestone-recap?key=days-100', { token: a.token });
    expect(recap.status).toBe(200);
    const r = recap.body.data.recap;
    expect(r.days_together).toBe(100);
    expect(r.to).toBe(addDays(start, 99));
    expect(r.from).toBe(start);
    expect(r.entry_count).toBe(1); // 只有 a 的 couple 可见条目
    expect(r.quote_a?.text).toBe('一起看了海');

    // 还没到的里程碑不能提前看回顾
    const future = await req(app, 'GET', '/api/v1/milestone-recap?key=days-365', { token: a.token });
    expect(future.status).toBe(409);
    const unknown = await req(app, 'GET', '/api/v1/milestone-recap?key=days-123', { token: a.token });
    expect(unknown.status).toBe(404);
  });

  it('周年与重复纪念日的自动回顾', async () => {
    ctx = await makeApp();
    const app = ctx.app;
    const admin = await setupAdmin(app);
    const a = await inviteAndRegister(app, admin.token, 'alice');
    const b = await inviteAndRegister(app, admin.token, 'bob');
    await makeCouple(app, a, b, '2020-01-01');

    const ev = await req(app, 'POST', '/api/v1/events', {
      token: a.token,
      body: { title: '第一次见面', date: '2020-03-08', kind: 'anniversary', repeat: true },
    });
    expect(ev.status).toBe(201);
    const evUid = ev.body.data.event.uid as string;

    const list = await req(app, 'GET', '/api/v1/milestones', { token: b.token });
    const items = list.body.data.items as Array<{ key: string; type: string; reached: boolean; title: string }>;
    expect(items.some((i) => i.key === 'couple-anniv-2021' && i.reached)).toBe(true);
    expect(items.some((i) => i.key === `event-anniv-${evUid}-2025-03-08` && i.reached)).toBe(true);

    const coupleRecap = await req(app, 'GET', '/api/v1/milestone-recap?key=couple-anniv-2021', { token: a.token });
    expect(coupleRecap.status).toBe(200);
    expect(coupleRecap.body.data.recap.days_together).toBe(367); // 2020-01-01 → 2021-01-01
    expect(coupleRecap.body.data.recap.title).toBe('在一起 1 周年');

    const evRecap = await req(app, 'GET', `/api/v1/milestone-recap?key=event-anniv-${evUid}-2025-03-08`, { token: b.token });
    expect(evRecap.status).toBe(200);
    expect(evRecap.body.data.recap.title).toBe('第一次见面 · 5 周年');
    expect(evRecap.body.data.recap.from).toBe('2024-03-08');
    expect(evRecap.body.data.recap.to).toBe('2025-03-08');

    // 不存在的纪念日 uid
    const missing = await req(app, 'GET', '/api/v1/milestone-recap?key=event-anniv-nope-2021-03-08', { token: b.token });
    expect(missing.status).toBe(404);
  });
});
