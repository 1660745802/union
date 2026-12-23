import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { makeApp, req, setupAdmin, registerDirect, makeCouple, type TestCtx, type TestUser } from './helpers.js';
import { dayKey } from '../src/kernel/calendar.js';
import { nowSec } from '../src/kernel/clock.js';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
});
afterEach(async () => {
  await ctx.close();
});

async function pair(): Promise<[TestUser, TestUser]> {
  await setupAdmin(ctx.app, 'root');
  const a = await registerDirect(ctx.app, 'alice', '爱丽丝');
  const b = await registerDirect(ctx.app, 'bob', '鲍勃');
  await makeCouple(ctx.app, a, b, '2024-01-01');
  return [a, b];
}

describe('纪念日', () => {
  it('创建/列表/倒数/删除；未绑定情侣被拒', async () => {
    const [a, b] = await pair();
    const ymd = dayKey(nowSec() + 10 * 86400);
    const created = await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: '第一次旅行', date: ymd, remind_days: 3 } });
    expect(created.status).toBe(201);
    const ev = created.body.data.event;
    expect(ev.days_left).toBe(10);
    expect(ev.repeat).toBe(true);
    // 伴侣能看到同一条
    const listB = await req(ctx.app, 'GET', '/api/v1/events', { token: b.token });
    expect(listB.body.data.items.map((e: any) => e.title)).toContain('第一次旅行');
    const up = await req(ctx.app, 'GET', '/api/v1/events?upcoming=30', { token: a.token });
    expect(up.body.data.items).toHaveLength(1);
    const del = await req(ctx.app, 'DELETE', `/api/v1/events/${ev.uid}`, { token: a.token });
    expect(del.status).toBe(200);
    expect((await req(ctx.app, 'GET', '/api/v1/events', { token: a.token })).body.data.items).toHaveLength(0);
    const bad = await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: 'x', date: '2020/01/01' } });
    expect(bad.status).toBe(400);
  });

  it('每年重复的日期已过时顺延到明年', async () => {
    const [a] = await pair();
    const created = await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: '老日子', date: '2020-01-02' } });
    expect(created.body.data.event.next_date).toBeTruthy();
    expect(created.body.data.event.days_left).toBeGreaterThan(0);
  });

  it('未绑定情侣 → 409', async () => {
    await setupAdmin(ctx.app, 'root');
    const solo = await registerDirect(ctx.app, 'solo');
    const r = await req(ctx.app, 'POST', '/api/v1/events', { token: solo.token, body: { title: 'x', date: '2030-01-01' } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('COUPLE_NOT_ACTIVE');
    const t = await req(ctx.app, 'GET', '/api/v1/together', { token: solo.token });
    expect(t.body.data.days).toBe(0);
  });

  it('在一起天数来自 start_date', async () => {
    const [a] = await pair();
    const t = await req(ctx.app, 'GET', '/api/v1/together', { token: a.token });
    expect(t.body.data.days).toBeGreaterThan(400);
    expect(t.body.data.start_date).toBe('2024-01-01');
  });
});

describe('99 件小事', () => {
  it('创建/完成自动生成 wish_done 条目；重复完成 409', async () => {
    const [a, b] = await pair();
    const w = await req(ctx.app, 'POST', '/api/v1/wishes', { token: a.token, body: { title: '一起看一次日出' } });
    expect(w.status).toBe(201);
    const uid = w.body.data.wish.uid;
    const done = await req(ctx.app, 'POST', `/api/v1/wishes/${uid}/complete`, { token: a.token, body: { content: '四点半起床，值了' } });
    expect(done.status).toBe(201);
    expect(done.body.data.wish.done).toBe(true);
    const entryUid = done.body.data.entry.uid;
    const entry = await req(ctx.app, 'GET', `/api/v1/entries/${entryUid}`, { token: b.token });
    expect(entry.status).toBe(200);
    expect(entry.body.data.kind).toBe('wish_done');
    expect(entry.body.data.visibility).toBe('couple');
    expect(entry.body.data.refs.wish_uid).toBe(uid);
    // 重复完成
    const again = await req(ctx.app, 'POST', `/api/v1/wishes/${uid}/complete`, { token: a.token, body: {} });
    expect(again.status).toBe(409);
    // 直接 PATCH done=true 被引导走 complete
    const w2 = await req(ctx.app, 'POST', '/api/v1/wishes', { token: a.token, body: { title: '一起养一盆植物' } });
    const p = await req(ctx.app, 'PATCH', `/api/v1/wishes/${w2.body.data.wish.uid}`, { token: a.token, body: { done: true } });
    expect(p.status).toBe(400);
    const list = await req(ctx.app, 'GET', '/api/v1/wishes', { token: b.token });
    expect(list.body.data.total).toBe(2);
    expect(list.body.data.done).toBe(1);
  });
});

describe('今日一问', () => {
  it('双方同日同题；未答时对方看不到答案；都答完揭晓并生成条目', async () => {
    const [a, b] = await pair();
    const qa = await req(ctx.app, 'GET', '/api/v1/questions/today', { token: a.token });
    const qb = await req(ctx.app, 'GET', '/api/v1/questions/today', { token: b.token });
    expect(qa.status).toBe(200);
    expect(qa.body.data.question.uid).toBe(qb.body.data.question.uid);
    expect(qa.body.data.question.answered).toBe(false);
    const ans = await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: '第一次见面我就记住了' } });
    expect(ans.status).toBe(201);
    expect(ans.body.data.revealed).toBe(false);
    // 伴侣还没答，看不到
    const peek = await req(ctx.app, 'GET', '/api/v1/questions/today', { token: b.token });
    expect(peek.body.data.question.partner_answer).toBeNull();
    expect(peek.body.data.question.revealed).toBe(false);
    const dup = await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: '再答一次' } });
    expect(dup.status).toBe(409);
    // 伴侣作答 → 揭晓 + 生成条目
    const ans2 = await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: b.token, body: { answer: '我也是' } });
    expect(ans2.body.data.revealed).toBe(true);
    expect(ans2.body.data.question.partner_answer).toBe('第一次见面我就记住了');
    expect(ans2.body.data.entry_uid).toBeTruthy();
    const entry = await req(ctx.app, 'GET', `/api/v1/entries/${ans2.body.data.entry_uid}`, { token: a.token });
    expect(entry.body.data.kind).toBe('question');
    expect(entry.body.data.visibility).toBe('couple');
    // 正文不再裸露「#每日一问 …我：…ta：…」，改由 question 字段结构化返回（问题 + 两位作答者）
    expect(entry.body.data.content).toBe('');
    expect(entry.body.data.question.text).toBe(qa.body.data.question.text);
    expect(entry.body.data.question.answers.map((x: { author: { username: string }; answer: string }) => [x.author.username, x.answer])).toEqual([
      ['alice', '第一次见面我就记住了'],
      ['bob', '我也是'],
    ]);
    const hist = await req(ctx.app, 'GET', '/api/v1/questions/history', { token: a.token });
    expect(hist.body.data.items[0].mine).toBeTruthy();
    expect(hist.body.data.items[0].partner).toBeTruthy();
  });
});

describe('那年今日 / 随机漫步 / 月刊', () => {
  it('那年今日按去年同月同日聚合；随机漫步只返回可见条目', async () => {
    const [a, b] = await pair();
    const now = new Date();
    const lastYear = new Date(now.getTime() - 365 * 86400000);
    const lastYearIso = lastYear.toISOString().slice(0, 10);
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '去年今天在一起', visibility: 'couple', occurred_at: Math.floor(lastYear.getTime() / 1000) } });
    const otd = await req(ctx.app, 'GET', '/api/v1/on-this-day', { token: b.token });
    const year = String(lastYear.getFullYear());
    expect(otd.body.data.years.find((y: any) => y.year === year).items[0].content).toBe('去年今天在一起');
    const rnd = await req(ctx.app, 'GET', '/api/v1/entries/random', { token: b.token });
    expect(rnd.status).toBe(200);
    expect(rnd.body.data.entry).toBeTruthy();
    expect(rnd.body.data.entry.author.uid).toBe(a.uid);
    expect(rnd.body.data.entry.author.username).toBeTruthy();
    expect(rnd.body.data.entry.visibility).toBe('couple');
  });

  it('月刊只统计情侣级与我自己的条目', async () => {
    const [a, b] = await pair();
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '#海边 风很大，但很开心', visibility: 'couple', location: { name: '青岛' } } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: '#日常 一起做饭', visibility: 'couple' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: '我的秘密', visibility: 'private' } });
    const month = new Date().toISOString().slice(0, 7);
    const recapA = await req(ctx.app, 'GET', `/api/v1/recap/${month}`, { token: a.token });
    expect(recapA.status, JSON.stringify(recapA.body)).toBe(200);
    const r = recapA.body.data.recap;
    expect(r.entry_count).toBe(2);
    expect(r.photo_count).toBe(0);
    expect(r.locations).toContain('青岛');
    expect(r.tags.map((t: any) => t.tag)).toContain('海边');
    expect(r.by_author.length).toBe(2);
    expect(r.days_written).toBeGreaterThanOrEqual(1);
    const recapB = await req(ctx.app, 'GET', `/api/v1/recap/${month}`, { token: b.token });
    expect(recapB.body.data.recap.entry_count).toBe(3); // 加上 bob 自己的 private
    const bad = await req(ctx.app, 'GET', '/api/v1/recap/2026-1', { token: a.token });
    expect(bad.status).toBe(400);
  });
});

describe('隔离', () => {
  it('另一对情侣看不到本对的纪念日/愿望', async () => {
    const [a] = await pair();
    await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: '秘密', date: '2030-05-05' } });
    await req(ctx.app, 'POST', '/api/v1/wishes', { token: a.token, body: { title: '秘密愿望' } });
    const c = await registerDirect(ctx.app, 'carol');
    const d = await registerDirect(ctx.app, 'dave');
    await makeCouple(ctx.app, c, d);
    expect((await req(ctx.app, 'GET', '/api/v1/events', { token: c.token })).body.data.items).toHaveLength(0);
    expect((await req(ctx.app, 'GET', '/api/v1/wishes', { token: c.token })).body.data.total).toBe(0);
  });
});

describe('今日一问选题', () => {
  it('停用的题不会被抽到', async () => {
    const [a] = await pair();
    const { getDb } = await import('../src/kernel/db/index.js');
    const total = (getDb().prepare('SELECT COUNT(*) AS n FROM questions').get() as { n: number }).n;
    // 先触发一次，让内置题库写入；之后只留一道题可用，其余全部停用
    await req(ctx.app, 'GET', '/api/v1/questions/today', { token: a.token });
    const keep = getDb().prepare('SELECT id, uid FROM questions ORDER BY id LIMIT 1').get() as { id: number; uid: string };
    getDb().prepare('UPDATE questions SET disabled = 1 WHERE id <> ?').run(keep.id);
    getDb().prepare('DELETE FROM couple_questions').run();
    expect(total).toBeGreaterThan(1);
    const r = await req(ctx.app, 'GET', '/api/v1/questions/today', { token: a.token });
    expect(r.status).toBe(200);
    expect(r.body.data.question.uid).toBe(keep.uid);
    const picked = getDb().prepare('SELECT question_id FROM couple_questions').all() as Array<{ question_id: number }>;
    expect(picked.map((p) => p.question_id)).toEqual([keep.id]);
  });
});
