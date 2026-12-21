import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';
import { resetClock, setClock } from '../src/kernel/clock.js';
import { runNotifyTick, setNotifySender, type PushMessage } from '../src/modules/notify/service.js';

const sent: PushMessage[] = [];
const flush = () => new Promise((r) => setTimeout(r, 20));

describe('ntfy 三类通知（P-C6）', () => {
  let ctx: TestCtx;
  let a: TestUser;
  let b: TestUser;
  let topicA: string;
  let topicB: string;
  beforeAll(async () => {
    setNotifySender(async (m) => {
      sent.push(m);
    });
    ctx = await makeApp();
    a = await setupAdmin(ctx.app, 'alice');
    b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b, '2024-01-01');
    topicA = (await req(ctx.app, 'GET', '/api/v1/me/notifications', { token: a.token })).body.data.topic;
    topicB = (await req(ctx.app, 'GET', '/api/v1/me/notifications', { token: b.token })).body.data.topic;
  });
  afterEach(() => {
    sent.length = 0;
    resetClock();
  });
  afterAll(async () => {
    setNotifySender(null);
    await ctx.close();
  });

  it('默认只开「伴侣新内容」；主题是随机串，可轮换', async () => {
    const s = await req(ctx.app, 'GET', '/api/v1/me/notifications', { token: a.token });
    expect(s.body.data).toMatchObject({ partner: true, event: false, capsule: false });
    expect(s.body.data.topic).toMatch(/^union-[0-9a-f]{24}$/);
    const r = await req(ctx.app, 'POST', '/api/v1/me/notifications/rotate', { token: a.token });
    expect(r.body.data.topic).not.toBe(s.body.data.topic);
    topicA = r.body.data.topic;
  });

  it('伴侣发情侣级内容会推给对方，正文不带内容；private 不推', async () => {
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '很私密的话', visibility: 'private' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '今天的晚饭很好吃', visibility: 'couple' } });
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.topic).toBe(topicB);
    expect(sent[0]!.title).toContain('写了一页新的');
    expect(JSON.stringify(sent[0])).not.toContain('晚饭');
    // 离线重放同一 client_id 不重复推
    sent.length = 0;
    const body = { content: '离线写的', visibility: 'couple', client_id: 'a-replay-1' };
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body });
    await flush();
    expect(sent).toHaveLength(1);
  });

  it('安排新增与修改都会推（P-C2 对方增改）；关掉后不再推', async () => {
    const p = await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { kind: 'plan', content: '看电影', occurred_at: 1893456000 } });
    await req(ctx.app, 'PATCH', `/api/v1/entries/${p.body.data.uid}`, { token: b.token, body: { occurred_at: 1893459600 } });
    await flush();
    expect(sent.map((m) => [m.topic, m.title])).toEqual([
      [topicA, expect.stringContaining('加了一个安排')],
      [topicA, expect.stringContaining('改了一个安排')],
    ]);
    sent.length = 0;
    await req(ctx.app, 'PATCH', '/api/v1/me/notifications', { token: a.token, body: { partner: false } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: b.token, body: { content: '再来一条', visibility: 'couple' } });
    await flush();
    expect(sent).toHaveLength(0);
  });

  it('纪念日提醒与胶囊解锁：默认关，打开后各推一次且去重', async () => {
    // 2026-05-01 10:00（上海）
    setClock(() => Date.UTC(2026, 4, 1, 2));
    await req(ctx.app, 'POST', '/api/v1/events', { token: a.token, body: { title: '第一次约会', date: '2021-05-08' } });
    let r = await runNotifyTick();
    expect(r.events).toBe(0); // 默认关
    await req(ctx.app, 'PATCH', '/api/v1/me/notifications', { token: b.token, body: { event: true, capsule: true } });
    r = await runNotifyTick();
    expect(r.events).toBe(1);
    expect(sent[0]).toMatchObject({ topic: topicB, title: '第一次约会还有 7 天' });
    r = await runNotifyTick();
    expect(r.events).toBe(0); // 去重

    // 胶囊：a 封存给情侣，一小时后到期
    setClock(() => Date.UTC(2026, 4, 1, 3));
    await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { kind: 'capsule', content: '给一小时后的我们', visibility: 'couple', locked_until: Date.UTC(2026, 4, 1, 4) / 1000 },
    });
    sent.length = 0;
    setClock(() => Date.UTC(2026, 4, 1, 5));
    r = await runNotifyTick();
    expect(r.capsules).toBe(1); // 只有开了 capsule 的 b 收到
    expect(sent.find((m) => m.title.includes('胶囊'))?.topic).toBe(topicB);
    expect((await runNotifyTick()).capsules).toBe(0);
  });

  it('早上 9 点前不推纪念日提醒', async () => {
    setClock(() => Date.UTC(2026, 4, 6, 22)); // 上海 05-07 06:00，1 天提醒
    expect((await runNotifyTick()).events).toBe(0);
    setClock(() => Date.UTC(2026, 4, 7, 2)); // 10:00
    expect((await runNotifyTick()).events).toBe(1);
  });
});
