import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../src/kernel/db/index.js';
import { makeApp, req, setupAdmin, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let admin: string;

async function register(username: string, code: string) {
  return req(ctx.app, 'POST', '/api/v1/auth/register', {
    body: { username, password: 'password-1234', invite_code: code },
  });
}

beforeAll(async () => {
  ctx = await makeApp();
  admin = (await setupAdmin(ctx.app)).token;
});
afterAll(() => ctx.close());

describe('我的邀请', () => {
  let aliceToken = '';
  let aliceId = 0;
  let code1 = '';
  let id1 = 0;

  it('管理员发的码，谁用了谁的 invited_by 就是管理员', async () => {
    const inv = await req(ctx.app, 'POST', '/api/v1/admin/invites', { token: admin, body: {} });
    const r = await register('alice', inv.body.data.code);
    expect(r.status).toBe(201);
    aliceToken = r.body.data.tokens.access_token;
    const row = getDb().prepare("SELECT id, invited_by FROM users WHERE username = 'alice'").get() as { id: number; invited_by: number };
    aliceId = row.id;
    const adminRow = getDb().prepare("SELECT id FROM users WHERE role = 'admin'").get() as { id: number };
    expect(row.invited_by).toBe(adminRow.id);
  });

  it('普通用户能生成邀请，默认 7 天，用谁的码谁就是 invited_by', async () => {
    const r = await req(ctx.app, 'POST', '/api/v1/invites', { token: aliceToken, body: {} });
    expect(r.status).toBe(201);
    code1 = r.body.data.code;
    id1 = r.body.data.id;
    expect(r.body.data.status).toBe('open');
    expect(r.body.data.expires_at - r.body.data.created_at).toBe(7 * 86400);
    const bob = await register('bob', code1);
    expect(bob.status).toBe(201);
    const row = getDb().prepare("SELECT invited_by FROM users WHERE username = 'bob'").get() as { invited_by: number };
    expect(row.invited_by).toBe(aliceId);
  });

  it('列表只给码和状态，看不到谁用了', async () => {
    const r = await req(ctx.app, 'GET', '/api/v1/invites', { token: aliceToken });
    expect(r.status).toBe(200);
    const used = r.body.data.items.find((i: any) => i.id === id1);
    expect(used.status).toBe('used');
    expect(JSON.stringify(r.body.data)).not.toMatch(/used_by|bob|invited_by|invitee/);
    expect(r.body.data.limit).toBe(5);
  });

  it('天数可选 1–30，超出被拒', async () => {
    const ok = await req(ctx.app, 'POST', '/api/v1/invites', { token: aliceToken, body: { days: 30 } });
    expect(ok.status).toBe(201);
    expect(ok.body.data.expires_at - ok.body.data.created_at).toBe(30 * 86400);
    expect((await req(ctx.app, 'POST', '/api/v1/invites', { token: aliceToken, body: { days: 31 } })).status).toBe(400);
    expect((await req(ctx.app, 'POST', '/api/v1/invites', { token: aliceToken, body: { days: 0 } })).status).toBe(400);
  });

  it('同时手里最多 5 个没用掉的，满了被拒；用掉或删掉后可再生成', async () => {
    let last = 0;
    for (let i = 0; i < 4; i++) {
      const r = await req(ctx.app, 'POST', '/api/v1/invites', { token: aliceToken, body: {} });
      expect(r.status).toBe(201);
      last = r.body.data.id;
    }
    const full = await req(ctx.app, 'POST', '/api/v1/invites', { token: aliceToken, body: {} });
    expect(full.status).toBe(409);
    expect(full.body.error.message).toContain('5');
    expect((await req(ctx.app, 'DELETE', `/api/v1/invites/${last}`, { token: aliceToken })).status).toBe(200);
    expect((await req(ctx.app, 'POST', '/api/v1/invites', { token: aliceToken, body: {} })).status).toBe(201);
  });

  it('不能删别人的码，也不能删已经用掉的', async () => {
    const mine = await req(ctx.app, 'GET', '/api/v1/invites', { token: aliceToken });
    const open = mine.body.data.items.find((i: any) => i.status === 'open');
    const bobLogin = await req(ctx.app, 'POST', '/api/v1/auth/login', { body: { username: 'bob', password: 'password-1234' } });
    const bobToken = bobLogin.body.data.tokens.access_token;
    expect((await req(ctx.app, 'DELETE', `/api/v1/invites/${open.id}`, { token: bobToken })).status).toBe(404);
    expect((await req(ctx.app, 'DELETE', `/api/v1/invites/${id1}`, { token: aliceToken })).status).toBe(409);
    expect((await req(ctx.app, 'GET', '/api/v1/invites')).status).toBe(401);
  });

  it('过期的码不占名额，也不能注册', async () => {
    getDb().prepare("UPDATE invite_codes SET expires_at = 1 WHERE created_by = ? AND used_by IS NULL").run(aliceId);
    const list = await req(ctx.app, 'GET', '/api/v1/invites', { token: aliceToken });
    expect(list.body.data.open_count).toBe(0);
    const expired = list.body.data.items.find((i: any) => i.status === 'expired');
    expect((await register('carol', expired.code)).status).toBe(400);
  });
});

describe('唯一管理员', () => {
  it('不能把别人提成管理员，也不能把管理员降下来，也不能停用', async () => {
    const users = await req(ctx.app, 'GET', '/api/v1/admin/users', { token: admin });
    const a = users.body.data.find((u: any) => u.role === 'admin');
    const m = users.body.data.find((u: any) => u.role === 'member');
    const up = await req(ctx.app, 'POST', `/api/v1/admin/users/${m.uid}/role`, { token: admin, body: { role: 'admin' } });
    expect(up.status).toBe(409);
    expect(up.body.error.message).toBe('只能有一个管理员');
    expect((await req(ctx.app, 'POST', `/api/v1/admin/users/${a.uid}/role`, { token: admin, body: { role: 'member' } })).status).toBe(409);
    expect((await req(ctx.app, 'POST', `/api/v1/admin/users/${a.uid}/status`, { token: admin, body: { status: 'disabled' } })).status).toBe(409);
  });

  it('数据库层面也只允许一个 admin', () => {
    expect(() => getDb().prepare("UPDATE users SET role = 'admin' WHERE role = 'member'").run()).toThrow();
  });

  it('管理员页不返回邀请人信息', async () => {
    const r = await req(ctx.app, 'GET', '/api/v1/admin/users', { token: admin });
    expect(JSON.stringify(r.body.data)).not.toMatch(/invited_by/);
  });
});
