import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, req, setupAdmin, type TestCtx } from './helpers.js';
import { getDb } from '../src/kernel/db/index.js';
import { purgeOrphanAttachments } from '../src/modules/media/service.js';

function multipart(filename: string, data: Buffer, type = 'image/png') {
  const boundary = '----union' + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, data, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

describe('附件幂等与孤儿清理、单人模式偏好', () => {
  let ctx: TestCtx;
  let app: FastifyInstance;
  let token: string;
  beforeAll(async () => {
    ctx = await makeApp();
    app = ctx.app;
    token = (await setupAdmin(app)).token;
  });
  afterAll(async () => ctx.close());

  async function upload(clientId?: string) {
    const m = multipart('a.png', Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'));
    const url = clientId ? `/api/v1/attachments?client_id=${clientId}` : '/api/v1/attachments';
    const res = await app.inject({
      method: 'POST',
      url,
      payload: m.payload,
      headers: { authorization: `Bearer ${token}`, 'content-type': m.contentType },
    });
    return res;
  }

  it('附件上传按 client_id 幂等：重传返回同一个附件', async () => {
    const a = await upload('img-1');
    const b = await upload('img-1');
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.json().data.uid).toBe(a.json().data.uid);
    const c = await upload('img-2');
    expect(c.json().data.uid).not.toBe(a.json().data.uid);
    const n = getDb().prepare("SELECT COUNT(*) AS n FROM attachments WHERE client_id = 'img-1'").get() as { n: number };
    expect(n.n).toBe(1);
  });

  it('孤儿附件：超过时限且未被引用的会被清理，挂到条目上的保留', async () => {
    const orphan = (await upload()).json().data.uid as string;
    const kept = (await upload()).json().data.uid as string;
    const post = await req(app, 'POST', '/api/v1/entries', {
      token,
      body: { content: '', visibility: 'private', attachment_uids: [kept] },
    });
    expect(post.status).toBe(201);
    getDb().prepare('UPDATE attachments SET created_at = created_at - 90000').run();
    const removed = purgeOrphanAttachments();
    expect(removed).toBeGreaterThanOrEqual(1);
    const left = getDb().prepare('SELECT uid FROM attachments WHERE uid IN (?, ?)').all(orphan, kept) as { uid: string }[];
    expect(left.map((r) => r.uid)).toEqual([kept]);
  });

  it('单人模式偏好 solo_mode 存在服务端', async () => {
    const before = await req(app, 'GET', '/api/v1/me', { token });
    expect(before.body.data.solo_mode).toBe(false);
    const patched = await req(app, 'PATCH', '/api/v1/me', { token, body: { solo_mode: true } });
    expect(patched.status).toBe(200);
    const after = await req(app, 'GET', '/api/v1/me', { token });
    expect(after.body.data.solo_mode).toBe(true);
  });

  it('附件读取支持 Range 206 流式分片，/health 返回 200', async () => {
    const up = await upload('range-test');
    expect(up.statusCode).toBe(201);
    const uid = up.json().data.uid as string;
    const post = await req(app, 'POST', '/api/v1/entries', {
      token,
      body: { content: 'range test', visibility: 'private', attachment_uids: [uid] },
    });
    expect(post.status).toBe(201);

    const partial = await app.inject({
      method: 'GET',
      url: `/api/v1/attachments/${uid}`,
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-3' },
    });
    expect(partial.statusCode).toBe(206);
    expect(partial.headers['accept-ranges']).toBe('bytes');
    expect(partial.headers['content-range']).toMatch(/^bytes 0-3\/\d+$/);
    expect(partial.rawPayload.length).toBe(4);
    expect(partial.rawPayload.equals(Buffer.from('89504e47', 'hex'))).toBe(true);

    const invalid = await app.inject({
      method: 'GET',
      url: `/api/v1/attachments/${uid}`,
      headers: { authorization: `Bearer ${token}`, range: 'bytes=99999-100000' },
    });
    expect(invalid.statusCode).toBe(416);

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().data.status).toBe('ok');
  });
});
