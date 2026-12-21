import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { makeApp, req, setupAdmin, registerDirect, makeCouple, type TestCtx } from './helpers.js';

// P-C13 早晚安打卡：POST /api/v1/greetings 幂等；GET /api/v1/today 带两人回执
let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
});
afterEach(async () => {
  await ctx.close();
});

describe('POST /api/v1/greetings', () => {
  it('未登录 401', async () => {
    const r = await req(ctx.app, 'POST', '/api/v1/greetings', { body: { kind: 'morning' } });
    expect(r.status).toBe(401);
  });

  it('kind 非法 400', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    const r = await req(ctx.app, 'POST', '/api/v1/greetings', { token: a.token, body: { kind: 'noon' } });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION');
  });

  it('幂等：同一天同一时段重复提交返回已有记录，created=false', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    const first = await req(ctx.app, 'POST', '/api/v1/greetings', { token: a.token, body: { kind: 'morning' } });
    expect(first.status).toBe(200);
    expect(first.body.data.created).toBe(true);
    expect(first.body.data.greeting.kind).toBe('morning');
    expect(first.body.data.greeting.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const again = await req(ctx.app, 'POST', '/api/v1/greetings', { token: a.token, body: { kind: 'morning' } });
    expect(again.status).toBe(200);
    expect(again.body.data.created).toBe(false);
    expect(again.body.data.greeting.created_at).toBe(first.body.data.greeting.created_at);

    // 不同时段互不影响
    const night = await req(ctx.app, 'POST', '/api/v1/greetings', { token: a.token, body: { kind: 'night' } });
    expect(night.body.data.created).toBe(true);
  });
});

describe('GET /api/v1/today · greetings', () => {
  it('未绑定：只给自己，partner 为 null', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    await req(ctx.app, 'POST', '/api/v1/greetings', { token: a.token, body: { kind: 'morning' } });
    const r = await req(ctx.app, 'GET', '/api/v1/today', { token: a.token });
    expect(r.status).toBe(200);
    expect(r.body.data.greetings.me.morning_at).toBeTypeOf('number');
    expect(r.body.data.greetings.me.night_at).toBeNull();
    expect(r.body.data.greetings.partner).toBeNull();
  });

  it('已绑定：两人各自的回执', async () => {
    await setupAdmin(ctx.app, 'root');
    const a = await registerDirect(ctx.app, 'alice');
    const b = await registerDirect(ctx.app, 'bob');
    await makeCouple(ctx.app, a, b, new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10));

    await req(ctx.app, 'POST', '/api/v1/greetings', { token: a.token, body: { kind: 'morning' } });
    await req(ctx.app, 'POST', '/api/v1/greetings', { token: b.token, body: { kind: 'night' } });

    const fromA = await req(ctx.app, 'GET', '/api/v1/today', { token: a.token });
    expect(fromA.body.data.greetings.me.morning_at).toBeTypeOf('number');
    expect(fromA.body.data.greetings.me.night_at).toBeNull();
    expect(fromA.body.data.greetings.partner.morning_at).toBeNull();
    expect(fromA.body.data.greetings.partner.night_at).toBeTypeOf('number');

    const fromB = await req(ctx.app, 'GET', '/api/v1/today', { token: b.token });
    expect(fromB.body.data.greetings.me.night_at).toBeTypeOf('number');
    expect(fromB.body.data.greetings.partner.morning_at).toBeTypeOf('number');
  });
});
