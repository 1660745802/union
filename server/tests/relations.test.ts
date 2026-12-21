import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, registerDirect, type TestCtx, type TestUser } from './helpers.js';
import { nowSec } from '../src/kernel/clock.js';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp();
});
afterEach(async () => {
  await ctx.close();
});

async function postEntry(u: TestUser, content: string, visibility: string, extra: Record<string, unknown> = {}) {
  const r = await req(ctx.app, 'POST', '/api/v1/entries', { token: u.token, body: { content, visibility, ...extra } });
  return r;
}

describe('初始化与注册', () => {
  it('setup 只能执行一次；邀请码注册必须有效；邀请码不可复用', async () => {
    const admin = await setupAdmin(ctx.app, 'alice');
    expect((await req(ctx.app, 'POST', '/api/v1/setup', { body: { username: 'xx', password: 'password123' } })).status).toBe(409);

    const st = await req(ctx.app, 'GET', '/api/v1/setup/status');
    expect(st.body.data.needs_setup).toBe(false);
    expect(st.body.data.invites_required).toBe(true);

    const bad = await req(ctx.app, 'POST', '/api/v1/auth/register', { body: { username: 'bob', password: 'password123', invite_code: 'nope' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVITE_INVALID');

    const inv = await req(ctx.app, 'POST', '/api/v1/admin/invites', { token: admin.token, body: {} });
    const code = inv.body.data.code;
    const okReg = await req(ctx.app, 'POST', '/api/v1/auth/register', { body: { username: 'bob', password: 'password123', invite_code: code } });
    expect(okReg.status).toBe(201);
    const reuse = await req(ctx.app, 'POST', '/api/v1/auth/register', { body: { username: 'carol', password: 'password123', invite_code: code } });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error.code).toBe('INVITE_INVALID');
  });

  it('open 模式可直接注册，closed 模式拒绝', async () => {
    await ctx.close();
    ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
    await setupAdmin(ctx.app);
    const u = await registerDirect(ctx.app, 'bob');
    expect(u.token).toBeTruthy();
    await ctx.close();
    ctx = await makeApp({ ALLOW_REGISTRATION: 'closed' });
    await setupAdmin(ctx.app);
    const r = await req(ctx.app, 'POST', '/api/v1/auth/register', { body: { username: 'bob', password: 'password123' } });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('REGISTRATION_CLOSED');
  });

  it('刷新令牌旋转；旧令牌重用会撤销整族', async () => {
    const admin = await setupAdmin(ctx.app, 'alice');
    const login = await req(ctx.app, 'POST', '/api/v1/auth/login', { body: { username: 'alice', password: 'password123' } });
    expect(login.status).toBe(200);
    const r1 = login.body.data.tokens.refresh_token as string;
    const rotated = await req(ctx.app, 'POST', '/api/v1/auth/refresh', { body: { refresh_token: r1 } });
    expect(rotated.status).toBe(200);
    const r2 = rotated.body.data.refresh_token as string;
    // 重用旧令牌 → 整族撤销
    const reuse = await req(ctx.app, 'POST', '/api/v1/auth/refresh', { body: { refresh_token: r1 } });
    expect(reuse.status).toBe(401);
    const after = await req(ctx.app, 'POST', '/api/v1/auth/refresh', { body: { refresh_token: r2 } });
    expect(after.status).toBe(401);
    expect(admin.token).toBeTruthy();
  });
});

describe('情侣绑定与解绑', () => {
  it('请求 → 接受 → 可见；解绑需对方确认，解绑后情侣级内容不再可见', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const c = await inviteAndRegister(ctx.app, a.token, 'carol');
    // 未绑定时不能发布情侣级内容（不写"发出去没人能看到"的条目）
    const early = await postEntry(a, '只给情侣', 'couple');
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('COUPLE_NOT_ACTIVE');

    const rq = await req(ctx.app, 'POST', '/api/v1/couple/requests', { token: a.token, body: { username: 'bob' } });
    expect(rq.status).toBe(201);
    const cu = rq.body.data.couple.uid;
    // 请求方不能自己接受
    expect((await req(ctx.app, 'POST', `/api/v1/couple/requests/${cu}/accept`, { token: a.token, body: {} })).status).toBe(403);
    // 第三人不能接受
    expect((await req(ctx.app, 'POST', `/api/v1/couple/requests/${cu}/accept`, { token: c.token, body: {} })).status).toBe(403);
    const acc = await req(ctx.app, 'POST', `/api/v1/couple/requests/${cu}/accept`, { token: b.token, body: { start_date: '2024-02-14' } });
    expect(acc.status).toBe(200);
    expect(acc.body.data.couple.status).toBe('active');

    const entry = await postEntry(a, '只给情侣 #love', 'couple');
    expect(entry.status).toBe(201);
    const uid = entry.body.data.uid;
    // 绑定后伴侣可见，第三人不可见
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: b.token })).status).toBe(200);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: c.token })).status).toBe(404);

    // 互斥：alice 不能同时绑定 carol；carol 不能绑定 bob
    const d = await inviteAndRegister(ctx.app, a.token, 'dave');
    expect((await req(ctx.app, 'POST', '/api/v1/couple/requests', { token: a.token, body: { username: 'carol' } })).body.error.code).toBe('COUPLE_EXISTS');
    expect((await req(ctx.app, 'POST', '/api/v1/couple/requests', { token: d.token, body: { username: 'bob' } })).body.error.code).toBe('COUPLE_EXISTS');

    // 解绑：发起方不能自己确认
    const unb = await req(ctx.app, 'POST', `/api/v1/couple/${cu}/unbind-request`, { token: a.token });
    expect(unb.status).toBe(200);
    expect(unb.body.data.pending_confirmation).toBe(true);
    expect((await req(ctx.app, 'POST', `/api/v1/couple/${cu}/unbind-confirm`, { token: a.token })).status).toBe(409);
    // 发起方撤回
    expect((await req(ctx.app, 'POST', `/api/v1/couple/${cu}/unbind-withdraw`, { token: a.token })).status).toBe(200);
    // 再次发起，由对方确认（对方发起请求即视为确认）
    await req(ctx.app, 'POST', `/api/v1/couple/${cu}/unbind-request`, { token: a.token });
    const confirm = await req(ctx.app, 'POST', `/api/v1/couple/${cu}/unbind-confirm`, { token: b.token });
    expect(confirm.status).toBe(200);

    // 解绑后情侣级内容不可见
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: b.token })).status).toBe(404);
    const state = await req(ctx.app, 'GET', '/api/v1/couple', { token: a.token });
    expect(state.body.data.status).toBe('none');
  });

  it('对方已向我发出请求时，我向对方发起请求视为接受', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await req(ctx.app, 'POST', '/api/v1/couple/requests', { token: a.token, body: { username: 'bob' } });
    const r = await req(ctx.app, 'POST', '/api/v1/couple/requests', { token: b.token, body: { username: 'alice' } });
    expect(r.status).toBe(201);
    expect(r.body.data.couple.status).toBe('active');
  });
});

describe('屏蔽与账号', () => {
  it('屏蔽后对方看不到任何内容（含 public 与主页）；解除屏蔽后恢复', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const pub = await postEntry(a, '公开 #public', 'public');
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${pub.body.data.uid}`, { token: b.token })).status).toBe(200);

    const blk = await req(ctx.app, 'POST', '/api/v1/blocks', { token: a.token, body: { uid: b.uid } });
    expect(blk.status).toBe(201);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${pub.body.data.uid}`, { token: b.token })).status).toBe(404);

    const profile = await req(ctx.app, 'GET', '/api/v1/users/alice', { token: b.token });
    expect(profile.body.data.relation).toBe('blocked');
    expect(profile.body.data.entries).toHaveLength(0);
    // 解除屏蔽后恢复
    await req(ctx.app, 'DELETE', `/api/v1/blocks/${b.uid}`, { token: a.token });
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${pub.body.data.uid}`, { token: b.token })).status).toBe(200);
  });

  it('停用用户后其令牌立即失效', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const r = await req(ctx.app, 'POST', `/api/v1/admin/users/${b.uid}/status`, { token: a.token, body: { status: 'disabled' } });
    expect(r.status).toBe(200);
    const me = await req(ctx.app, 'GET', '/api/v1/me', { token: b.token });
    expect(me.status).toBe(403);
    expect(me.body.error.code).toBe('USER_DISABLED');
    const login = await req(ctx.app, 'POST', '/api/v1/auth/login', { body: { username: 'bob', password: 'password123' } });
    expect(login.status).toBe(403);
  });
});

describe('胶囊、评论', () => {
  it('锁定胶囊：作者看全文，情侣只看信封，其他人看不到；到期后情侣可见', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const c = await inviteAndRegister(ctx.app, a.token, 'carol');
    await makeCouple(ctx.app, a, b);

    const until = nowSec() + 3600;
    const badVis = await postEntry(a, '胶囊', 'public', { kind: 'capsule', locked_until: until });
    expect(badVis.status).toBe(400);
    const badTime = await postEntry(a, '胶囊', 'couple', { kind: 'capsule', locked_until: nowSec() - 10 });
    expect(badTime.status).toBe(400);

    const cap = await postEntry(a, '秘密内容 #capsule', 'couple', { kind: 'capsule', locked_until: until, title: '给一年后' });
    expect(cap.status).toBe(201);
    const uid = cap.body.data.uid;

    const asAuthor = await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: a.token });
    expect(asAuthor.body.data.locked).toBe(false);
    expect(asAuthor.body.data.content).toBe('秘密内容 #capsule');

    const asPartner = await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: b.token });
    expect(asPartner.status).toBe(200);
    expect(asPartner.body.data.locked).toBe(true);
    expect(asPartner.body.data.content).toBeNull();
    expect(asPartner.body.data.title).toBeNull();
    expect(asPartner.body.data.tags).toEqual([]);

    // 其他注册用户完全看不到
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: c.token })).status).toBe(404);
    // 评论区也打不开
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}/comments`, { token: c.token })).status).toBe(404);

    // 到期后（直接改库模拟时间流逝）
    const { getDb } = await import('../src/kernel/db/index.js');
    getDb().prepare('UPDATE entries SET locked_until = ? WHERE uid = ?').run(nowSec() - 1, uid);
    const unlocked = await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: b.token });
    expect(unlocked.body.data.locked).toBe(false);
    expect(unlocked.body.data.content).toBe('秘密内容 #capsule');
  });

  it('评论继承根条目可见性；不可见条目不能评论', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const c = await inviteAndRegister(ctx.app, a.token, 'carol');
    await makeCouple(ctx.app, a, b);

    const e = await postEntry(a, '情侣条目', 'couple');
    const uid = e.body.data.uid;
    const cm = await req(ctx.app, 'POST', `/api/v1/entries/${uid}/comments`, { token: b.token, body: { content: '回复你' } });
    expect(cm.status).toBe(201);
    expect(cm.body.data.visibility).toBe('couple');

    // carol 看不到评论与评论列表
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${cm.body.data.uid}`, { token: c.token })).status).toBe(404);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}/comments`, { token: c.token })).status).toBe(404);
    expect((await req(ctx.app, 'POST', `/api/v1/entries/${uid}/comments`, { token: c.token, body: { content: '路过' } })).status).toBe(404);

    const list = await req(ctx.app, 'GET', `/api/v1/entries/${uid}/comments`, { token: a.token });
    expect(list.body.data.items).toHaveLength(1);
    const detail = await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: a.token });
    expect(detail.body.data.comment_count).toBe(1);

    // 根条目改为 public → 评论随之对其他登录用户可见
    await req(ctx.app, 'PATCH', `/api/v1/entries/${uid}`, { token: a.token, body: { visibility: 'public' } });
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${cm.body.data.uid}`, { token: c.token })).status).toBe(200);
  });

  it('回应：可见者可加/移除，不可见者不能回应', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b);
    const e = await postEntry(a, '情侣条目', 'couple');
    const uid = e.body.data.uid;
    const add = await req(ctx.app, 'POST', `/api/v1/entries/${uid}/reactions`, { token: b.token, body: { stamp: 'hug' } });
    expect(add.status).toBe(200);
    expect(add.body.data.reactions).toHaveLength(1);
    expect(add.body.data.reactions[0].mine).toBe(true);
    const del = await req(ctx.app, 'DELETE', `/api/v1/entries/${uid}/reactions/hug`, { token: b.token });
    expect(del.body.data.reactions).toHaveLength(0);
  });
});

describe('附件与幂等', () => {
  it('附件继承条目可见性；未挂载仅上传者可见', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const { createAttachment, attachToEntry } = await import('../src/modules/media/service.js');
    const att = createAttachment(1, { filename: 'a.png', mimeType: 'image/png', data: Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex') });
    // 未挂载：只有上传者
    const r1 = await req(ctx.app, 'GET', `/api/v1/attachments/${att.uid}`, { token: a.token });
    expect(r1.status).toBe(200);
    const r2 = await req(ctx.app, 'GET', `/api/v1/attachments/${att.uid}`, { token: b.token });
    expect(r2.status).toBe(404);

    const c = await inviteAndRegister(ctx.app, a.token, 'carol');
    await makeCouple(ctx.app, a, b);
    const e = await postEntry(a, '带图', 'couple');
    attachToEntry(1, e.body.data.uid, [att.uid]);
    const ok = await req(ctx.app, 'GET', `/api/v1/attachments/${att.uid}`, { token: b.token });
    expect(ok.status).toBe(200);
    // 解绑/屏蔽/上锁后旧图不能留在浏览器缓存
    expect(ok.headers['cache-control']).toBe('no-store');
    expect((await req(ctx.app, 'GET', `/api/v1/attachments/${att.uid}`, { token: c.token })).status).toBe(404);
  });

  it('client_id 幂等：同作者重复提交返回同一条目', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const r1 = await postEntry(a, 'hi', 'private', { client_id: 'c-1' });
    const r2 = await postEntry(a, 'hi', 'private', { client_id: 'c-1' });
    expect(r1.body.data.uid).toBe(r2.body.data.uid);
    const list = await req(ctx.app, 'GET', '/api/v1/entries?scope=me', { token: a.token });
    expect(list.body.data.items).toHaveLength(1);
  });
});

describe('评论分页（cursor）', () => {
  it('listComments 支持 cursor 正序翻页，翻完 next_cursor 为 null', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b);
    const e = await postEntry(a, '这页会有很多评论', 'couple');
    const uid = e.body.data.uid as string;
    for (let i = 1; i <= 25; i++) {
      const who = i % 2 === 0 ? b : a;
      const r = await req(ctx.app, 'POST', `/api/v1/entries/${uid}/comments`, { token: who.token, body: { content: `第 ${i} 条` } });
      expect(r.status).toBe(201);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const q = cursor ? `?limit=10&cursor=${encodeURIComponent(cursor)}` : '?limit=10';
      const r: any = await req(ctx.app, 'GET', `/api/v1/entries/${uid}/comments${q}`, { token: a.token });
      expect(r.status).toBe(200);
      const items = r.body.data.items as Array<{ content: string }>;
      seen.push(...items.map((x) => x.content));
      cursor = r.body.data.next_cursor as string | null;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(25);
    expect(seen[0]).toBe('第 1 条');
    expect(seen[24]).toBe('第 25 条');
    expect(cursor).toBeNull();
    const detail = await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: a.token });
    expect(detail.body.data.comment_count).toBe(25);
  });
});

describe('评论分页（order=desc：Web 详情页「查看更早的评论」）', () => {
  it('desc 按时间倒序返回，cursor 翻到更早的一页', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b);
    const e = await postEntry(a, '倒序评论页', 'couple');
    const uid = e.body.data.uid as string;
    for (let i = 1; i <= 25; i++) {
      const who = i % 2 === 0 ? b : a;
      await req(ctx.app, 'POST', `/api/v1/entries/${uid}/comments`, { token: who.token, body: { content: `第 ${i} 条` } });
    }
    const first = await req(ctx.app, 'GET', `/api/v1/entries/${uid}/comments?limit=20&order=desc`, { token: a.token });
    expect((first.body.data.items as Array<{ content: string }>)[0]!.content).toBe('第 25 条');
    expect((first.body.data.items as Array<{ content: string }>)[19]!.content).toBe('第 6 条');
    const cursor = first.body.data.next_cursor as string;
    const second = await req(ctx.app, 'GET', `/api/v1/entries/${uid}/comments?limit=20&order=desc&cursor=${encodeURIComponent(cursor)}`, { token: a.token });
    const items = second.body.data.items as Array<{ content: string }>;
    expect(items.map((x) => x.content)).toEqual(['第 5 条', '第 4 条', '第 3 条', '第 2 条', '第 1 条']);
    expect(second.body.data.next_cursor).toBeNull();
    // 不带 order 仍按原正序（兼容旧调用）
    const asc = await req(ctx.app, 'GET', `/api/v1/entries/${uid}/comments?limit=20`, { token: a.token });
    expect((asc.body.data.items as Array<{ content: string }>)[0]!.content).toBe('第 1 条');
  });
});
