import { describe, expect, it, afterEach } from 'vitest';
import yazl from 'yazl';
import { makeApp, req, setupAdmin, inviteAndRegister, type TestCtx } from './helpers.js';
import * as svc from '../src/modules/miniapps/service.js';

let ctx: TestCtx | null = null;
afterEach(async () => {
  await ctx?.close();
  ctx = null;
});

function zipFixture(files: Record<string, string>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (c: Buffer) => chunks.push(c));
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on('error', reject);
    for (const [name, content] of Object.entries(files)) {
      zip.addBuffer(Buffer.from(content, 'utf8'), name);
    }
    zip.end();
  });
}

function multipart(filename: string, data: Buffer): { body: Buffer; contentType: string } {
  const boundary = '----uniontestboundary';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, data, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function installDemo(app: Awaited<ReturnType<typeof makeApp>>['app'], token: string, mode = 'realtime') {
  const zip = await zipFixture({
    'manifest.json': JSON.stringify({
      slug: 'demo-game',
      name: '演示游戏',
      version: '1.2.0',
      entry: 'index.html',
      mode,
      capabilities: ['storage', 'scores', 'realtime', 'photos', 'timeline'],
    }),
    'index.html': '<!doctype html><link rel="icon" href="data:,"><html><body><h1>demo</h1></body></html>',
    'assets/app.js': 'window.demo = 1;',
  });
  const mp = multipart('demo.zip', zip);
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/miniapps/install',
    headers: { authorization: `Bearer ${token}`, 'content-type': mp.contentType },
    payload: mp.body,
  });
  return res;
}

async function grant(app: Awaited<ReturnType<typeof makeApp>>['app'], token: string, ...caps: string[]) {
  for (const capability of caps) {
    const r = await req(app, 'POST', '/api/v1/miniapps/demo-game/grants', { token, body: { capability } });
    expect(r.status).toBe(201);
  }
}

async function bindCouple(app: Awaited<ReturnType<typeof makeApp>>['app'], a: { token: string; uid: string }, b: { token: string; uid: string }) {
  const r = await req(app, 'POST', '/api/v1/couple/requests', { token: a.token, body: { username: b.username } });
  expect(r.status).toBe(201);
  const coupleUid = (r.body.data.uid ?? r.body.data.couple?.uid) as string;
  const accept = await req(app, 'POST', `/api/v1/couple/requests/${coupleUid}/accept`, { token: b.token, body: {} });
  expect(accept.status).toBe(200);
}

describe('小应用平台', () => {
  it('管理员安装 zip 包后可列出、可取详情、静态文件可访问且防穿越', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    // 普通用户不能安装
    const denied = await installDemo(ctx.app, alice.token);
    expect(denied.statusCode).toBe(403);
    const res = await installDemo(ctx.app, admin.token);
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ slug: 'demo-game', name: '演示游戏', version: '1.2.0', mode: 'realtime' });
    const list = await req(ctx.app, 'GET', '/api/v1/miniapps', { token: alice.token });
    expect(list.body.data.items.map((a: { slug: string }) => a.slug)).toContain('demo-game');
    const detail = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game', { token: alice.token });
    expect(detail.body.data.manifest.entry).toBe('index.html');
    // 静态文件
    const html = await ctx.app.inject({ method: 'GET', url: '/miniapps/demo-game/index.html' });
    expect(html.statusCode).toBe(200);
    expect(html.body).toContain('demo');
    expect(html.headers['content-type']).toContain('text/html');
    const js = await ctx.app.inject({ method: 'GET', url: '/miniapps/demo-game/assets/app.js' });
    expect(js.statusCode).toBe(200);
    // 路径穿越
    const bad = await ctx.app.inject({ method: 'GET', url: '/miniapps/demo-game/..%2F..%2Funion.db' });
    expect(bad.statusCode).toBe(404);
    // 不存在的文件
    expect((await ctx.app.inject({ method: 'GET', url: '/miniapps/demo-game/nope.js' })).statusCode).toBe(404);
  });

  it('不存在的小应用返回 404，提示语只带一次「不存在」', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    const r = await req(ctx.app, 'GET', '/api/v1/miniapps/not-exist', { token: alice.token });
    expect(r.status).toBe(404);
    expect(r.body.error.message).toBe('小应用不存在');
  });

  it('状态 KV 支持 CAS 与冲突检测', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    expect((await installDemo(ctx.app, admin.token)).statusCode).toBe(201);
    // 未授权 storage → 403
    expect((await req(ctx.app, 'PUT', '/api/v1/miniapps/demo-game/state', { token: alice.token, body: { key: 'board', value: '[]' } })).status).toBe(403);
    expect((await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/state', { token: alice.token })).status).toBe(403);
    await grant(ctx.app, alice.token, 'storage');
    const first = await req(ctx.app, 'PUT', '/api/v1/miniapps/demo-game/state', {
      token: alice.token,
      body: { key: 'board', value: '[1,2,3]', expected_rev: 0 },
    });
    expect(first.status).toBe(200);
    expect(first.body.data.rev).toBe(1);
    // 拿过期 rev 写 → 409
    const conflict = await req(ctx.app, 'PUT', '/api/v1/miniapps/demo-game/state', {
      token: alice.token,
      body: { key: 'board', value: '[9]', expected_rev: 0 },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('CONFLICT');
    const second = await req(ctx.app, 'PUT', '/api/v1/miniapps/demo-game/state', {
      token: alice.token,
      body: { key: 'board', value: '[1,2,3,4]', expected_rev: 1 },
    });
    expect(second.body.data.rev).toBe(2);
    const read = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/state', { token: alice.token });
    expect(read.body.data.state.board.value).toBe('[1,2,3,4]');
    expect(read.body.data.state.board.rev).toBe(2);
    // 非法 key / 超大 value
    expect((await req(ctx.app, 'PUT', '/api/v1/miniapps/demo-game/state', { token: alice.token, body: { key: 'bad key', value: 'x' } })).status).toBe(400);
    expect((await req(ctx.app, 'PUT', '/api/v1/miniapps/demo-game/state', { token: alice.token, body: { key: 'big', value: 'x'.repeat(70000) } })).status).toBe(400);
  });

  it('情侣共享状态与分数；未绑定用户各自隔离', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    const bob = await inviteAndRegister(ctx.app, admin.token, 'bob');
    const carol = await inviteAndRegister(ctx.app, admin.token, 'carol');
    expect((await installDemo(ctx.app, admin.token)).statusCode).toBe(201);
    await bindCouple(ctx.app, alice, bob);
    for (const u of [alice, bob, carol]) await grant(ctx.app, u.token, 'storage', 'scores');
    await req(ctx.app, 'PUT', '/api/v1/miniapps/demo-game/state', { token: alice.token, body: { key: 'turn', value: 'alice' } });
    const bobState = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/state', { token: bob.token });
    expect(bobState.body.data.state.turn.value).toBe('alice');
    // carol 未绑定：看不到情侣状态
    const carolState = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/state', { token: carol.token });
    expect(carolState.body.data.state.turn).toBeUndefined();
    // 分数：情侣榜合并，carol 独立
    await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/scores', { token: alice.token, body: { score: 120 } });
    await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/scores', { token: bob.token, body: { score: 80 } });
    await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/scores', { token: carol.token, body: { score: 999 } });
    const board = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/scores', { token: bob.token });
    expect(board.body.data.items.map((s: { username: string }) => s.username)).toEqual(['alice', 'bob']);
    const carolBoard = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/scores', { token: carol.token });
    expect(carolBoard.body.data.items.map((s: { username: string }) => s.username)).toEqual(['carol']);
  });

  it('照片与时间轴能力需要授权，且仅情侣可用', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    const bob = await inviteAndRegister(ctx.app, admin.token, 'bob');
    expect((await installDemo(ctx.app, admin.token)).statusCode).toBe(201);
    await bindCouple(ctx.app, alice, bob);
    // 未授权
    expect((await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/photos/random', { token: alice.token })).status).toBe(403);
    expect((await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/photos/random', { token: bob.token })).status).toBe(403);
    expect(
      (await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/timeline', { token: alice.token, body: { content: 'hi' } })).status,
    ).toBe(403);
    // 授权
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/grants', { token: alice.token, body: { capability: 'photos' } })).status).toBe(201);
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/grants', { token: alice.token, body: { capability: 'timeline' } })).status).toBe(201);
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/grants', { token: bob.token, body: { capability: 'photos' } })).status).toBe(201);
    const grants = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/grants', { token: alice.token });
    expect(grants.body.data.capabilities.sort()).toEqual(['photos', 'timeline']);
    // 未申请的能力
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/grants', { token: alice.token, body: { capability: 'notify' } })).status).toBe(403);
    // 绑定后照片：先在 couple 可见条目挂一张图
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const boundary = '----unionimg';
    const upBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: { authorization: `Bearer ${alice.token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: upBody,
    });
    expect(up.statusCode).toBe(201);
    const attUid = up.json().data.uid as string;
    const entry = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: alice.token,
      body: { content: '照片页', visibility: 'couple', attachment_uids: [attUid] },
    });
    expect(entry.status).toBe(201);
    const photos = await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/photos/random?count=3', { token: bob.token });
    expect(photos.status, JSON.stringify(photos.body)).toBe(200);
    expect(photos.body.data.items.length).toBe(1);
    expect(photos.body.data.items[0].url).toContain(attUid);
    // 未绑定的 carol 无授权也无情侣
    const carol = await inviteAndRegister(ctx.app, admin.token, 'carol');
    await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/grants', { token: carol.token, body: { capability: 'photos' } });
    expect((await req(ctx.app, 'GET', '/api/v1/miniapps/demo-game/photos/random', { token: carol.token })).status).toBe(403);
    // 时间轴投递 → couple 可见条目
    const post = await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/timeline', { token: alice.token, body: { content: '今晚比分 3:2' } });
    expect(post.status).toBe(201);
    const timeline = await req(ctx.app, 'GET', '/api/v1/timeline', { token: bob.token });
    const posted = timeline.body.data.items.find((e: { uid: string }) => e.uid === post.body.data.uid);
    expect(posted.visibility).toBe('couple');
    expect(posted.content).toContain('3:2');
  });

  it('实时房间：同作用域两人收到消息，他人收不到', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    const bob = await inviteAndRegister(ctx.app, admin.token, 'bob');
    const carol = await inviteAndRegister(ctx.app, admin.token, 'carol');
    expect((await installDemo(ctx.app, admin.token)).statusCode).toBe(201);
    await bindCouple(ctx.app, alice, bob);
    for (const u of [alice, bob, carol]) await grant(ctx.app, u.token, 'realtime');
    const app = ctx.app;
    // 直接用服务层模拟两个 SSE 订阅者
    const { getDb } = await import('../src/kernel/db/index.js');
    const uidOf = (username: string) =>
      (getDb().prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: number }).id;
    const received: string[] = [];
    const receivedBob: string[] = [];
    const receivedCarol: string[] = [];
    svc.subscribe(uidOf('alice'), 'demo-game', { write: (c) => received.push(c), close: () => {} });
    svc.subscribe(uidOf('bob'), 'demo-game', { write: (c) => receivedBob.push(c), close: () => {} });
    svc.subscribe(uidOf('carol'), 'demo-game', { write: (c) => receivedCarol.push(c), close: () => {} });
    expect(svc.roomPresence(uidOf('alice'), 'demo-game').count).toBe(2);
    const sent = svc.publish(uidOf('alice'), 'demo-game', { move: 'e2e4' });
    expect(sent.delivered).toBe(2);
    expect(received.join('')).toContain('e2e4');
    expect(receivedBob.join('')).toContain('e2e4');
    expect(receivedCarol.join('')).not.toContain('e2e4');
    // HTTP 发布与在场接口
    expect((await req(app, 'POST', '/api/v1/miniapps/demo-game/events', { token: alice.token, body: { payload: { ping: 1 } } })).status).toBe(200);
    expect((await req(app, 'GET', '/api/v1/miniapps/demo-game/presence', { token: bob.token })).body.data.count).toBe(2);
  });

  it('停用后从列表消失且静态文件 404', async () => {
    ctx = await makeApp();
    const admin = await setupAdmin(ctx.app);
    const alice = await inviteAndRegister(ctx.app, admin.token, 'alice');
    expect((await installDemo(ctx.app, admin.token)).statusCode).toBe(201);
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/enabled', { token: alice.token, body: { enabled: false } })).status).toBe(403);
    const off = await req(ctx.app, 'POST', '/api/v1/miniapps/demo-game/enabled', { token: admin.token, body: { enabled: false } });
    expect(off.status).toBe(200);
    expect((await req(ctx.app, 'GET', '/api/v1/miniapps', { token: alice.token })).body.data.items.length).toBe(0);
    expect((await ctx.app.inject({ method: 'GET', url: '/miniapps/demo-game/index.html' })).statusCode).toBe(404);
  });
});
