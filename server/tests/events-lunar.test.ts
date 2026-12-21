import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';
import { resetClock, setClock } from '../src/kernel/clock.js';
import { dueReminders } from '../src/modules/rituals/service.js';

/** 把「现在」设到站点时区（Asia/Shanghai）某天中午。 */
function at(date: string) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  setClock(() => Date.UTC(y, m - 1, d, 4));
}

describe('纪念日增强（P-C5）', () => {
  let ctx: TestCtx;
  let a: TestUser;
  let b: TestUser;
  beforeAll(async () => {
    ctx = await makeApp();
    a = await setupAdmin(ctx.app, 'alice');
    b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b, '2020-01-01');
  });
  afterEach(() => resetClock());
  afterAll(async () => ctx.close());

  it('农历每年重复：跨年日期正确（2024-02-10 是正月初一 → 2025-01-29、2026-02-17）', async () => {
    at('2024-12-01');
    const r = await req(ctx.app, 'POST', '/api/v1/events', {
      token: a.token,
      body: { title: '春节相识', date: '2024-02-10', calendar: 'lunar', repeat: true },
    });
    expect(r.status).toBe(201);
    expect(r.body.data.event).toMatchObject({ calendar: 'lunar', lunar_label: '农历正月初一', next_date: '2025-01-29' });
    at('2025-03-01');
    const list = await req(ctx.app, 'GET', '/api/v1/events', { token: b.token });
    const ev = list.body.data.items.find((e: { title: string }) => e.title === '春节相识');
    expect(ev.next_date).toBe('2026-02-17');
    expect(ev.created_by.uid).toBe(a.uid); // 对方看得到是谁建的
  });

  it('农历三十在小月落到当月最后一天；公历 2 月 29 日在平年落到 28 日', async () => {
    at('2025-06-01');
    const r = await req(ctx.app, 'POST', '/api/v1/events', {
      token: a.token,
      body: { title: '除夕', date: '2024-02-09', calendar: 'lunar' },
    });
    expect(r.body.data.event.lunar_label).toBe('农历腊月三十');
    expect(r.body.data.event.next_date).toBe('2026-02-16');
    const leap = await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: '闰日', date: '2024-02-29' } });
    expect(leap.body.data.event.next_date).toBe('2026-02-28');
  });

  it('提前 7 天与 1 天提醒，可分别关闭', async () => {
    at('2026-05-01');
    const r = await req(ctx.app, 'POST', '/api/v1/events', {
      token: a.token,
      body: { title: '第一次约会', date: '2021-05-08', remind_1: false },
    });
    expect(r.body.data.event).toMatchObject({ days_left: 7, reminder_due: '7d', remind_7: true, remind_1: false, years: 5 });
    expect(dueReminders('2026-05-01').some((x) => x.event.title === '第一次约会')).toBe(true);
    expect(dueReminders('2026-05-07').some((x) => x.event.title === '第一次约会')).toBe(false);
    expect(dueReminders('2026-05-08').find((x) => x.event.title === '第一次约会')?.event.reminder_due).toBe('today');
    const p = await req(ctx.app, 'PATCH', `/api/v1/events/${r.body.data.event.uid}`, { token: b.token, body: { remind_7: false } });
    expect(p.body.data.event.remind_7).toBe(false);
    expect(dueReminders('2026-05-01').some((x) => x.event.title === '第一次约会')).toBe(false);
  });

  it('纪念日当天聚合：往年那天两个人的内容，不含对方私有', async () => {
    at('2025-07-07');
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '去年七夕', visibility: 'couple', occurred_at: Date.UTC(2025, 6, 7, 4) / 1000 } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: 'bob 的私房话', visibility: 'private', occurred_at: Date.UTC(2025, 6, 7, 5) / 1000 } });
    at('2026-03-01');
    const ev = await req(ctx.app, 'POST', '/api/v1/events', { token: b.token, body: { title: '七夕', date: '2025-07-07' } });
    const mem = await req(ctx.app, 'GET', `/api/v1/events/${ev.body.data.event.uid}/memories`, { token: a.token });
    expect(mem.status).toBe(200);
    const y2025 = mem.body.data.years.find((y: { year: number }) => y.year === 2025);
    expect(y2025.items.map((e: { content: string }) => e.content)).toEqual(['去年七夕']);
  });

  it('月历按农历落日期', async () => {
    at('2026-01-05');
    const cal = await req(ctx.app, 'GET', '/api/v1/calendar?month=2026-02', { token: a.token });
    const dates = cal.body.data.events.filter((e: { title: string }) => e.title === '春节相识').map((e: { date: string }) => e.date);
    expect(dates).toEqual(['2026-02-17']);
  });
});
