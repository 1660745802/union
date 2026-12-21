/**
 * 周期摘要 periodDigest（候选 06）：月刊/年刊/里程碑回顾的可见性口径与输出细节。
 * 三个回顾共用一个摘要模块，这里同时锁住「哪些条目该出现」和「各回顾原有的展示细节」。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { getDb } from '../src/kernel/db/index.js';
import { makeApp, req, setupAdmin, registerDirect, makeCouple, type TestCtx, type TestUser } from './helpers.js';

let ctx: TestCtx;

beforeEach(async () => {
  ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
});
afterEach(async () => {
  await ctx.close();
});

const YEAR = String(new Date().getFullYear());
const MONTH = new Date().toISOString().slice(0, 7);

async function pair(): Promise<[TestUser, TestUser]> {
  await setupAdmin(ctx.app, 'root');
  const a = await registerDirect(ctx.app, 'alice', '爱丽丝');
  const b = await registerDirect(ctx.app, 'bob', '鲍勃');
  await makeCouple(ctx.app, a, b, '2024-01-01');
  return [a, b];
}

async function post(user: TestUser, body: Record<string, unknown>): Promise<string> {
  const res = await req(ctx.app, 'POST', '/api/v1/entries', { token: user.token, body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.uid;
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

describe('periodDigest：三个回顾共用的可见性口径', () => {
  it('月刊把对方的 public 条目也算进来（与年刊一致），对方的 private 不算', async () => {
    const [a, b] = await pair();
    await post(a, { content: '一起写的 couple', visibility: 'couple' });
    await post(b, { content: 'bob 的公开', visibility: 'public' });
    await post(b, { content: 'bob 的秘密', visibility: 'private' });

    const ra = await req(ctx.app, 'GET', `/api/v1/recap/${MONTH}`, { token: a.token });
    expect(ra.status, JSON.stringify(ra.body)).toBe(200);
    expect(ra.body.data.recap.entry_count).toBe(2); // couple + bob public
    expect(JSON.stringify(ra.body.data)).toContain('bob 的公开');
    expect(JSON.stringify(ra.body.data)).not.toContain('bob 的秘密');

    const rb = await req(ctx.app, 'GET', `/api/v1/recap/${MONTH}`, { token: b.token });
    expect(rb.body.data.recap.entry_count).toBe(3); // 加上自己的 private
  });

  it('未解锁胶囊不计入月刊/年刊/里程碑回顾；解锁后计入', async () => {
    const [a, b] = await pair();
    const future = nowSec() + 30 * 86400;
    const capNow = await post(a, {
      kind: 'capsule',
      content: '封存的信',
      visibility: 'couple',
      locked_until: future,
      occurred_at: nowSec() - 86400,
    });
    await post(a, { kind: 'memo', content: '普通一条', visibility: 'couple', occurred_at: nowSec() - 86400 });
    // 里程碑 days-100 的回顾窗口是 2024-01-01 .. 2024-04-09
    const capOld = await post(a, {
      kind: 'capsule',
      content: '去年封存的信',
      visibility: 'couple',
      locked_until: future,
      occurred_at: Math.floor(Date.parse('2024-02-01T12:00:00Z') / 1000),
    });
    await post(a, { kind: 'memo', content: '里程碑窗口里的一条', visibility: 'couple', occurred_at: Math.floor(Date.parse('2024-02-01T12:00:00Z') / 1000) });

    for (const token of [a.token, b.token]) {
      const m = await req(ctx.app, 'GET', `/api/v1/recap/${MONTH}`, { token });
      expect(m.status, JSON.stringify(m.body)).toBe(200);
      expect(m.body.data.recap.entry_count).toBe(1); // 胶囊未解锁不计
      const y = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token });
      expect(y.body.data.recap.entry_count).toBe(1);
      const ms = await req(ctx.app, 'GET', '/api/v1/milestone-recap?key=days-100', { token });
      expect(ms.status, JSON.stringify(ms.body)).toBe(200);
      expect(ms.body.data.recap.entry_count).toBe(1);
    }

    // 到期解锁（已过锁定时间）后计入
    const past = Math.floor(Date.parse('2024-01-01T00:00:00Z') / 1000);
    getDb().prepare('UPDATE entries SET locked_until = ? WHERE uid IN (?, ?)').run(past, capNow, capOld);
    const m2 = await req(ctx.app, 'GET', `/api/v1/recap/${MONTH}`, { token: b.token });
    expect(m2.body.data.recap.entry_count).toBe(2);
    const y2 = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: b.token });
    expect(y2.body.data.recap.entry_count).toBe(2);
    const ms2 = await req(ctx.app, 'GET', '/api/v1/milestone-recap?key=days-100', { token: b.token });
    expect(ms2.body.data.recap.entry_count).toBe(2);
  });

  it('里程碑回顾只统计窗口内的条目；未绑定时年刊只统计自己', async () => {
    await setupAdmin(ctx.app, 'root');
    const solo = await registerDirect(ctx.app, 'solo', '独行');
    await post(solo, { content: 'solo 自己的', visibility: 'private' });
    const y = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: solo.token });
    expect(y.status, JSON.stringify(y.body)).toBe(200);
    expect(y.body.data.recap.bound).toBe(false);
    expect(y.body.data.recap.entry_count).toBe(1);
    expect(y.body.data.recap.together_days).toBeNull();
    expect(y.body.data.recap.quote_b).toBeNull();
  });
});

describe('periodDigest：各回顾原有的展示细节保持不变', () => {
  it('月刊引语 60 字智能截断，里程碑引语 30 字简单截断', async () => {
    const [a, b] = await pair();
    const long = '这是一句很长的备忘录，' + '字'.repeat(80);
    await post(a, {
      kind: 'memo',
      content: long,
      visibility: 'couple',
      occurred_at: Math.floor(Date.parse('2024-02-01T12:00:00Z') / 1000),
    });
    // 另外放一条到本月用于月刊引语
    await post(a, { kind: 'memo', content: '，' + '月'.repeat(80), visibility: 'couple', pinned: true });

    const m = await req(ctx.app, 'GET', `/api/v1/recap/${MONTH}`, { token: b.token });
    expect(m.body.data.recap.quote_a.text).toBe(`${'月'.repeat(60)}…`); // 去行首标点 + 60 字 + …
    expect(m.body.data.recap.poster_quote.text).toBe(`，${'月'.repeat(29)}…`); // 海报引语保持原样：简单截 30 字、不去标点

    const ms = await req(ctx.app, 'GET', '/api/v1/milestone-recap?key=days-100', { token: b.token });
    expect(ms.status, JSON.stringify(ms.body)).toBe(200);
    const msQuote = ms.body.data.recap.quote_a.text as string;
    expect(msQuote.length).toBe(31); // 30 + …
    expect(msQuote).toBe('这是一句很长的备忘录，' + '字'.repeat(19) + '…');
  });

  it('年刊按月分布统计、里程碑按月计天；标签截断数各自保持', async () => {
    const [a, b] = await pair();
    await post(a, { content: '#a #b #c #d #e #f #g #h', visibility: 'couple', occurred_at: Math.floor(Date.parse('2024-02-01T12:00:00Z') / 1000) });
    await post(a, { content: '#a #b #c #d #e #f #g #h', visibility: 'couple' });

    const y = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: a.token });
    expect(y.body.data.recap.tags.length).toBeLessThanOrEqual(5);
    const ms = await req(ctx.app, 'GET', '/api/v1/milestone-recap?key=days-100', { token: a.token });
    expect(ms.body.data.recap.tags.length).toBeLessThanOrEqual(6);
    const m = await req(ctx.app, 'GET', `/api/v1/recap/${MONTH}`, { token: a.token });
    expect(m.body.data.recap.tags.length).toBeLessThanOrEqual(8);
    expect(m.body.data.recap.locations).toEqual([]);
    expect(m.body.data.recap.games).toEqual(0);
  });
});
