// 加固：胶囊规则、导入限流、用户枚举、小应用上下架、彻底删除、小组件屏蔽、测试推送限流。
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/kernel/db/index.js';
import { config } from '../src/config.js';
import { resetImportRateLimitForTest } from '../src/modules/export/service.js';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

describe('胶囊不进月刊、不能置顶', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('未解锁胶囊不出现在月刊统计里', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'cap_a');
    const b = await inviteAndRegister(ctx.app, admin.token, 'cap_b');
    await makeCouple(ctx.app, a, b, '2024-01-01');
    const future = Math.floor(Date.now() / 1000) + 30 * 86400;
    const month = new Date().toISOString().slice(0, 7);
    const cap = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'capsule', content: '锁着的 capsule', visibility: 'couple', locked_until: future, occurred_at: Math.floor(Date.now() / 1000) - 86400 } });
    expect(cap.status).toBe(201);
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'memo', content: '普通一条', visibility: 'couple', occurred_at: Math.floor(Date.now() / 1000) - 86400 } });
    const recap = await req(ctx.app, 'GET', `/api/v1/recap/${month}`, { token: a.token });
    expect(recap.status).toBe(200);
    const items = JSON.stringify(recap.body.data);
    expect(items).toContain('普通一条');
    expect(items).not.toContain('锁着的 capsule');
  });

  it('胶囊创建/编辑/置顶接口都拒绝 pinned', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'pin_a');
    const b = await inviteAndRegister(ctx.app, admin.token, 'pin_b');
    await makeCouple(ctx.app, a, b, '2024-01-01');
    const future = Math.floor(Date.now() / 1000) + 30 * 86400;
    const bad = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'capsule', content: 'x', visibility: 'couple', locked_until: future, pinned: true } });
    expect(bad.status).toBe(400);
    const ok = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'capsule', content: 'x', visibility: 'couple', locked_until: future } });
    const uid = ok.body.data.uid as string;
    expect((await req(ctx.app, 'PATCH', `/api/v1/entries/${uid}`, { token: a.token, body: { pinned: true } })).status).toBe(400);
    expect((await req(ctx.app, 'POST', `/api/v1/entries/${uid}/pin`, { token: a.token, body: { pinned: true } })).status).toBe(400);
  });
});

describe('导入限流与用户枚举', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('导入每用户 10 分钟 1 次', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'imp_u');
    // 空包就行，限流在解析包之前
    const zip = Buffer.from('not-a-zip');
    const first = await ctx.app.inject({ method: 'POST', url: '/api/v1/import', headers: { authorization: `Bearer ${u.token}`, 'content-type': 'application/zip' }, payload: zip });
    // 400（坏包）或 200，但消耗了限流额度
    expect([200, 400]).toContain(first.statusCode);
    const second = await ctx.app.inject({ method: 'POST', url: '/api/v1/import', headers: { authorization: `Bearer ${u.token}`, 'content-type': 'application/zip' }, payload: zip });
    expect(second.statusCode).toBe(429);
    resetImportRateLimitForTest();
  });

  it('users/search 与主页对匿名 401', async () => {
    await inviteAndRegister(ctx.app, admin.token, 'vis_u');
    expect((await req(ctx.app, 'GET', '/api/v1/users/search?q=vis')).status).toBe(401);
    expect((await req(ctx.app, 'GET', '/api/v1/users/vis_u')).status).toBe(401);
  });
});

describe('下架小应用客户端不可见', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('enabled=0 时客户端取不到', async () => {
    const db = getDb();
    db.prepare(`INSERT INTO miniapps (uid, slug, name, version, storage_key, size_bytes, enabled, installed_at, updated_at)
      VALUES ('u_offapp', 'offapp', '下架的', '1.0.0', 'miniapps/offapp', 0, 0, 0, 0)`).run();
    const u = await inviteAndRegister(ctx.app, admin.token, 'mini_u');
    expect((await req(ctx.app, 'GET', '/api/v1/miniapps/offapp', { token: u.token })).status).toBe(404);
    // 管理端接口仍可见（可回滚/重新上架）
    const adminGet = await req(ctx.app, 'GET', '/api/v1/miniapps/offapp/versions', { token: admin.token });
    expect(adminGet.status).toBe(200);
  });
});

describe('彻底删除清理磁盘文件', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('purge 后磁盘上的附件文件被删', async () => {
    const boundary = '----P0Purge' + Math.random().toString(36).slice(2);
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n`),
      PNG,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await ctx.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { authorization: `Bearer ${admin.token}`, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
    expect(up.statusCode).toBe(201);
    const attUid = up.json().data.uid as string;
    const key = (getDb().prepare('SELECT storage_key FROM attachments WHERE uid = ?').get(attUid) as { storage_key: string }).storage_key;
    const file = path.join(config().dataDir, key);
    expect(fs.existsSync(file)).toBe(true);

    const e = await req(ctx.app, 'POST', '/api/v1/entries', { token: admin.token, body: { kind: 'memo', content: '带图', attachment_uids: [attUid] } });
    const entryUid = e.body.data.uid as string;
    await req(ctx.app, 'DELETE', `/api/v1/entries/${entryUid}`, { token: admin.token });
    const purge = await req(ctx.app, 'DELETE', `/api/v1/trash/${entryUid}`, { token: admin.token });
    expect(purge.status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('愿望完成、小组件屏蔽、测试推送限流', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('完成 99 件小事仍可带（忽略）attachment_uids 字段', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'wish_a');
    const b = await inviteAndRegister(ctx.app, admin.token, 'wish_b');
    await makeCouple(ctx.app, a, b, '2024-01-01');
    const w = await req(ctx.app, 'POST', '/api/v1/wishes', { token: a.token, body: { title: '一起看海' } });
    expect(w.status).toBe(201);
    const r = await req(ctx.app, 'POST', `/api/v1/wishes/${w.body.data.wish.uid}/complete`, { token: b.token, body: { content: '去过了', attachment_uids: ['whatever'] } });
    expect(r.status).toBe(201);
  });

  it('互相屏蔽后小组件不再下发对方数据', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'wg_a');
    const b = await inviteAndRegister(ctx.app, admin.token, 'wg_b');
    await makeCouple(ctx.app, a, b, '2024-01-01');
    const before = await req(ctx.app, 'GET', '/api/v1/widget', { token: a.token });
    expect(before.body.data.bound).toBe(true);
    await req(ctx.app, 'POST', '/api/v1/blocks', { token: a.token, body: { uid: b.uid } });
    const after = await req(ctx.app, 'GET', '/api/v1/widget', { token: a.token });
    expect(after.body.data.bound).toBe(false);
    expect(after.body.data.photo?.from ?? 'me').not.toBe('partner');
  });

  it('测试推送每用户每分钟 3 次', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'ntf_u');
    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push((await req(ctx.app, 'POST', '/api/v1/me/notifications/test', { token: u.token })).status);
    }
    // 站点没配 ntfy 时前 3 次是 409，第 4 次被限流 429
    expect(results.slice(0, 3)).toEqual([409, 409, 409]);
    expect(results[3]).toBe(429);
  });
});
