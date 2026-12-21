import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';
import { dayKey } from '../src/modules/rituals/service.js';
import { nowSec } from '../src/kernel/clock.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function upload(ctx: TestCtx, token: string): Promise<string> {
  const boundary = '----union' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`),
    PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const r = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/attachments',
    headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
  expect(r.statusCode).toBe(201);
  return JSON.parse(r.body).data.uid as string;
}

async function post(ctx: TestCtx, token: string, body: Record<string, unknown>) {
  const r = await req(ctx.app, 'POST', '/api/v1/entries', { token, body });
  expect(r.status).toBe(201);
  return r.body.data;
}

describe('GET /api/v1/widget（P-C3 小组件）', () => {
  let ctx: TestCtx;
  let a: TestUser;
  let b: TestUser;
  beforeAll(async () => {
    ctx = await makeApp();
    a = await setupAdmin(ctx.app, 'alice');
    b = await inviteAndRegister(ctx.app, a.token, 'bob');
  });
  afterAll(async () => ctx.close());

  it('未绑定：显示自己最近一张照片', async () => {
    const empty = await req(ctx.app, 'GET', '/api/v1/widget', { token: a.token });
    expect(empty.status).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    expect(empty.body.data).toMatchObject({ bound: false, photo: null });
    const uid = await upload(ctx, a.token);
    await post(ctx, a.token, { content: '自己拍的', visibility: 'private', attachment_uids: [uid] });
    const w = await req(ctx.app, 'GET', '/api/v1/widget', { token: a.token });
    expect(w.body.data.photo).toMatchObject({ uid, from: 'me' });
  });

  it('已绑定：只取伴侣的情侣级照片，不取 private、胶囊、或更宽可见性以外的', async () => {
    await makeCouple(ctx.app, a, b, '2025-01-01');
    // bob 的 private 照片与锁定胶囊照片都不能出现
    const p1 = await upload(ctx, b.token);
    await post(ctx, b.token, { content: '私房', visibility: 'private', attachment_uids: [p1] });
    const p2 = await upload(ctx, b.token);
    await post(ctx, b.token, {
      kind: 'capsule',
      content: '未来见',
      visibility: 'couple',
      locked_until: Math.floor(Date.now() / 1000) + 86400,
      attachment_uids: [p2],
    });
    const none = await req(ctx.app, 'GET', '/api/v1/widget', { token: a.token });
    expect(none.body.data.bound).toBe(true);
    expect(none.body.data.photo).toBeNull();
    expect(none.body.data.day_number).toBeGreaterThan(1);

    const p3 = await upload(ctx, b.token);
    await post(ctx, b.token, { content: '今天的晚霞  很好看', visibility: 'couple', attachment_uids: [p3] });
    const w = await req(ctx.app, 'GET', '/api/v1/widget', { token: a.token });
    expect(w.body.data.photo).toMatchObject({ uid: p3, from: 'partner', caption: '今天的晚霞 很好看' });
    expect(w.body.data.partner_name).toBe('bob');
  });

  it('绑定当天是「在一起第 1 天」，/today 与 /widget 一致', async () => {
    const c = await inviteAndRegister(ctx.app, a.token, 'carol');
    const d = await inviteAndRegister(ctx.app, a.token, 'dave');
    const today = dayKey();
    await makeCouple(ctx.app, c, d, today);
    const t1 = await req(ctx.app, 'GET', '/api/v1/today', { token: c.token });
    expect(t1.body.data.together.day_number).toBe(1);
    expect(t1.body.data.together.days).toBe(0);
    const w1 = await req(ctx.app, 'GET', '/api/v1/widget', { token: d.token });
    expect(w1.body.data.day_number).toBe(1);
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('需要登录', async () => {
    const r = await req(ctx.app, 'GET', '/api/v1/widget', {});
    expect(r.status).toBe(401);
  });
});
