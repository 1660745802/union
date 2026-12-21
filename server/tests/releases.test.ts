import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inviteAndRegister, makeApp, req, setupAdmin, type TestCtx, type TestUser } from './helpers.js';

let ctx: TestCtx;
let admin: TestUser;

function form(fields: Record<string, string>, apk?: Buffer, apkField = 'apk') {
  const boundary = '----UnionRel' + Math.random().toString(36).slice(2);
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (apk) {
    parts.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${apkField}"; filename="../evil name.apk"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      apk,
      Buffer.from('\r\n'),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { 'content-type': `multipart/form-data; boundary=${boundary}`, payload: Buffer.concat(parts) };
}

async function upload(token: string | undefined, fields: Record<string, string>, apk?: Buffer, apkField?: string) {
  const f = form(fields, apk, apkField);
  const headers: Record<string, string> = { 'content-type': f['content-type'] };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/admin/releases', headers, payload: f.payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

const apk = (n: number, seed = 1) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7 + seed) % 251));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

beforeEach(async () => {
  ctx = await makeApp();
  admin = await setupAdmin(ctx.app);
});
afterEach(async () => {
  await ctx.close();
});

describe('发布（管理员）', () => {
  it('上传：存盘、算 sha256、列表可见；文件名不取自上传', async () => {
    const data = apk(5000);
    const r = await upload(admin.token, { version_code: '10', version_name: '1.0.0', notes: '首个版本' }, data);
    expect(r.status).toBe(201);
    expect(r.body.data.release).toMatchObject({ version_code: 10, version_name: '1.0.0', notes: '首个版本', size: 5000, sha256: sha(data), disabled: false });
    const onDisk = path.join(ctx.dir, 'releases', '10.apk');
    expect(fs.readFileSync(onDisk).equals(data)).toBe(true);
    expect(fs.readdirSync(path.join(ctx.dir, 'releases'))).toEqual(['10.apk']); // 没有残留临时文件
    const list = await req(ctx.app, 'GET', '/api/v1/admin/releases', { token: admin.token });
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0].url).toBe('/api/v1/app/releases/10.apk');
  });

  it('版本号必须递增（相等或更小都 409，含已停用的），失败不留文件', async () => {
    expect((await upload(admin.token, { version_code: '10', version_name: '1.0' }, apk(100))).status).toBe(201);
    for (const code of ['10', '9']) {
      const r = await upload(admin.token, { version_code: code, version_name: 'x' }, apk(100, 2));
      expect(r.status).toBe(409);
    }
    expect(fs.readFileSync(path.join(ctx.dir, 'releases', '10.apk')).equals(apk(100))).toBe(true);
    expect(fs.readdirSync(path.join(ctx.dir, 'releases'))).toEqual(['10.apk']);
    const list = await req(ctx.app, 'GET', '/api/v1/admin/releases', { token: admin.token });
    await req(ctx.app, 'POST', `/api/v1/admin/releases/${list.body.data.items[0].id}/disable`, { token: admin.token, body: {} });
    expect((await upload(admin.token, { version_code: '10', version_name: 'x' }, apk(100))).status).toBe(409);
    expect((await upload(admin.token, { version_code: '11', version_name: '1.1' }, apk(100, 3))).status).toBe(201);
  });

  it('参数校验：缺文件、缺字段、版本号非法、字段名不对', async () => {
    expect((await upload(admin.token, { version_code: '10', version_name: '1' })).status).toBe(400);
    expect((await upload(admin.token, { version_name: '1' }, apk(10))).status).toBe(400);
    expect((await upload(admin.token, { version_code: 'abc', version_name: '1' }, apk(10))).status).toBe(400);
    expect((await upload(admin.token, { version_code: '0', version_name: '1' }, apk(10))).status).toBe(400);
    expect((await upload(admin.token, { version_code: '5', version_name: '1' }, apk(10), 'file')).status).toBe(400);
    expect((await req(ctx.app, 'GET', '/api/v1/admin/releases', { token: admin.token })).body.data.items).toHaveLength(0);
    expect(fs.readdirSync(path.join(ctx.dir, 'releases'))).toEqual([]);
  });

  it('非管理员 403，未登录 401', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'carol');
    expect((await upload(u.token, { version_code: '10', version_name: '1' }, apk(10))).status).toBe(403);
    expect((await upload(undefined, { version_code: '10', version_name: '1' }, apk(10))).status).toBe(401);
    expect((await req(ctx.app, 'GET', '/api/v1/admin/releases', { token: u.token })).status).toBe(403);
    expect((await req(ctx.app, 'POST', '/api/v1/admin/releases/1/disable', { token: u.token, body: {} })).status).toBe(403);
  });

  it('停用不存在的记录 404', async () => {
    expect((await req(ctx.app, 'POST', '/api/v1/admin/releases/99/disable', { token: admin.token, body: {} })).status).toBe(404);
  });
});

describe('客户端', () => {
  it('latest：无发布返回 null；取未停用的最大版本；需登录', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'dave');
    expect((await req(ctx.app, 'GET', '/api/v1/app/latest')).status).toBe(401);
    const none = await req(ctx.app, 'GET', '/api/v1/app/latest', { token: u.token });
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ data: null });

    const a = apk(300, 1);
    const b = apk(400, 2);
    await upload(admin.token, { version_code: '10', version_name: '1.0', notes: 'a' }, a);
    await upload(admin.token, { version_code: '12', version_name: '1.2', notes: 'b' }, b);
    const l1 = await req(ctx.app, 'GET', '/api/v1/app/latest', { token: u.token });
    expect(l1.body.data).toEqual({ version_code: 12, version_name: '1.2', notes: 'b', size: 400, sha256: sha(b), url: '/api/v1/app/releases/12.apk' });

    const list = await req(ctx.app, 'GET', '/api/v1/admin/releases', { token: admin.token });
    const id12 = list.body.data.items.find((x: any) => x.version_code === 12).id;
    const off = await req(ctx.app, 'POST', `/api/v1/admin/releases/${id12}/disable`, { token: admin.token, body: {} });
    expect(off.body.data.release.disabled).toBe(true);
    const l2 = await req(ctx.app, 'GET', '/api/v1/app/latest', { token: u.token });
    expect(l2.body.data).toMatchObject({ version_code: 10, size: 300, sha256: sha(a) });

    // 全部停用后又回到 null
    const id10 = list.body.data.items.find((x: any) => x.version_code === 10).id;
    await req(ctx.app, 'POST', `/api/v1/admin/releases/${id10}/disable`, { token: admin.token, body: {} });
    expect((await req(ctx.app, 'GET', '/api/v1/app/latest', { token: u.token })).body).toEqual({ data: null });
  });

  it('下载：不带令牌可下，Content-Type/Length/Accept-Ranges 正确，内容一致', async () => {
    const data = apk(2048);
    await upload(admin.token, { version_code: '10', version_name: '1.0' }, data);
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/app/releases/10.apk' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(res.headers['content-length']).toBe('2048');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.rawPayload.equals(data)).toBe(true);
  });

  it('Range：206 区间、开放末端、后缀；越界 416；不可识别的写法按整文件', async () => {
    const data = apk(1000);
    await upload(admin.token, { version_code: '10', version_name: '1.0' }, data);
    const get = (range?: string) =>
      ctx.app.inject({ method: 'GET', url: '/api/v1/app/releases/10.apk', headers: range ? { range } : {} });

    const a = await get('bytes=0-99');
    expect(a.statusCode).toBe(206);
    expect(a.headers['content-range']).toBe('bytes 0-99/1000');
    expect(a.headers['content-length']).toBe('100');
    expect(a.rawPayload.equals(data.subarray(0, 100))).toBe(true);

    const b = await get('bytes=900-');
    expect(b.statusCode).toBe(206);
    expect(b.headers['content-range']).toBe('bytes 900-999/1000');
    expect(b.rawPayload.equals(data.subarray(900))).toBe(true);

    const c = await get('bytes=-50');
    expect(c.statusCode).toBe(206);
    expect(c.headers['content-range']).toBe('bytes 950-999/1000');
    expect(c.rawPayload.equals(data.subarray(950))).toBe(true);

    const d = await get('bytes=990-5000'); // 末端超出被截到文件末尾
    expect(d.statusCode).toBe(206);
    expect(d.headers['content-range']).toBe('bytes 990-999/1000');

    const e = await get('bytes=1000-');
    expect(e.statusCode).toBe(416);
    expect(e.headers['content-range']).toBe('bytes */1000');

    const f = await get('items=0-5');
    expect(f.statusCode).toBe(200);
    expect(f.rawPayload.length).toBe(1000);
  });

  it('下载：停用、不存在、非法文件名一律 404', async () => {
    await upload(admin.token, { version_code: '10', version_name: '1.0' }, apk(10));
    const list = await req(ctx.app, 'GET', '/api/v1/admin/releases', { token: admin.token });
    await req(ctx.app, 'POST', `/api/v1/admin/releases/${list.body.data.items[0].id}/disable`, { token: admin.token, body: {} });
    for (const f of ['10.apk', '11.apk', '..%2Fx.apk', 'abc.apk', '10']) {
      const res = await ctx.app.inject({ method: 'GET', url: `/api/v1/app/releases/${f}` });
      expect(res.statusCode, f).toBe(404);
    }
  });
});
