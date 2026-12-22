/**
 * 小应用加固：静态资源 CSP 与 ETag/304、共享存储/分数/实时/发帖配额、授权按作用域。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import yazl from 'yazl';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx } from './helpers.js';
import * as mini from '../src/modules/miniapps/service.js';

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await makeApp();
});
afterEach(async () => {
  await ctx.close();
});

function zip(manifest: Record<string, unknown>): Promise<Buffer> {
  return new Promise((resolve) => {
    const z = new yazl.ZipFile();
    const chunks: Buffer[] = [];
    z.outputStream.on('data', (c: Buffer) => chunks.push(c));
    z.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    z.addBuffer(Buffer.from(JSON.stringify(manifest)), 'manifest.json');
    z.addBuffer(Buffer.from('<p>x'), 'index.html');
    z.end();
  });
}

async function install(manifest: Record<string, unknown>) {
  return mini.installApp(1, { filename: 'x.zip', data: await zip({ version: '1.0.0', ...manifest }) });
}

describe('静态资源', () => {
  it('CSP 不允许外部图片、表单、base、object、frame', async () => {
    await setupAdmin(ctx.app, 'alice');
    await install({ slug: 'csp' });
    const r = await ctx.app.inject({ method: 'GET', url: '/miniapps/csp/index.html' });
    const csp = String(r.headers['content-security-policy']);
    expect(csp).toContain("img-src 'self' data: blob:;");
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).not.toContain('https:');
    for (const d of ["form-action 'none'", "base-uri 'none'", "object-src 'none'", "frame-src 'none'"]) expect(csp).toContain(d);
  });

  it('SDK 严格校验 session 与消息来源（不能省略 session 绕过）', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/sdk/union.js' });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('if (session && msg.session !== session) return;');
    expect(r.body).toContain('ev.source !== window.parent');
  });

  it('ETag 匹配时返回 304', async () => {
    await setupAdmin(ctx.app, 'alice');
    await install({ slug: 'etag' });
    const first = await ctx.app.inject({ method: 'GET', url: '/miniapps/etag/index.html' });
    const again = await ctx.app.inject({
      method: 'GET',
      url: '/miniapps/etag/index.html',
      headers: { 'if-none-match': String(first.headers.etag) },
    });
    expect(again.statusCode).toBe(304);
  });
});

describe('配额', () => {
  it('共享存储键数有上限', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    await install({ slug: 'kv', capabilities: ['storage'] });
    // 未授权 storage 拒绝读写
    expect((await req(ctx.app, 'PUT', '/api/v1/miniapps/kv/state', { token: a.token, body: { key: 'k', value: '1' } })).status).toBe(403);
    await req(ctx.app, 'POST', '/api/v1/miniapps/kv/grants', { token: a.token, body: { capability: 'storage' } });
    for (let i = 0; i < 200; i++) {
      const r = await req(ctx.app, 'PUT', '/api/v1/miniapps/kv/state', { token: a.token, body: { key: `k${i}`, value: '1' } });
      expect(r.status).toBe(200);
    }
    const over = await req(ctx.app, 'PUT', '/api/v1/miniapps/kv/state', { token: a.token, body: { key: 'k200', value: '1' } });
    expect(over.status).toBe(400);
    // 覆盖已有键不算新增
    const overwrite = await req(ctx.app, 'PUT', '/api/v1/miniapps/kv/state', { token: a.token, body: { key: 'k0', value: '2' } });
    expect(overwrite.status).toBe(200);
  });

  it('分数受 manifest.maxScore 与提交频率限制', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    await install({ slug: 'sc', capabilities: ['scores'], maxScore: 100 });
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/sc/scores', { token: a.token, body: { score: 50 } })).status).toBe(403);
    await req(ctx.app, 'POST', '/api/v1/miniapps/sc/grants', { token: a.token, body: { capability: 'scores' } });
    const tooHigh = await req(ctx.app, 'POST', '/api/v1/miniapps/sc/scores', { token: a.token, body: { score: 101 } });
    expect(tooHigh.status).toBe(400);
    const ok = await req(ctx.app, 'POST', '/api/v1/miniapps/sc/scores', { token: a.token, body: { score: 50 } });
    expect(ok.status).toBe(201);
    const fast = await req(ctx.app, 'POST', '/api/v1/miniapps/sc/scores', { token: a.token, body: { score: 60 } });
    expect(fast.body.error.code).toBe('RATE_LIMITED');
  });

  it('实时消息有大小上限', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    await install({ slug: 'rt', capabilities: ['realtime'] });
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/rt/events', { token: a.token, body: { payload: 1 } })).status).toBe(403);
    await req(ctx.app, 'POST', '/api/v1/miniapps/rt/grants', { token: a.token, body: { capability: 'realtime' } });
    const big = await req(ctx.app, 'POST', '/api/v1/miniapps/rt/events', { token: a.token, body: { payload: 'x'.repeat(5000) } });
    expect(big.status).toBe(400);
  });

  it('timeline.post 每天有上限，并标注来源小应用', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await makeCouple(ctx.app, a, b);
    await install({ slug: 'tl', name: '记账', capabilities: ['timeline'] });
    await req(ctx.app, 'POST', '/api/v1/miniapps/tl/grants', { token: a.token, body: { capability: 'timeline' } });
    let lastUid = '';
    for (let i = 0; i < 5; i++) {
      const r = await req(ctx.app, 'POST', '/api/v1/miniapps/tl/timeline', { token: a.token, body: { content: `第${i}条` } });
      expect(r.status).toBe(201);
      lastUid = r.body.data.uid;
    }
    const sixth = await req(ctx.app, 'POST', '/api/v1/miniapps/tl/timeline', { token: a.token, body: { content: '第6条' } });
    expect(sixth.body.error.code).toBe('RATE_LIMITED');
    const entry = await req(ctx.app, 'GET', `/api/v1/entries/${lastUid}`, { token: a.token });
    expect(entry.body.data.refs.miniapp.slug).toBe('tl');
  });
});

describe('授权按作用域', () => {
  it('未绑定时给的授权，绑定情侣后失效', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    const b = await inviteAndRegister(ctx.app, a.token, 'bob');
    await install({ slug: 'gr', capabilities: ['photos'] });
    await req(ctx.app, 'POST', '/api/v1/miniapps/gr/grants', { token: a.token, body: { capability: 'photos' } });
    let grants = await req(ctx.app, 'GET', '/api/v1/miniapps/gr/grants', { token: a.token });
    expect(grants.body.data.capabilities).toEqual(['photos']);
    await makeCouple(ctx.app, a, b);
    grants = await req(ctx.app, 'GET', '/api/v1/miniapps/gr/grants', { token: a.token });
    expect(grants.body.data.capabilities).toEqual([]);
    const photos = await req(ctx.app, 'GET', '/api/v1/miniapps/gr/photos/random', { token: a.token });
    expect(photos.status).toBe(403);
  });

  it('回滚到不声明某能力的旧版后不再保留新版权限，且支持主动撤销授权', async () => {
    const a = await setupAdmin(ctx.app, 'alice');
    await install({ slug: 'rb', version: '1.0.0', capabilities: ['storage'] });
    await install({ slug: 'rb', version: '2.0.0', capabilities: ['storage', 'scores'] });
    await req(ctx.app, 'POST', '/api/v1/miniapps/rb/grants', { token: a.token, body: { capability: 'storage' } });
    await req(ctx.app, 'POST', '/api/v1/miniapps/rb/grants', { token: a.token, body: { capability: 'scores' } });
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/rb/scores', { token: a.token, body: { score: 10 } })).status).toBe(201);

    // 回滚回 v1.0.0（无 scores 能力）
    const rb = await req(ctx.app, 'POST', '/api/v1/miniapps/rb/rollback', { token: a.token, body: { version: '1.0.0' } });
    expect(rb.status).toBe(200);
    expect(rb.body.data.capabilities).toEqual(['storage']);
    expect((await req(ctx.app, 'POST', '/api/v1/miniapps/rb/scores', { token: a.token, body: { score: 20 } })).status).toBe(403);

    // 撤销 storage 授权
    const rev = await req(ctx.app, 'DELETE', '/api/v1/miniapps/rb/grants/storage', { token: a.token });
    expect(rev.status).toBe(200);
    expect((await req(ctx.app, 'GET', '/api/v1/miniapps/rb/state', { token: a.token })).status).toBe(403);
  });
});
