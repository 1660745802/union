import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { z } from 'zod';
import { ok, parse, requireAdmin, requireUserId } from '../../kernel/http.js';
import { AppError } from '../../kernel/errors.js';
import * as svc from './service.js';

const fieldsSchema = z.object({
  version_code: z.coerce.number().int().min(1).max(2_000_000_000),
  version_name: z.string().trim().min(1).max(40),
  notes: z.string().max(4000).default(''),
});

export async function releasesRoutes(app: FastifyInstance): Promise<void> {
  // ── 管理员 ──

  app.post('/api/v1/admin/releases', async (req, reply) => {
    requireAdmin(req);
    if (!req.isMultipart()) throw new AppError('VALIDATION', '请使用 multipart/form-data 上传');
    fs.mkdirSync(svc.releasesDir(), { recursive: true });
    const tmp = path.join(svc.releasesDir(), `.upload-${randomBytes(6).toString('hex')}.tmp`);
    const fields: Record<string, string> = {};
    let size = 0;
    let sha256 = '';
    let got = false;
    try {
      for await (const part of req.parts({ limits: { fileSize: svc.MAX_APK_MB * 1024 * 1024, files: 1 } })) {
        if (part.type === 'field') {
          if (typeof part.value === 'string') fields[part.fieldname] = part.value;
          continue;
        }
        if (part.fieldname !== 'apk' || got) {
          part.file.resume();
          continue;
        }
        got = true;
        const hash = createHash('sha256');
        const counter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            size += chunk.length;
            hash.update(chunk);
            cb(null, chunk);
          },
        });
        await pipeline(part.file, counter, fs.createWriteStream(tmp));
        if (part.file.truncated) throw new AppError('VALIDATION', `安装包超过 ${svc.MAX_APK_MB}MB`);
        sha256 = hash.digest('hex');
      }
      if (!got || size === 0) throw new AppError('VALIDATION', '缺少 apk 文件');
      const f = parse(fieldsSchema, fields);
      const row = svc.registerRelease({ versionCode: f.version_code, versionName: f.version_name, notes: f.notes, tmpPath: tmp, size, sha256 });
      return ok(reply, { release: svc.toView(row) }, 201);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  });

  app.get('/api/v1/admin/releases', async (req, reply) => {
    requireAdmin(req);
    return ok(reply, { items: svc.listReleases() });
  });

  app.post('/api/v1/admin/releases/:id/disable', async (req, reply) => {
    requireAdmin(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) throw new AppError('VALIDATION', '无效的 id');
    return ok(reply, { release: svc.toView(svc.setDisabled(id, true)) });
  });

  // ── 客户端 ──

  app.get('/api/v1/app/latest', async (req, reply) => {
    requireUserId(req);
    const r = svc.latestRelease();
    if (!r) return ok(reply, null);
    return ok(reply, {
      version_code: r.version_code,
      version_name: r.version_name,
      notes: r.notes,
      size: r.size,
      sha256: r.sha256,
      url: `/api/v1/app/releases/${r.version_code}.apk`,
    });
  });

  // 不要求登录：系统 DownloadManager 不带令牌。只能下载未停用版本，文件名由整数版本号决定。
  app.get('/api/v1/app/releases/:file', async (req, reply) => {
    const m = /^(\d{1,10})\.apk$/.exec((req.params as { file: string }).file);
    const r = m ? svc.downloadable(Number(m[1])) : null;
    if (!r) throw new AppError('NOT_FOUND', '安装包不存在');
    const file = svc.apkPath(r.version_code);
    const size = fs.statSync(file).size;
    reply
      .header('Content-Type', 'application/vnd.android.package-archive')
      .header('Accept-Ranges', 'bytes')
      .header('Content-Disposition', `attachment; filename="union-${r.version_name.replace(/[^\w.-]/g, '_')}.apk"`)
      .header('X-Content-Type-Options', 'nosniff');
    const range = svc.parseRange(req.headers.range, size);
    if (range === 'invalid') {
      return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    }
    if (range) {
      return reply
        .code(206)
        .header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
        .header('Content-Length', String(range.end - range.start + 1))
        .send(fs.createReadStream(file, { start: range.start, end: range.end }));
    }
    return reply.header('Content-Length', String(size)).send(fs.createReadStream(file));
  });
}
