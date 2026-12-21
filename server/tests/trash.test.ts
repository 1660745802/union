import { describe, expect, it, afterEach } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, type TestCtx } from './helpers.js';

let ctx: TestCtx | null = null;
afterEach(async () => {
  await ctx?.close();
  ctx = null;
});

describe('回收站', () => {
  it('删除后进入回收站，恢复后回到原列表，彻底删除后消失', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    const bob = await inviteAndRegister(ctx.app, admin.token, 'bob');

    const created = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: alice.token,
      body: { content: '草稿 #tag', visibility: 'public' },
    });
    expect(created.status).toBe(201);
    const uid = created.body.data.uid as string;

    // 删前对其他登录用户可见
    const seen = await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: bob.token });
    expect(seen.status).toBe(200);

    // 删除：作者 404、回收站 1 条、其他人 404
    const del = await req(ctx.app, 'DELETE', `/api/v1/entries/${uid}`, { token: alice.token });
    expect(del.status).toBe(200);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: alice.token })).status).toBe(404);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: bob.token })).status).toBe(404);
    const trash = await req(ctx.app, 'GET', '/api/v1/trash', { token: alice.token });
    expect(trash.body.data.items.length).toBe(1);
    expect((await req(ctx.app, 'GET', '/api/v1/trash', { token: bob.token })).body.data.items.length).toBe(0);

    // 非作者不能恢复
    expect((await req(ctx.app, 'POST', `/api/v1/entries/${uid}/restore`, { token: bob.token })).status).toBe(403);

    // 恢复
    const restored = await req(ctx.app, 'POST', `/api/v1/entries/${uid}/restore`, { token: alice.token });
    expect(restored.status).toBe(200);
    expect(restored.body.data.deleted_at ?? null).toBeNull();
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: bob.token })).status).toBe(200);
    expect((await req(ctx.app, 'GET', '/api/v1/trash', { token: alice.token })).body.data.items.length).toBe(0);

    // 彻底删除需先在回收站
    expect((await req(ctx.app, 'DELETE', `/api/v1/trash/${uid}`, { token: alice.token })).status).toBe(409);
    await req(ctx.app, 'DELETE', `/api/v1/entries/${uid}`, { token: alice.token });
    const purged = await req(ctx.app, 'DELETE', `/api/v1/trash/${uid}`, { token: alice.token });
    expect(purged.status).toBe(200);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: alice.token })).status).toBe(404);
    expect((await req(ctx.app, 'GET', '/api/v1/trash', { token: alice.token })).body.data.items.length).toBe(0);
  });
});
