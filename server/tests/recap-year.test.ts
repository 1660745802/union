/**
 * P-C9 年度回顾：可见性、锁定胶囊、未绑定作用域。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { makeApp, req, setupAdmin, registerDirect, makeCouple, type TestCtx, type TestUser } from './helpers.js';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
});
afterEach(async () => {
  await ctx.close();
});

const YEAR = String(new Date().getFullYear());

async function pair(): Promise<[TestUser, TestUser]> {
  await setupAdmin(ctx.app, 'root');
  const a = await registerDirect(ctx.app, 'alice', '爱丽丝');
  const b = await registerDirect(ctx.app, 'bob', '鲍勃');
  await makeCouple(ctx.app, a, b, '2024-01-01');
  return [a, b];
}

describe('P-C9 年度回顾', () => {
  it('他人私密条目不进统计，我自己写的私密条目算自己的', async () => {
    const [a, b] = await pair();
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '一起去看海', visibility: 'couple' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: 'bob 的秘密', visibility: 'private' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '我的私人日记', visibility: 'private' } });

    const ra = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: a.token });
    expect(ra.status, JSON.stringify(ra.body)).toBe(200);
    const recap = ra.body.data.recap;
    expect(recap.year).toBe(Number(YEAR));
    expect(recap.bound).toBe(true);
    expect(recap.entry_count).toBe(2); // couple 一条 + 自己 private 一条；bob private 不计
    expect(recap.months).toHaveLength(12);
    expect(recap.months.reduce((s: number, m: any) => s + m.count, 0)).toBe(2);
    expect(recap.together_days).toBeGreaterThan(0);

    // bob 视角：自己的 private + 对方的 couple，共 2 条
    const rb = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: b.token });
    expect(rb.body.data.recap.entry_count).toBe(2);
  });

  it('未解锁胶囊不计入条目与照片统计', async () => {
    const [a] = await pair();
    const unlock = Math.floor(Date.now() / 1000) + 30 * 86400;
    const locked = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '明年再拆的信', visibility: 'couple', kind: 'capsule', locked_until: unlock } });
    expect(locked.status, JSON.stringify(locked.body)).toBe(201);
    const opened = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '已拆开的旧胶囊', visibility: 'couple', kind: 'capsule', locked_until: unlock } });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    // 直接改库把第二条改成已解锁（接口不允许 locked_until 早于现在）
    const { getDb } = await import('../src/kernel/db/index.js');
    getDb().prepare('UPDATE entries SET locked_until = ? WHERE uid = ?').run(Math.floor(Date.now() / 1000) - 86400, opened.body.data.uid);

    const r = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: a.token });
    expect(r.status).toBe(200);
    const recap = r.body.data.recap;
    expect(recap.entry_count).toBe(1); // 只有已解锁的旧胶囊
    expect(recap.months.reduce((s: number, m: any) => s + m.count, 0)).toBe(1);
  });

  it('未绑定只汇总自己', async () => {
    await setupAdmin(ctx.app, 'root');
    const solo = await registerDirect(ctx.app, 'solo', '独奏');
    const other = await registerDirect(ctx.app, 'other', '别人');
    await req(ctx.app, 'POST', '/api/v1/entries', { token: solo.token, body: { content: '一个人的一年', visibility: 'private' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: solo.token, body: { content: '公开的记录', visibility: 'public' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: other.token, body: { content: '别人的私密', visibility: 'private' } });

    const r = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: solo.token });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const recap = r.body.data.recap;
    expect(recap.bound).toBe(false);
    expect(recap.together_days).toBeNull();
    expect(recap.entry_count).toBe(2);
    expect(recap.wishes_done).toBe(0);
    expect(recap.question_days).toBe(0);
    expect(recap.events).toEqual([]);
    expect(recap.quote_b).toBeNull();
    expect(recap.quote_a?.text).toBeTruthy();
  });

  it('非法年份返回 400', async () => {
    const [a] = await pair();
    const bad = await req(ctx.app, 'GET', '/api/v1/recap/year/2026-1', { token: a.token });
    expect(bad.status).toBe(400);
  });

  it('引语只取 memo：只有 question / wish_done 时返回 null', async () => {
    const [a] = await pair();
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '问：今天过得怎么样？ 我：还行。', visibility: 'couple', kind: 'question' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '一起去看海', visibility: 'couple', kind: 'wish_done' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '给一年后的我们', visibility: 'couple', kind: 'capsule', locked_until: Math.floor(Date.now() / 1000) + 86400 } });

    const r = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: a.token });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.recap.quote_a).toBeNull();
    expect(r.body.data.recap.quote_b).toBeNull();
  });

  it('memo 超 60 字截断带省略号，行首不留标点', async () => {
    const [a] = await pair();
    const long = `，${'我们把日子过成了很慢很慢的诗，'.repeat(6)}`; // 行首逗号 + 远超 60 字
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: long, visibility: 'couple' } });

    const r = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: a.token });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const text = r.body.data.recap.quote_a.text as string;
    expect(Array.from(text).length).toBeLessThanOrEqual(61); // 60 字 + 省略号
    expect(text.endsWith('…')).toBe(true);
    expect(/^[，。、；：？！]/.test(text)).toBe(false); // 行首不留标点
  });

  it('未超 60 字的 memo 原样返回，末尾不留标点', async () => {
    const [a] = await pair();
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '搬家的第一天，纸箱堆满客厅，我们在中间吃泡面。', visibility: 'couple' } });
    const r = await req(ctx.app, 'GET', `/api/v1/recap/year/${YEAR}`, { token: a.token });
    const text = r.body.data.recap.quote_a.text as string;
    expect(text).toBe('搬家的第一天，纸箱堆满客厅，我们在中间吃泡面。');
    expect(text.endsWith('…')).toBe(false);
  });
});
