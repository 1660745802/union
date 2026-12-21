import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import yauzl from 'yauzl';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inviteAndRegister, makeApp, makeCouple, req, setupAdmin, type TestCtx, type TestUser } from './helpers.js';
import { nowSec } from '../src/kernel/clock.js';
import { resetExportRateLimitForTest } from '../src/modules/export/service.js';

function multipart(filename: string, content: Buffer, mime = 'image/png') {
  const boundary = '----UnionAdminVis' + Math.random().toString(36).slice(2);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { contentType: `multipart/form-data; boundary=${boundary}`, payload };
}

async function uploadAttachment(app: FastifyInstance, token: string, filename: string, data: Buffer): Promise<string> {
  const m = multipart(filename, data);
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/attachments',
    headers: { authorization: `Bearer ${token}`, 'content-type': m.contentType },
    payload: m.payload,
  });
  if (res.statusCode !== 201) throw new Error(`upload failed: ${res.statusCode} ${res.body}`);
  return res.json().data.uid as string;
}

async function readZipMap(buf: Buffer): Promise<Map<string, Buffer>> {
  const tmp = path.join(os.tmpdir(), `union-admin-vis-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`);
  fs.writeFileSync(tmp, buf);
  try {
    return await new Promise<Map<string, Buffer>>((resolve, reject) => {
      const out = new Map<string, Buffer>();
      yauzl.open(tmp, { lazyEntries: true }, (err, zip) => {
        if (err || !zip) return reject(err ?? new Error('open failed'));
        zip.readEntry();
        zip.on('entry', (entry) => {
          if (entry.fileName.endsWith('/')) {
            zip.readEntry();
            return;
          }
          zip.openReadStream(entry, (e2, stream) => {
            if (e2 || !stream) return reject(e2 ?? new Error('stream failed'));
            const chunks: Buffer[] = [];
            stream.on('data', (c: Buffer) => chunks.push(c));
            stream.on('end', () => {
              out.set(entry.fileName, Buffer.concat(chunks));
              zip.readEntry();
            });
          });
        });
        zip.on('end', () => resolve(out));
        zip.on('error', reject);
      });
    });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const SECRET_MARKERS = {
  privateTitle: 'ADMIN_LEAK_PRIVATE_TITLE_9482',
  privateBody: 'ADMIN_LEAK_PRIVATE_BODY_9482',
  coupleTitle: 'ADMIN_LEAK_COUPLE_TITLE_9482',
  coupleBody: 'ADMIN_LEAK_COUPLE_BODY_9482',
  capsuleBody: 'ADMIN_LEAK_CAPSULE_BODY_9482',
  privateComment: 'ADMIN_LEAK_PRIVATE_COMMENT_9482',
  coupleComment: 'ADMIN_LEAK_COUPLE_COMMENT_9482',
};

const ALL_MARKERS = Object.values(SECRET_MARKERS);

function assertNoLeaks(text: string) {
  for (const marker of ALL_MARKERS) {
    expect(text).not.toContain(marker);
  }
}

describe('管理员可见性边界回归（ARCHITECTURE §2.5 / REQUIREMENTS §7 管理员行）', () => {
  let ctx: TestCtx;
  let app: FastifyInstance;
  let admin: TestUser; // 非作者、非情侣的系统管理员
  let author: TestUser;
  let partner: TestUser;
  let other: TestUser;

  const entryUids: Record<'private' | 'couple' | 'capsule', string> = {} as any;
  const commentUids: Record<'private' | 'couple', string> = {} as any;
  const attUids: Record<'private' | 'couple' | 'unattached', string> = {} as any;

  beforeAll(async () => {
    ctx = await makeApp();
    app = ctx.app;

    admin = await setupAdmin(app, 'rootadmin');
    author = await inviteAndRegister(app, admin.token, 'alice', '小鱼');
    partner = await inviteAndRegister(app, admin.token, 'bob', '阿哲');
    other = await inviteAndRegister(app, admin.token, 'carol', '其他人');

    await makeCouple(app, author, partner, '2025-01-01');

    const meAdmin = await req(app, 'GET', '/api/v1/me', { token: admin.token });
    expect(meAdmin.status).toBe(200);
    expect(meAdmin.body.data.role).toBe('admin');

    // 分别上传 private/couple 挂条附件与未挂载私密草稿附件
    attUids.private = await uploadAttachment(app, author.token, 'priv.png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
    attUids.couple = await uploadAttachment(app, author.token, 'couple.png', Buffer.from('89504e470d0a1a0a0000000d49484453', 'hex'));
    attUids.unattached = await uploadAttachment(app, author.token, 'draft.png', Buffer.from('89504e470d0a1a0a0000000d49484455', 'hex'));

    // 创建 private / couple 两种不可被管理员查看的条目
    const rPriv = await req(app, 'POST', '/api/v1/entries', {
      token: author.token,
      body: {
        kind: 'memo',
        visibility: 'private',
        title: SECRET_MARKERS.privateTitle,
        content: SECRET_MARKERS.privateBody,
        attachment_uids: [attUids.private],
      },
    });
    expect(rPriv.status).toBe(201);
    entryUids.private = rPriv.body.data.uid;

    const rCouple = await req(app, 'POST', '/api/v1/entries', {
      token: author.token,
      body: {
        kind: 'memo',
        visibility: 'couple',
        title: SECRET_MARKERS.coupleTitle,
        content: SECRET_MARKERS.coupleBody,
        attachment_uids: [attUids.couple],
      },
    });
    expect(rCouple.status).toBe(201);
    entryUids.couple = rCouple.body.data.uid;

    const rCapsule = await req(app, 'POST', '/api/v1/entries', {
      token: author.token,
      body: {
        kind: 'capsule',
        visibility: 'couple',
        content: SECRET_MARKERS.capsuleBody,
        locked_until: nowSec() + 86400,
      },
    });
    expect(rCapsule.status).toBe(201);
    entryUids.capsule = rCapsule.body.data.uid;

    // 在三条目下写评论
    for (const [key, text] of [
      ['private', SECRET_MARKERS.privateComment],
      ['couple', SECRET_MARKERS.coupleComment],
    ] as const) {
      const c = await req(app, 'POST', `/api/v1/entries/${entryUids[key]}/comments`, {
        token: author.token,
        body: { content: text },
      });
      expect(c.status).toBe(201);
      commentUids[key] = c.body.data.uid;
    }
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('管理员（非作者、非情侣）直接读取他人 private/couple/胶囊条目均返回 404', async () => {
    for (const key of ['private', 'couple', 'capsule'] as const) {
      const res = await req(app, 'GET', `/api/v1/entries/${entryUids[key]}`, { token: admin.token });
      expect(res.status).toBe(404);
      assertNoLeaks(JSON.stringify(res.body));
    }
    // 通过评论 UID 直接访问也返回 404
    for (const key of ['private', 'couple'] as const) {
      const res = await req(app, 'GET', `/api/v1/entries/${commentUids[key]}`, { token: admin.token });
      expect(res.status).toBe(404);
      assertNoLeaks(JSON.stringify(res.body));
    }
    // 对照：作者与伴侣/好友本人仍能正常查看对应条目
    expect((await req(app, 'GET', `/api/v1/entries/${entryUids.private}`, { token: author.token })).status).toBe(200);
    expect((await req(app, 'GET', `/api/v1/entries/${entryUids.couple}`, { token: partner.token })).status).toBe(200);
    // 其他注册用户同样看不到 private / couple
    expect((await req(app, 'GET', `/api/v1/entries/${entryUids.couple}`, { token: other.token })).status).toBe(404);
  });

  it('管理员修改/删除/置顶/评论/盖章他人不可见条目均被拒绝且不泄露正文', async () => {
    for (const key of ['private', 'couple'] as const) {
      const uid = entryUids[key];
      const patch = await req(app, 'PATCH', `/api/v1/entries/${uid}`, {
        token: admin.token,
        body: { content: 'tampered' },
      });
      expect([403, 404]).toContain(patch.status);
      assertNoLeaks(JSON.stringify(patch.body));

      const pin = await req(app, 'POST', `/api/v1/entries/${uid}/pin`, {
        token: admin.token,
        body: { pinned: true },
      });
      expect([403, 404]).toContain(pin.status);

      const react = await req(app, 'POST', `/api/v1/entries/${uid}/reactions`, {
        token: admin.token,
        body: { stamp: '❤️' },
      });
      expect([403, 404]).toContain(react.status);

      const del = await req(app, 'DELETE', `/api/v1/entries/${uid}`, { token: admin.token });
      expect([403, 404]).toContain(del.status);
    }
  });

  it('管理员读取他人 private/couple/未挂载附件均返回 404，且无权删除', async () => {
    for (const key of ['private', 'couple', 'unattached'] as const) {
      const uid = attUids[key];
      const getRes = await app.inject({
        method: 'GET',
        url: `/api/v1/attachments/${uid}`,
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(getRes.statusCode).toBe(404);

      const delRes = await req(app, 'DELETE', `/api/v1/attachments/${uid}`, { token: admin.token });
      expect([403, 404]).toContain(delRes.status);
    }
    // 对照：作者本人可正常读取自己上传的附件
    const authorGet = await app.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attUids.private}`,
      headers: { authorization: `Bearer ${author.token}` },
    });
    expect(authorGet.statusCode).toBe(200);
  });

  it('管理员读取他人 private/couple 条目的评论列表均返回 404', async () => {
    for (const key of ['private', 'couple'] as const) {
      const res = await req(app, 'GET', `/api/v1/entries/${entryUids[key]}/comments`, { token: admin.token });
      expect(res.status).toBe(404);
      assertNoLeaks(JSON.stringify(res.body));
    }
  });

  it('管理员的时间线、我的/我们的列表、动态流、回收站均不包含他人不可见条目或正文', async () => {
    const forbiddenUids = new Set([
      ...Object.values(entryUids),
      ...Object.values(commentUids),
    ]);

    for (const url of [
      '/api/v1/timeline',
      '/api/v1/entries?scope=me',
      '/api/v1/entries?scope=couple',
      '/api/v1/feed',
      '/api/v1/trash',
    ]) {
      const res = await req(app, 'GET', url, { token: admin.token });
      expect(res.status).toBe(200);
      const raw = JSON.stringify(res.body);
      assertNoLeaks(raw);
      const uids = (res.body.data.items ?? []).map((i: any) => i.uid);
      for (const uid of uids) expect(forbiddenUids.has(uid)).toBe(false);
    }
  });

  it('管理员搜索他人 private/couple 条目与评论关键词返回空结果', async () => {
    for (const marker of ALL_MARKERS) {
      const res = await req(app, 'GET', `/api/v1/search?q=${encodeURIComponent(marker)}`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data.items).toEqual([]);
      assertNoLeaks(JSON.stringify(res.body));
    }
  });

  it('管理员 sync/changes 与 sync/snapshot 均不包含他人 private/couple 条目、评论与附件', async () => {
    const forbiddenUids = new Set([
      ...Object.values(entryUids),
      ...Object.values(commentUids),
      ...Object.values(attUids),
    ]);

    const changes = await req(app, 'GET', '/api/v1/sync/changes?since=0', { token: admin.token });
    expect(changes.status).toBe(200);
    assertNoLeaks(JSON.stringify(changes.body));
    for (const ch of changes.body.data.changes as Array<{ entity_uid: string; author_id: number | null }>) {
      expect(forbiddenUids.has(ch.entity_uid)).toBe(false);
    }

    const snap = await req(app, 'GET', '/api/v1/sync/snapshot', { token: admin.token });
    expect(snap.status).toBe(200);
    assertNoLeaks(JSON.stringify(snap.body));
    for (const row of snap.body.data.entries as Array<{ uid: string }>) {
      expect(forbiddenUids.has(row.uid)).toBe(false);
    }
  });

  it('管理员数据导出（GET /api/v1/export）只含本人数据，绝不含他人 private/couple 条目、评论或附件', async () => {
    resetExportRateLimitForTest();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/export',
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(res.statusCode).toBe(200);
    const zipMap = await readZipMap(res.rawPayload);
    expect(zipMap.has('manifest.json')).toBe(true);
    expect(zipMap.has('entries.json')).toBe(true);
    const manifest = JSON.parse(zipMap.get('manifest.json')!.toString('utf8'));
    expect(manifest.username).toBe(admin.username);
    expect(manifest.entry_count).toBe(0);
    expect(manifest.comment_count).toBe(0);
    expect(manifest.attachment_count).toBe(0);
    const entries = JSON.parse(zipMap.get('entries.json')!.toString('utf8'));
    expect(entries.entries).toEqual([]);
    expect(entries.comments).toEqual([]);
    expect([...zipMap.keys()].filter((k) => k.startsWith('attachments/'))).toEqual([]);

    for (const [name, buf] of zipMap.entries()) {
      if (name.endsWith('.json')) assertNoLeaks(buf.toString('utf8'));
      expect(name).not.toMatch(new RegExp(attUids.private));
      expect(name).not.toMatch(new RegExp(attUids.couple));
    }
  });

  it('管理员后台列表接口（/admin/users、/admin/invites）只返回元数据（无正文、无口令哈希）', async () => {
    const usersRes = await req(app, 'GET', '/api/v1/admin/users', { token: admin.token });
    expect(usersRes.status).toBe(200);
    const usersRaw = JSON.stringify(usersRes.body);
    assertNoLeaks(usersRaw);
    expect(usersRaw).not.toContain('password_hash');
    const usersList = usersRes.body.data as Array<{ username: string; role: string; status: string }>;
    const usernames = usersList.map((u) => u.username);
    expect(usernames).toContain('rootadmin');
    expect(usernames).toContain('alice');
    const aliceRow = usersList.find((u) => u.username === 'alice') as unknown as Record<string, unknown>;
    expect(Object.keys(aliceRow).sort()).toEqual([
      'avatar_attachment_uid',
      'bio',
      'created_at',
      'default_visibility',
      'nickname',
      'role',
      'solo_mode',
      'status',
      'uid',
      'username',
    ]);

    const invitesRes = await req(app, 'GET', '/api/v1/admin/invites', { token: admin.token });
    expect(invitesRes.status).toBe(200);
    const invitesRaw = JSON.stringify(invitesRes.body);
    assertNoLeaks(invitesRaw);
    expect(invitesRaw).not.toContain('password_hash');

    // 普通用户访问管理员后台列表接口返回 403
    expect((await req(app, 'GET', '/api/v1/admin/users', { token: author.token })).status).toBe(403);
    expect((await req(app, 'GET', '/api/v1/admin/invites', { token: author.token })).status).toBe(403);
  });
});
