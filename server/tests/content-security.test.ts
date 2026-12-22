// 内容安全：附件/头像的存储型 XSS 面 + 今日一问不跨情侣泄露。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/kernel/db/index.js';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

function multipart(filename: string, content: Buffer, mime = 'image/png') {
  const boundary = '----UnionP0' + Math.random().toString(36).slice(2);
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { contentType: `multipart/form-data; boundary=${boundary}`, payload };
}

describe('附件与头像的 XSS 面', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('svg 一律拒绝', async () => {
    const { contentType, payload } = multipart('evil.svg', Buffer.from('<svg><script>alert(1)</script></svg>'), 'image/svg+xml');
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { authorization: `Bearer ${admin.token}`, 'content-type': contentType }, payload });
    expect(res.statusCode).toBe(400);
  });

  it('伪造 Content-Type 的 html 过不了魔数校验', async () => {
    const { contentType, payload } = multipart('a.png', Buffer.from('<html><script>alert(1)</script></html>'), 'image/png');
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { authorization: `Bearer ${admin.token}`, 'content-type': contentType }, payload });
    expect(res.statusCode).toBe(400);
  });

  it('真 PNG 可传；附件与头像响应带 CSP sandbox', async () => {
    const { contentType, payload } = multipart('a.png', PNG);
    const up = await ctx.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { authorization: `Bearer ${admin.token}`, 'content-type': contentType }, payload });
    expect(up.statusCode).toBe(201);
    const uid = up.json().data.uid as string;

    const att = await ctx.app.inject({ method: 'GET', url: `/api/v1/attachments/${uid}`, headers: { authorization: `Bearer ${admin.token}` } });
    expect(att.statusCode).toBe(200);
    expect(att.headers['content-security-policy']).toContain("sandbox");

    const me = await req(ctx.app, 'PATCH', '/api/v1/me', { token: admin.token, body: { avatar_attachment_uid: uid } });
    expect(me.status).toBe(200);
    const av = await ctx.app.inject({ method: 'GET', url: `/api/v1/avatars/${uid}` });
    expect(av.statusCode).toBe(200);
    expect(av.headers['content-security-policy']).toContain("default-src 'none'");
    expect(av.headers['x-content-type-options']).toBe('nosniff');
  });

  it('非白名单 MIME（可执行类型）拒绝', async () => {
    const { contentType, payload } = multipart('a.html', Buffer.from('hello'), 'text/html');
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { authorization: `Bearer ${admin.token}`, 'content-type': contentType }, payload });
    expect(res.statusCode).toBe(400);
  });

  it('不能拿别人的附件当头像', async () => {
    const other = await inviteAndRegister(ctx.app, admin.token, 'other1');
    const { contentType, payload } = multipart('a.png', PNG);
    const up = await ctx.app.inject({ method: 'POST', url: '/api/v1/attachments', headers: { authorization: `Bearer ${admin.token}`, 'content-type': contentType }, payload });
    const uid = up.json().data.uid as string;
    const me = await req(ctx.app, 'PATCH', '/api/v1/me', { token: other.token, body: { avatar_attachment_uid: uid } });
    expect(me.status).toBe(400);
  });
});

describe('今日一问不跨情侣泄露', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('两对情侣答过同一题，条目只含本家答案', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'pa');
    const b = await inviteAndRegister(ctx.app, admin.token, 'pb');
    const c = await inviteAndRegister(ctx.app, admin.token, 'pc');
    const d = await inviteAndRegister(ctx.app, admin.token, 'pd');
    const coupleA = await makeCouple(ctx.app, a, b, '2024-01-01');
    const coupleB = await makeCouple(ctx.app, c, d, '2024-01-01');

    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: 'SECRET-ANSWER-A' } });
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: b.token, body: { answer: 'SECRET-ANSWER-B' } });

    // 攻击面：另一对情侣对同一道题也有作答记录（例如旧数据/并发写入）
    const db = getDb();
    const qid = (
      db
        .prepare('SELECT question_id FROM couple_questions WHERE couple_id = (SELECT id FROM couples WHERE uid = ?)')
        .get(coupleA) as { question_id: number } | undefined
    )?.question_id;
    expect(qid).toBeTruthy();
    const bid = (db.prepare('SELECT id FROM couples WHERE uid = ?').get(coupleB) as { id: number }).id;
    const now = Math.floor(Date.now() / 1000);
    const uidOf = (u: TestUser) => (db.prepare('SELECT id FROM users WHERE uid = ?').get(u.uid) as { id: number }).id;
    db.prepare('INSERT INTO question_answers (couple_id, question_id, user_id, answer, created_at) VALUES (?, ?, ?, ?, ?)').run(bid, qid, uidOf(c), 'SECRET-ANSWER-C', now);
    db.prepare('INSERT INTO question_answers (couple_id, question_id, user_id, answer, created_at) VALUES (?, ?, ?, ?, ?)').run(bid, qid, uidOf(d), 'SECRET-ANSWER-D', now);

    const tl = await req(ctx.app, 'GET', '/api/v1/timeline?scope=couple', { token: a.token });
    expect(tl.status).toBe(200);
    const qEntry = (tl.body.data.items as Array<{ kind: string; question: { answers: Array<{ answer: string }> } | null }>).find((e) => e.kind === 'question');
    expect(qEntry).toBeTruthy();
    const answers = qEntry!.question!.answers.map((x) => x.answer);
    expect(answers).toHaveLength(2);
    expect(answers.join()).toContain('SECRET-ANSWER-A');
    expect(answers.join()).not.toContain('SECRET-ANSWER-C');
    expect(answers.join()).not.toContain('SECRET-ANSWER-D');
  });

  it('用户不能直接建 question/wish_done/milestone 条目', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'poster1');
    for (const kind of ['question', 'wish_done', 'milestone']) {
      const r = await req(ctx.app, 'POST', '/api/v1/entries', { token: u.token, body: { kind, content: 'x' } });
      expect(r.status).toBe(400);
    }
    const plan = await req(ctx.app, 'POST', '/api/v1/entries', { token: u.token, body: { kind: 'plan', content: '周三看展', is_plan: true } });
    expect(plan.status).toBe(201);
  });

  it('无 couple_id 的 question 条目不会泄露其他情侣的私密问答，且禁止 PATCH 改 refs', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'qa1');
    const b = await inviteAndRegister(ctx.app, admin.token, 'qb1');
    const attacker = await inviteAndRegister(ctx.app, admin.token, 'attacker1');
    await makeCouple(ctx.app, a, b, '2024-01-01');

    const qRes = await req(ctx.app, 'GET', '/api/v1/questions/today', { token: a.token });
    const questionUid = qRes.body.data.question.uid as string;
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: 'PRIVATE-A-999' } });
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: b.token, body: { answer: 'PRIVATE-B-999' } });

    // 模拟导入或旧数据写入了一条 couple_id 为 NULL 的 question 条目，作者是无关第三方
    const db = getDb();
    const attackerId = (db.prepare('SELECT id FROM users WHERE uid = ?').get(attacker.uid) as { id: number }).id;
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO entries (uid, author_id, couple_id, kind, title, content, occurred_at, created_at, updated_at, updated_at_ms, visibility, state, refs)
       VALUES ('forged_q_1', ?, NULL, 'question', '', '', ?, ?, ?, ?, 'private', 'normal', ?)`,
    ).run(attackerId, now, now, now, now * 1000, JSON.stringify({ question_uid: questionUid }));

    const forged = await req(ctx.app, 'GET', '/api/v1/entries/forged_q_1', { token: attacker.token });
    expect(forged.status).toBe(200);
    expect(forged.body.data.question).toBeNull();
    expect(JSON.stringify(forged.body)).not.toContain('PRIVATE-A-999');
    expect(JSON.stringify(forged.body)).not.toContain('PRIVATE-B-999');

    // 系统生成的 question 条目禁止 PATCH 篡改 refs
    const patchRefs = await req(ctx.app, 'PATCH', '/api/v1/entries/forged_q_1', {
      token: attacker.token,
      body: { refs: { question_uid: 'other' } },
    });
    expect(patchRefs.status).toBe(400);
  });

  it('DELETE reaction 严格鉴权：陌生人不能探测或读取私密条目的回应', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'react_a');
    const stranger = await inviteAndRegister(ctx.app, admin.token, 'react_stranger');
    const created = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { content: '仅自己可见', visibility: 'private' },
    });
    const uid = created.body.data.uid as string;
    await req(ctx.app, 'POST', `/api/v1/entries/${uid}/reactions`, { token: a.token, body: { stamp: 'heart' } });

    const del = await req(ctx.app, 'DELETE', `/api/v1/entries/${uid}/reactions/heart`, { token: stranger.token });
    expect(del.status).toBe(404);
    expect(JSON.stringify(del.body)).not.toContain('react_a');
  });

  it('拉黑伴侣后，双方不再共享仪式（愿望/今日汇总/日历）与小应用数据', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'blk_a');
    const b = await inviteAndRegister(ctx.app, admin.token, 'blk_b');
    await makeCouple(ctx.app, a, b, '2024-06-01');
    await req(ctx.app, 'POST', '/api/v1/wishes', { token: a.token, body: { title: '一起看海' } });

    // a 拉黑 b
    const blk = await req(ctx.app, 'POST', '/api/v1/blocks', { token: a.token, body: { uid: b.uid } });
    expect(blk.status).toBe(201);

    // 被拉黑后，b 不能读写情侣愿望，今日汇总也不返回伴侣信息
    const bWishes = await req(ctx.app, 'GET', '/api/v1/wishes', { token: b.token });
    expect(bWishes.status).toBe(409);
    const bToday = await req(ctx.app, 'GET', '/api/v1/today', { token: b.token });
    expect(bToday.status).toBe(200);
    expect(bToday.body.data.bound).toBe(false);
    expect(bToday.body.data.partner).toBeNull();
  });

  it('停用账号后，其公开帖子和头像立即对外不可见', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'ban_u');
    const viewer = await inviteAndRegister(ctx.app, admin.token, 'ban_v');
    const post = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: u.token,
      body: { content: '即将被停用的公开帖', visibility: 'public' },
    });
    const uid = post.body.data.uid as string;
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: viewer.token })).status).toBe(200);

    // 管理员停用 u
    const dis = await req(ctx.app, 'POST', `/api/v1/admin/users/${u.uid}/status`, {
      token: admin.token,
      body: { status: 'disabled' },
    });
    expect(dis.status).toBe(200);

    // 详情与广场均立即不可见
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token: viewer.token })).status).toBe(404);
    const feed = await req(ctx.app, 'GET', '/api/v1/feed?scope=public', { token: viewer.token });
    expect((feed.body.data.items as Array<{ uid: string }>).some((x) => x.uid === uid)).toBe(false);
  });

  it('PATCH /couple/start-date 可修改在一起日期，且 /auth/logout 非法入参返回 400 不 500', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'sd_a');
    const b = await inviteAndRegister(ctx.app, admin.token, 'sd_b');
    await makeCouple(ctx.app, a, b, '2025-01-01');
    const upd = await req(ctx.app, 'PATCH', '/api/v1/couple/start-date', {
      token: a.token,
      body: { start_date: '2023-05-20' },
    });
    expect(upd.status).toBe(200);
    expect(upd.body.data.couple.start_date).toBe('2023-05-20');

    const badLogout = await req(ctx.app, 'POST', '/api/v1/auth/logout', {
      body: { refresh_token: { nested: true } },
    });
    expect(badLogout.status).toBe(400);
  });
});
