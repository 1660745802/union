import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';
import { afterCommit, getDb, tx } from '../src/kernel/db/index.js';
import { setNotifySender, type PushMessage } from '../src/modules/notify/service.js';
import { createEntry } from '../src/modules/entries/service.js';

const sent: PushMessage[] = [];
const flush = () => new Promise((r) => setTimeout(r, 20));

describe('条目创建：附件与通知同一个原子接口', () => {
  let ctx: TestCtx;
  let alice: TestUser;
  let bob: TestUser;

  async function upload(token: string): Promise<string> {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const boundary = '----unionatomic';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode).toBe(201);
    return res.json().data.uid as string;
  }

  beforeAll(async () => {
    setNotifySender(async (m) => {
      sent.push(m);
    });
    ctx = await makeApp();
    alice = await setupAdmin(ctx.app, 'alice');
    bob = await inviteAndRegister(ctx.app, alice.token, 'bob');
    await makeCouple(ctx.app, alice, bob, '2024-01-01');
  });
  afterEach(() => {
    sent.length = 0;
  });
  afterAll(async () => {
    setNotifySender(null);
    await ctx.close();
  });

  it('afterCommit：事务提交后才执行，回滚则丢弃', () => {
    const ran: string[] = [];
    expect(() =>
      tx(() => {
        afterCommit(() => ran.push('rolled-back'));
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(ran).toEqual([]);
    tx(() => {
      afterCommit(() => ran.push('committed'));
    });
    expect(ran).toEqual(['committed']);
  });

  it('附件不存在 → 条目一起回滚，也不推伴侣', async () => {
    const before = (getDb().prepare("SELECT COUNT(*) AS n FROM entries WHERE content = '带坏附件的页'").get() as { n: number }).n;
    const res = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: alice.token,
      body: { content: '带坏附件的页', visibility: 'couple', attachment_uids: ['no-such-attachment'] },
    });
    expect(res.status).toBe(404);
    const after = (getDb().prepare("SELECT COUNT(*) AS n FROM entries WHERE content = '带坏附件的页'").get() as { n: number }).n;
    expect(after).toBe(before);
    await flush();
    expect(sent).toHaveLength(0);
  });

  it('附件已属于其他条目 → 新条目回滚（不再留下无附件的孤儿条目）', async () => {
    const uid = await upload(alice.token);
    const first = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: alice.token,
      body: { content: '第一页', visibility: 'couple', attachment_uids: [uid] },
    });
    expect(first.status).toBe(201);
    const second = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: alice.token,
      body: { content: '第二页', visibility: 'couple', attachment_uids: [uid] },
    });
    expect(second.status).toBe(409);
    const n = (
      getDb().prepare("SELECT COUNT(*) AS n FROM entries WHERE content = '第二页' AND deleted_at IS NULL").get() as { n: number }
    ).n;
    expect(n).toBe(0);
  });

  it('创建成功：附件与条目同事务落定，响应里已带附件，伴侣只收到一次推送', async () => {
    sent.length = 0;
    const uid = await upload(alice.token);
    const res = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: alice.token,
      body: { content: '照片和文字一起发', visibility: 'couple', attachment_uids: [uid] },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.attachments.map((a: { uid: string }) => a.uid)).toEqual([uid]);
    const row = getDb().prepare('SELECT entry_uid FROM attachments WHERE uid = ?').get(uid) as { entry_uid: string | null };
    expect(row.entry_uid).toBe(res.body.data.uid);
    await flush();
    expect(sent).toHaveLength(1);
  });

  it('client_id 重放不重复推送，也不重复挂载', async () => {
    sent.length = 0;
    const uid = await upload(alice.token);
    const body = { content: '离线草稿', visibility: 'couple', client_id: 'atomic-replay-1', attachment_uids: [uid] };
    const r1 = await req(ctx.app, 'POST', '/api/v1/entries', { token: alice.token, body });
    const r2 = await req(ctx.app, 'POST', '/api/v1/entries', { token: alice.token, body });
    expect(r1.body.data.uid).toBe(r2.body.data.uid);
    expect(r2.body.data.attachments.map((a: { uid: string }) => a.uid)).toEqual([uid]);
    await flush();
    expect(sent).toHaveLength(1);
  });

  it('系统生成的仪式条目不推伴侣', async () => {
    sent.length = 0;
    const aliceId = (getDb().prepare('SELECT id FROM users WHERE username = ?').get('alice') as { id: number }).id;
    createEntry(aliceId, {
      kind: 'wish_done',
      title: '一起看海',
      content: '✅ 一起完成：一起看海',
      visibility: 'couple',
      source: 'system',
    });
    await flush();
    expect(sent).toHaveLength(0);
  });
});
