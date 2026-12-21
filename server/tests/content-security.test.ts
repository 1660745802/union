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
});
