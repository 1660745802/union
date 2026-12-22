import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import yazl from 'yazl';
import { makeApp, setupAdmin, inviteAndRegister, makeCouple, userIdByUsername, req, type TestCtx } from './helpers.js';
import { nowSec } from '../src/kernel/clock.js';
import { getDb } from '../src/kernel/db/index.js';
import { config } from '../src/config.js';
import {
  resetExportRateLimitForTest,
  advanceExportClockForTest,
  resetImportRateLimitForTest,
  EXPORT_COOLDOWN_MS,
} from '../src/modules/export/service.js';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 手工构造原始 ZIP，用于测试恶意路径（../、绝对路径）与 Unix 符号链接（S_IFLNK）等被 yazl 拒绝的归档。
 */
function buildRawZip(entries: Array<{ name: string; content: Buffer; unixMode?: number; uncompSizeOverride?: number }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.content);
    const size = e.content.length;
    const uncompSize = e.uncompSizeOverride ?? size;

    const local = Buffer.alloc(30 + nameBuf.length + size);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(uncompSize, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    e.content.copy(local, 30 + nameBuf.length);
    locals.push(local);

    const externalAttrs = e.unixMode !== undefined ? ((e.unixMode << 16) >>> 0) : 0;
    const versionMadeBy = e.unixMode !== undefined ? (3 << 8) | 20 : 20;
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(versionMadeBy, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(uncompSize, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(externalAttrs, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

async function readZipMap(buf: Buffer): Promise<Map<string, Buffer>> {
  const tmp = path.join(os.tmpdir(), `union-zip-test-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`);
  fs.writeFileSync(tmp, buf);
  try {
    const yauzl = await import('yauzl');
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

async function uploadMultipart(
  app: TestCtx['app'],
  token: string,
  buf: Buffer,
  filename = 'export.zip',
) {
  const boundary = '----UnionTestBoundary' + Math.random().toString(36).slice(2);
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n`,
    ),
    buf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({
    method: 'POST',
    url: '/api/v1/import',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: body,
  });
}

describe('数据导出与还原（GET /api/v1/export, POST /api/v1/import）', () => {
  let src: TestCtx;
  let dst: TestCtx;
  let tokA: string;
  let tokB: string;
  let uidA: number;
  let uidB: number;
  let exportedZip: Buffer;
  let validEntryUid: string;
  let partnerPrivateEntryUid: string;
  let restoredToken: string;

  beforeAll(async () => {
    src = await makeApp();
    const adminSrc = await setupAdmin(src.app);
    const userA = await inviteAndRegister(src.app, adminSrc.token, 'xiaoyu', '小鱼');
    const userB = await inviteAndRegister(src.app, adminSrc.token, 'azhe', '阿哲');
    await makeCouple(src.app, userA, userB);
    tokA = userA.token;
    tokB = userB.token;
    uidA = userIdByUsername('xiaoyu');
    uidB = userIdByUsername('azhe');

    // 1. 小鱼 (A) 写五条：private / couple / public，另有两条用旧客户端的 friends / registered（服务端按 public 收下）
    const ePriv = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokA,
      body: { content: '小鱼私密日记 #secret', visibility: 'private', client_id: 'c-a-priv' },
    });
    expect(ePriv.status).toBe(201);

    const eCouple = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokA,
      body: { content: '小鱼情侣页 #date', visibility: 'couple', client_id: 'c-a-couple' },
    });
    expect(eCouple.status).toBe(201);
    validEntryUid = eCouple.body.data.uid;

    const eFriends = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokA,
      body: { content: '小鱼好友页', visibility: 'friends', client_id: 'c-a-friends' },
    });
    expect(eFriends.status).toBe(201);

    const eReg = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokA,
      body: { content: '小鱼注册可见页', visibility: 'registered', client_id: 'c-a-reg' },
    });
    expect(eReg.status).toBe(201);

    const ePub = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokA,
      body: { content: '小鱼公开页', visibility: 'public', client_id: 'c-a-pub' },
    });
    expect(ePub.status).toBe(201);

    // 2. 小鱼再写一条并移入回收站（软删），不应出现在导出包里
    const eTrashed = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokA,
      body: { content: '待删回收站条目', visibility: 'private', client_id: 'c-a-trash' },
    });
    expect(eTrashed.status).toBe(201);
    const delRes = await req(src.app, 'DELETE', `/api/v1/entries/${eTrashed.body.data.uid}`, { token: tokA });
    expect(delRes.status).toBe(200);

    // 3. 阿哲 (B) 写私密、情侣条目，绝不应出现在小鱼的导出包里
    const bPriv = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokB,
      body: { content: '阿哲绝密内容 PARTNER_SECRET_DO_NOT_LEAK', visibility: 'private', client_id: 'c-b-priv' },
    });
    expect(bPriv.status).toBe(201);
    partnerPrivateEntryUid = bPriv.body.data.uid;

    const bCouple = await req(src.app, 'POST', '/api/v1/entries', {
      token: tokB,
      body: { content: '阿哲写的情侣条目', visibility: 'couple', client_id: 'c-b-couple' },
    });
    expect(bCouple.status).toBe(201);

    // 4. 评论：小鱼在自己条目与伴侣条目上写的评论应导出；阿哲在小鱼条目上写的评论绝不导出
    const cA1 = await req(src.app, 'POST', `/api/v1/entries/${eCouple.body.data.uid}/comments`, {
      token: tokA,
      body: { content: '小鱼自己的评论1', client_id: 'c-com-a1' },
    });
    expect(cA1.status).toBe(201);

    const cA2 = await req(src.app, 'POST', `/api/v1/entries/${bCouple.body.data.uid}/comments`, {
      token: tokA,
      body: { content: '小鱼留在伴侣页的评论2', client_id: 'c-com-a2' },
    });
    expect(cA2.status).toBe(201);

    const cB1 = await req(src.app, 'POST', `/api/v1/entries/${eCouple.body.data.uid}/comments`, {
      token: tokB,
      body: { content: 'PARTNER_COMMENT_DO_NOT_LEAK', client_id: 'c-com-b1' },
    });
    expect(cB1.status).toBe(201);

    // 5. 附件：仅导出「本人上传且挂在本人条目上」的附件
    const now = nowSec();
    const conn = getDb();
    const insertAtt = conn.prepare(
      `INSERT INTO attachments (uid, entry_uid, uploader_id, filename, mime_type, size_bytes, width, height, storage_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const dataDir = config().dataDir;
    const putFile = (key: string, content: Buffer | string) => {
      const abs = path.join(dataDir, key);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    };

    const ownJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]), Buffer.from('XIAOYU_OWN_IMAGE_BYTES')]);
    putFile('uploads/2026/12/a-own.jpg', ownJpg);
    insertAtt.run('att_own_a1', eCouple.body.data.uid, uidA, 'own.jpg', 'image/jpeg', ownJpg.length, 100, 100, 'uploads/2026/12/a-own.jpg', now);

    putFile('uploads/2026/12/b-own.jpg', 'AZHE_OWN_IMAGE_BYTES');
    insertAtt.run('att_own_b1', bCouple.body.data.uid, uidB, 'b.jpg', 'image/jpeg', 19, 100, 100, 'uploads/2026/12/b-own.jpg', now);

    putFile('uploads/2026/12/b-on-a.jpg', 'AZHE_ON_XIAOYU_BYTES');
    insertAtt.run('att_b_on_a', eCouple.body.data.uid, uidB, 'partner.jpg', 'image/jpeg', 20, 100, 100, 'uploads/2026/12/b-on-a.jpg', now);

    putFile('uploads/2026/12/a-orphan.jpg', 'ORPHAN_IMAGE_BYTES');
    insertAtt.run('att_a_orphan', null, uidA, 'orphan.jpg', 'image/jpeg', 17, 100, 100, 'uploads/2026/12/a-orphan.jpg', now);
  });

  afterAll(async () => {
    await src.close();
    if (dst) await dst.close();
  });

  beforeEach(() => {
    resetExportRateLimitForTest();
  });

  it('导出：返回 zip 含 manifest/entries/仅本人附件，不含他人条目/评论/附件与敏感密钥', async () => {
    const res = await src.app.inject({
      method: 'GET',
      url: '/api/v1/export',
      headers: { authorization: `Bearer ${tokA}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/zip');
    expect(String(res.headers['content-disposition'])).toContain('union-export-');

    exportedZip = res.rawPayload;
    expect(exportedZip.length).toBeGreaterThan(100);

    const files = await readZipMap(exportedZip);
    expect(files.has('manifest.json')).toBe(true);
    expect(files.has('entries.json')).toBe(true);

    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8'));
    expect(manifest.format_version).toBe(1);
    expect(manifest.username).toBe('xiaoyu');
    expect(typeof manifest.exported_at).toBe('string');
    expect(manifest.entry_count).toBe(5);
    expect(manifest.comment_count).toBe(2);
    expect(manifest.attachment_count).toBe(1);

    const entriesRaw = files.get('entries.json')!.toString('utf8');
    const entriesJson = JSON.parse(entriesRaw);
    expect(entriesJson.entries).toHaveLength(5);
    expect(entriesJson.comments).toHaveLength(2);

    // 旧值 friends / registered 已落为 public，导出里只会出现三档
    const visList = entriesJson.entries.map((e: { visibility: string }) => e.visibility).sort();
    expect(visList).toEqual(['couple', 'private', 'public', 'public', 'public']);

    // 回收站软删条目不出现
    expect(entriesRaw).not.toContain('待删回收站条目');

    // 他人私密条目与他人评论不出现
    expect(entriesRaw).not.toContain('PARTNER_SECRET_DO_NOT_LEAK');
    expect(entriesRaw).not.toContain('阿哲写的情侣条目');
    expect(entriesRaw).not.toContain('PARTNER_COMMENT_DO_NOT_LEAK');
    expect(entriesJson.entries.some((e: { uid: string }) => e.uid === partnerPrivateEntryUid)).toBe(false);

    // 敏感信息不出现
    const allText = Array.from(files.values()).map((b) => b.toString('utf8')).join('\n');
    expect(allText).not.toContain('$scrypt$');
    expect(allText).not.toContain('password_hash');
    expect(allText).not.toContain('azhe');

    // 附件只含本人上传且挂在本人条目上的那 1 张
    const attKeys = Array.from(files.keys()).filter((k) => k.startsWith('attachments/'));
    expect(attKeys).toEqual(['attachments/att_own_a1.jpg']);
    expect(files.get('attachments/att_own_a1.jpg')!.toString('latin1')).toContain('XIAOYU_OWN_IMAGE_BYTES');
    expect(files.has('attachments/att_own_b1.jpg')).toBe(false);
    expect(files.has('attachments/att_b_on_a.jpg')).toBe(false);
    expect(files.has('attachments/att_a_orphan.jpg')).toBe(false);
  });

  it('限流：同一用户 10 分钟内仅允许导出 1 次，超限返回 429 且另一用户不受影响', async () => {
    const ok1 = await src.app.inject({
      method: 'GET',
      url: '/api/v1/export',
      headers: { authorization: `Bearer ${tokA}` },
    });
    expect(ok1.statusCode).toBe(200);

    const blocked = await src.app.inject({
      method: 'GET',
      url: '/api/v1/export',
      headers: { authorization: `Bearer ${tokA}` },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeTruthy();

    // 另一用户（阿哲）仍可正常导出
    const partnerOk = await src.app.inject({
      method: 'GET',
      url: '/api/v1/export',
      headers: { authorization: `Bearer ${tokB}` },
    });
    expect(partnerOk.statusCode).toBe(200);

    // 10 分钟后小鱼可再次导出
    advanceExportClockForTest(EXPORT_COOLDOWN_MS + 1000);
    const okAfter = await src.app.inject({
      method: 'GET',
      url: '/api/v1/export',
      headers: { authorization: `Bearer ${tokA}` },
    });
    expect(okAfter.statusCode).toBe(200);
  });

  it('新实例导入：条目/评论/附件一致，couple 降级为 private，public 保留并列数量，重复导入不重复', async () => {
    dst = await makeApp();
    const adminDst = await setupAdmin(dst.app);
    const restored = await inviteAndRegister(dst.app, adminDst.token, 'restored_user', '还原用户');
    restoredToken = restored.token;
    const dstUid = userIdByUsername('restored_user');

    resetImportRateLimitForTest();
    // 第一次导入（multipart/form-data，使用源实例导出的 zip）
    const imp1 = await uploadMultipart(dst.app, restored.token, exportedZip);
    expect(imp1.statusCode).toBe(200);
    const body1 = imp1.json();
    expect(body1.entry_count).toBe(5);
    expect(body1.skipped_entries).toBe(0);
    expect(body1.comment_count).toBe(2);
    expect(body1.attachment_count).toBe(1);
    expect(body1.downgraded_to_private).toBe(1);
    expect(body1.preserved_public).toBe(3);
    expect(body1.visibility_summary).toEqual({ private: 2, public: 3 });

    // 核对可见性降级
    const dstConn = getDb();
    const rows = dstConn
      .prepare("SELECT content, visibility FROM entries WHERE author_id = ? AND parent_uid IS NULL AND kind != 'comment' ORDER BY content")
      .all(dstUid) as Array<{ content: string; visibility: string }>;
    expect(rows).toHaveLength(5);
    const visByContent = Object.fromEntries(rows.map((r) => [r.content, r.visibility]));
    expect(visByContent['小鱼私密日记 #secret']).toBe('private');
    expect(visByContent['小鱼情侣页 #date']).toBe('private');
    expect(visByContent['小鱼好友页']).toBe('public');
    expect(visByContent['小鱼注册可见页']).toBe('public');
    expect(visByContent['小鱼公开页']).toBe('public');

    // 核对附件写入且字节一致
    const attRow = dstConn
      .prepare('SELECT uid, entry_uid, storage_key, source FROM attachments WHERE uploader_id = ?')
      .get(dstUid) as { uid: string; entry_uid: string; storage_key: string; source: string };
    expect(attRow.entry_uid).toBe(validEntryUid);
    expect(attRow.source).toBe('import');
    expect(fs.readFileSync(path.join(config().dataDir, attRow.storage_key)).toString('latin1')).toContain('XIAOYU_OWN_IMAGE_BYTES');

    // 第二次用原始 application/zip 重复导入：按 client_id/uid 去重，绝不重复
    resetImportRateLimitForTest();
    const imp2 = await dst.app.inject({
      method: 'POST',
      url: '/api/v1/import',
      headers: {
        authorization: `Bearer ${restored.token}`,
        'content-type': 'application/zip',
      },
      payload: exportedZip,
    });
    expect(imp2.statusCode).toBe(200);
    const body2 = imp2.json();
    expect(body2.entry_count).toBe(0);
    expect(body2.skipped_entries).toBe(5);
    expect(body2.comment_count).toBe(0);
    expect(body2.skipped_comments).toBe(2);
    expect(body2.attachment_count).toBe(0);

    const totalAfterRepeat = dstConn
      .prepare("SELECT COUNT(*) AS n FROM entries WHERE author_id = ? AND parent_uid IS NULL AND kind != 'comment'")
      .get(dstUid) as { n: number };
    expect(totalAfterRepeat.n).toBe(5);
  });

  it('恶意 zip 被拒：路径穿越、绝对路径、符号链接、缺失清单、额外文件与超限大小均返回 400', async () => {
    const tok = restoredToken;
    const validManifest = Buffer.from(
      JSON.stringify({ format_version: 1, exported_at: '2026-12-21T00:00:00Z', username: 'u', entry_count: 0 }),
    );
    const validEntries = Buffer.from(JSON.stringify({ entries: [], comments: [] }));

    // 1. 路径穿越 ../evil.txt
    const traversalZip = buildRawZip([
      { name: 'manifest.json', content: validManifest },
      { name: 'entries.json', content: validEntries },
      { name: '../evil.txt', content: Buffer.from('boom') },
    ]);
    resetImportRateLimitForTest();
    const r1 = await uploadMultipart(dst.app, tok, traversalZip, 'traversal.zip');
    expect(r1.statusCode).toBe(400);

    // 2. 绝对路径 /etc/passwd
    const absZip = buildRawZip([
      { name: 'manifest.json', content: validManifest },
      { name: 'entries.json', content: validEntries },
      { name: '/etc/passwd', content: Buffer.from('root:x:0:0') },
    ]);
    resetImportRateLimitForTest();
    const r2 = await uploadMultipart(dst.app, tok, absZip, 'abs.zip');
    expect(r2.statusCode).toBe(400);

    // 3. 符号链接（Unix S_IFLNK = 0o120777）
    const symlinkZip = buildRawZip([
      { name: 'manifest.json', content: validManifest },
      { name: 'entries.json', content: validEntries },
      { name: 'attachments/evil.jpg', content: Buffer.from('/etc/passwd'), unixMode: 0o120777 },
    ]);
    resetImportRateLimitForTest();
    const r3 = await uploadMultipart(dst.app, tok, symlinkZip, 'symlink.zip');
    expect(r3.statusCode).toBe(400);

    // 4. 缺失 entries.json
    const missingEntriesZip = buildRawZip([{ name: 'manifest.json', content: validManifest }]);
    resetImportRateLimitForTest();
    const r4 = await uploadMultipart(dst.app, tok, missingEntriesZip, 'missing.zip');
    expect(r4.statusCode).toBe(400);

    // 5. 包含不允许的额外文件
    const extraFileZip = buildRawZip([
      { name: 'manifest.json', content: validManifest },
      { name: 'entries.json', content: validEntries },
      { name: 'run.sh', content: Buffer.from('#!/bin/sh\nid\n') },
    ]);
    resetImportRateLimitForTest();
    const r5 = await uploadMultipart(dst.app, tok, extraFileZip, 'extra.zip');
    expect(r5.statusCode).toBe(400);

    // 6. 伪造超大解压体积（> 200MB）
    const bombZip = buildRawZip([
      { name: 'manifest.json', content: validManifest },
      { name: 'entries.json', content: validEntries },
      { name: 'attachments/bomb.jpg', content: Buffer.from('tiny'), uncompSizeOverride: 250 * 1024 * 1024 },
    ]);
    resetImportRateLimitForTest();
    const r6 = await uploadMultipart(dst.app, tok, bombZip, 'bomb.zip');
    expect(r6.statusCode).toBe(400);
  });
});
