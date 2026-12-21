/**
 * 回归测试：同步游标与 rev、分页、小应用 zip 与 CORS、情侣关系归属与互斥、胶囊编辑、发布器约束。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import yazl from 'yazl';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';
import { nowSec } from '../src/kernel/clock.js';
import { getDb } from '../src/kernel/db/index.js';
import * as mini from '../src/modules/miniapps/service.js';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp();
});
afterEach(async () => {
  await ctx.close();
});

async function post(u: TestUser, content: string, visibility: string, extra: Record<string, unknown> = {}) {
  return req(ctx.app, 'POST', '/api/v1/entries', { token: u.token, body: { content, visibility, ...extra } });
}
async function rev(u: TestUser): Promise<number> {
  return (await req(ctx.app, 'GET', '/api/v1/sync/state', { token: u.token })).body.data.rev as number;
}
async function changes(u: TestUser, since = 0, extra = '') {
  return (await req(ctx.app, 'GET', `/api/v1/sync/changes?since=${since}${extra}`, { token: u.token })).body.data;
}

describe('bumpRev 只在可见性图变化时触发', () => {
  it('发帖/改内容/删除/恢复/彻底删除都不改变 rev；收窄可见性才改变', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const r0 = await rev(a);
    const e = await post(a, '私密一条', 'private');
    expect(e.status).toBe(201);
    const uid = e.body.data.uid as string;
    await req(ctx.app, 'PATCH', `/api/v1/entries/${uid}`, { token: a.token, body: { content: '改一下' } });
    await req(ctx.app, 'DELETE', `/api/v1/entries/${uid}`, { token: a.token });
    await req(ctx.app, 'POST', `/api/v1/entries/${uid}/restore`, { token: a.token });
    expect(await rev(a)).toBe(r0);
    // 客户端带着旧 rev 拉增量不会被要求重建
    expect((await changes(a, 0, `&rev=${r0}`)).reset).toBe(false);

    const pub = await post(a, '公开', 'public');
    await req(ctx.app, 'PATCH', `/api/v1/entries/${pub.body.data.uid}`, { token: a.token, body: { visibility: 'private' } });
    expect(await rev(a)).toBe(r0 + 1);
  });
});

describe('同步流：伴侣能收到 couple 级变更，陌生人收不到', () => {
  it('绑定后 A 发 couple 条目，B 拉 changes 能收到；C 收不到；陌生人的 public 不进流', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const c = await inviteAndRegister(ctx.app, a.token, 'carol');
    await makeCouple(ctx.app, a, b);
    const e = await post(a, '给你的', 'couple');
    const reg = await post(c, '陌生人公开', 'public');
    const bChanges = (await changes(b)).changes as Array<{ entity_uid: string }>;
    expect(bChanges.map((x) => x.entity_uid)).toContain(e.body.data.uid);
    expect(bChanges.map((x) => x.entity_uid)).not.toContain(reg.body.data.uid);
    const cChanges = (await changes(c)).changes as Array<{ entity_uid: string }>;
    expect(cChanges.map((x) => x.entity_uid)).not.toContain(e.body.data.uid);
  });

  it('整页被过滤时游标仍然前进（不会停滞）', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    for (let i = 0; i < 5; i++) await post(a, `私密 ${i}`, 'private');
    const first = await changes(b, 0, '&limit=3');
    expect(first.changes).toHaveLength(0);
    expect(first.next_since).toBeGreaterThan(0);
    expect(first.has_more).toBe(true);
    const second = await changes(b, first.next_since, '&limit=3');
    expect(second.next_since).toBeGreaterThan(first.next_since);
  });

  it('伴侣的 public 可以收到，伴侣的 private 收不到；旧值 friends 按 public 处理', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b);
    const f = await post(a, '公开的一条', 'public');
    const legacy = await post(a, '旧客户端写的', 'friends');
    const p = await post(a, '私密', 'private');
    const uids = ((await changes(b)).changes as Array<{ entity_uid: string }>).map((x) => x.entity_uid);
    expect(uids).toContain(f.body.data.uid);
    expect(uids).toContain(legacy.body.data.uid);
    expect(uids).not.toContain(p.body.data.uid);
  });
});

describe('分页：不可见条目不会让后续历史丢失', () => {
  it('10 条里最新 2 条 private，limit=3 拿到 3 条且 next_cursor 非空，翻页拿全 8 条', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const base = nowSec() - 1000;
    for (let i = 0; i < 10; i++) {
      await post(a, `第 ${i} 条`, i >= 8 ? 'private' : 'public', { occurred_at: base + i });
    }
    const p1 = await req(ctx.app, 'GET', '/api/v1/users/alice?limit=3', { token: b.token });
    expect(p1.status).toBe(200);
    expect(p1.body.data.entries).toHaveLength(3);
    expect(p1.body.data.next_cursor).toBeTruthy();
    const seen: string[] = p1.body.data.entries.map((x: { content: string }) => x.content);
    let cursor = p1.body.data.next_cursor as string | null;
    while (cursor) {
      const p = await req(ctx.app, 'GET', `/api/v1/users/alice?limit=3&cursor=${encodeURIComponent(cursor)}`, { token: b.token });
      seen.push(...p.body.data.entries.map((x: { content: string }) => x.content));
      cursor = p.body.data.next_cursor;
    }
    expect(seen).toHaveLength(8);
    expect(seen).not.toContain('第 9 条');
  });

  it('搜索同样不丢结果', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    for (let i = 0; i < 4; i++) await post(a, `关键词 秘密 ${i}`, 'private');
    await post(a, '关键词 公开', 'public');
    const r = await req(ctx.app, 'GET', '/api/v1/search?q=关键词', { token: b.token });
    expect(r.body.data.items).toHaveLength(1);
  });
});

describe('小应用 zip 与 CORS', () => {
  function zip(files: Array<{ name: string; data: string; mode?: number }>): Promise<Buffer> {
    return new Promise((resolve) => {
      const z = new yazl.ZipFile();
      const chunks: Buffer[] = [];
      z.outputStream.on('data', (c: Buffer) => chunks.push(c));
      z.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
      for (const f of files) z.addBuffer(Buffer.from(f.data), f.name, f.mode ? { mode: f.mode } : {});
      z.end();
    });
  }
  const manifest = JSON.stringify({ slug: 'zz-test', name: 'zz', version: '1.0.0' });

  it('拒绝符号链接与路径穿越', async () => {
    await setupAdmin(ctx.app, 'alice');
    const link = await zip([
      { name: 'manifest.json', data: manifest },
      { name: 'index.html', data: '<p>x' },
      { name: 'evil', data: '/etc/passwd', mode: 0o120777 },
    ]);
    await expect(mini.installApp(1, { filename: 'zz.zip', data: link })).rejects.toThrow(/符号链接/);
    // yazl 会拒绝生成 ../ 路径，这里先写同长度的合法名字，再在字节层面改成穿越路径
    const raw = await zip([
      { name: 'manifest.json', data: manifest },
      { name: 'index.html', data: '<p>x' },
      { name: 'a/bb/x.txt', data: 'x' },
    ]);
    const trav = Buffer.from(raw.toString('latin1').split('a/bb/x.txt').join('a/../x.txt'), 'latin1');
    await expect(mini.installApp(1, { filename: 'zz.zip', data: trav })).rejects.toThrow(/非法路径/);
  });

  it('重装保留历史版本并可回滚，静态文件带 ETag', async () => {
    const admin = await setupAdmin(ctx.app, 'alice');
    const v1 = await zip([{ name: 'manifest.json', data: manifest }, { name: 'index.html', data: '<p>v1' }]);
    const v2 = await zip([
      { name: 'manifest.json', data: JSON.stringify({ slug: 'zz-test', name: 'zz', version: '1.1.0' }) },
      { name: 'index.html', data: '<p>v2' },
    ]);
    await mini.installApp(1, { filename: 'zz.zip', data: v1 });
    const after2 = await mini.installApp(1, { filename: 'zz.zip', data: v2 });
    expect(after2.version).toBe('1.1.0');
    expect(after2.prev_version).toBe('1.0.0');
    const versions = await req(ctx.app, 'GET', '/api/v1/miniapps/zz-test/versions', { token: admin.token });
    expect(versions.body.data.items).toHaveLength(2);
    const rb = await req(ctx.app, 'POST', '/api/v1/miniapps/zz-test/rollback', { token: admin.token, body: {} });
    expect(rb.status).toBe(200);
    expect(rb.body.data.version).toBe('1.0.0');
    const page = await ctx.app.inject({ method: 'GET', url: '/miniapps/zz-test/index.html' });
    expect(page.body).toBe('<p>v1');
    expect(page.headers.etag).toMatch(/^"miniapp-[0-9a-f]{64}"$/);
  });

  it('默认不对任意来源反射 CORS', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/health', headers: { origin: 'https://evil.example' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('couple 级内容归属于那段关系', () => {
  it('解绑后再与新伴侣绑定，新伴侣看不到与前任期间的 couple 内容；可选收回为 private', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    const c = await inviteAndRegister(ctx.app, a.token, 'carol');
    const cu = await makeCouple(ctx.app, a, b);
    const old = await post(a, '和 bob 的回忆', 'couple');
    await req(ctx.app, 'POST', `/api/v1/couple/${cu}/unbind-request`, { token: a.token });
    const done = await req(ctx.app, 'POST', `/api/v1/couple/${cu}/unbind-confirm`, { token: b.token, body: {} });
    expect(done.status).toBe(200);
    await makeCouple(ctx.app, a, c);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${old.body.data.uid}`, { token: c.token })).status).toBe(404);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${old.body.data.uid}`, { token: b.token })).status).toBe(404);
    // 作者自己仍可见
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${old.body.data.uid}`, { token: a.token })).status).toBe(200);
    // 新关系里的 couple 内容新伴侣可见
    const fresh = await post(a, '和 carol 的', 'couple');
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${fresh.body.data.uid}`, { token: c.token })).status).toBe(200);
    // 收回旧关系里的内容
    const dg = await req(ctx.app, 'POST', `/api/v1/couple/${cu}/downgrade`, { token: a.token });
    expect(dg.body.data.downgraded).toBe(1);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${old.body.data.uid}`, { token: a.token })).body.data.visibility).toBe('private');
  });
});

describe('情侣互斥', () => {
  it('数据库层面拒绝 (1,2)+(2,3) 同时 active', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await inviteAndRegister(ctx.app, a.token, 'carol');
    await makeCouple(ctx.app, a, b);
    const db = getDb();
    const ids = db.prepare('SELECT id, username FROM users').all() as Array<{ id: number; username: string }>;
    const id = (n: string) => ids.find((u) => u.username === n)!.id;
    expect(() =>
      db
        .prepare(`INSERT INTO couples (uid, user_a_id, user_b_id, requested_by, status, created_at) VALUES ('x1', ?, ?, ?, 'active', 0)`)
        .run(id('bob'), id('carol'), id('bob')),
    ).toThrow(/COUPLE_EXISTS/);
  });
});

describe('已解锁胶囊可编辑', () => {
  it('胶囊到期后作者仍能修改内容；重新上锁到过去的时间被拒绝', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b);
    const cap = await post(a, '一年后打开', 'couple', { kind: 'capsule', locked_until: nowSec() + 3600 });
    const uid = cap.body.data.uid as string;
    getDb().prepare('UPDATE entries SET locked_until = ? WHERE uid = ?').run(nowSec() - 10, uid);
    const edit = await req(ctx.app, 'PATCH', `/api/v1/entries/${uid}`, { token: a.token, body: { content: '打开后补一句' } });
    expect(edit.status).toBe(200);
    const relock = await req(ctx.app, 'PATCH', `/api/v1/entries/${uid}`, { token: a.token, body: { locked_until: nowSec() - 5 } });
    expect(relock.status).toBe(400);
  });
});

describe('小应用照片能力不泄露锁定胶囊', () => {
  it('photos.random 只返回已解锁、非胶囊、本段关系的情侣照片', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b);
    const app = await mini.installApp(1, {
      filename: 'ph.zip',
      data: await new Promise<Buffer>((resolve) => {
        const z = new yazl.ZipFile();
        const chunks: Buffer[] = [];
        z.outputStream.on('data', (c: Buffer) => chunks.push(c));
        z.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
        z.addBuffer(Buffer.from(JSON.stringify({ slug: 'ph', version: '1.0.0', capabilities: ['photos'] })), 'manifest.json');
        z.addBuffer(Buffer.from('<p>x'), 'index.html');
        z.end();
      }),
    });
    expect(app.slug).toBe('ph');
    await req(ctx.app, 'POST', '/api/v1/miniapps/ph/grants', { token: a.token, body: { capability: 'photos' } });
    const { createAttachment, attachToEntry } = await import('../src/modules/media/service.js');
    const att = createAttachment(1, { filename: 'a.png', mimeType: 'image/png', data: Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex') });
    const cap = await post(a, '胶囊', 'couple', { kind: 'capsule', locked_until: nowSec() + 3600 });
    attachToEntry(1, cap.body.data.uid, [att.uid]);
    const r = await req(ctx.app, 'GET', '/api/v1/miniapps/ph/photos/random?count=5', { token: a.token });
    expect(r.body.data.items).toHaveLength(0);
  });
});

describe('发布器约束（服务端兜底）', () => {
  it('纯图可发；既无文字也无图被拒', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const { createAttachment } = await import('../src/modules/media/service.js');
    const att = createAttachment(1, { filename: 'a.png', mimeType: 'image/png', data: Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex') });
    const ok = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { visibility: 'private', attachment_uids: [att.uid] } });
    expect(ok.status).toBe(201);
    const bad = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '  ', visibility: 'private' } });
    expect(bad.status).toBe(400);
  });

  it('未绑定时默认可见性 couple 自动退回 private', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const r = await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { content: '没指定可见性' } });
    expect(r.status).toBe(201);
    expect(r.body.data.visibility).toBe('private');
  });
});
