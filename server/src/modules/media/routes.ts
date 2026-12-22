import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireUserId, viewerOf } from '../../kernel/http.js';
import { AppError } from '../../kernel/errors.js';
import { config } from '../../config.js';
import { getDb } from '../../kernel/db/index.js';
import { localDisk } from '../../kernel/storage.js';
import * as svc from './service.js';

const attachSchema = z.object({ attachment_uids: z.array(z.string().max(32)).min(1).max(20) });

export async function mediaRoutes(app: FastifyInstance): Promise<void> {
  // 上传（multipart/form-data，字段名 file）
  app.post('/api/v1/attachments', async (req, reply) => {
    const userId = requireUserId(req);
    if (!req.isMultipart()) throw new AppError('VALIDATION', '请使用 multipart/form-data 上传');
    const file = await req.file({ limits: { fileSize: config().maxUploadMb * 1024 * 1024 } });
    if (!file) throw new AppError('VALIDATION', '缺少文件');
    const data = await file.toBuffer();
    if (data.length === 0) throw new AppError('VALIDATION', '文件为空');
    if (file.file.truncated) throw new AppError('VALIDATION', `文件超过 ${config().maxUploadMb}MB`);
    // client_id 可放查询参数或表单字段（字段须在文件之前）
    const field = (file.fields as Record<string, { value?: unknown } | undefined>)['client_id'];
    const clientId = (req.query as { client_id?: string }).client_id ?? (typeof field?.value === 'string' ? field.value : null);
    const out = svc.createAttachment(userId, {
      filename: file.filename,
      mimeType: file.mimetype,
      data,
      clientId,
    });
    return ok(reply, out, 201);
  });

  // 取流（鉴权继承所属条目可见性；流式输出并支持 Range 断点/音视频拖动，不把大文件读入内存）
  app.get('/api/v1/attachments/:uid', async (req, reply) => {
    const viewerId = viewerOf(req);
    const uid = (req.params as { uid: string }).uid;
    const { row, size } = svc.resolveAttachmentFile(viewerId, uid);
    const inline = svc.isImageMime(row.mime_type) || /^video\//.test(row.mime_type) || /^audio\//.test(row.mime_type);
    reply
      .header('Content-Type', row.mime_type)
      .header('Accept-Ranges', 'bytes')
      // 解绑/屏蔽/重新上锁后旧图不能留在浏览器缓存
      .header('Cache-Control', 'no-store')
      // 非媒体（pdf/zip/文本）强制下载，不在浏览器里渲染
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.filename)}`)
      // 存储型 XSS 纵深：即使类型被绕过，也不给脚本执行环境
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('X-Content-Type-Options', 'nosniff');

    const range = req.headers.range;
    if (range && size > 0) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2] || 0));
        const end = m[2] && m[1] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start >= size || start > end || Number.isNaN(start) || Number.isNaN(end)) {
          return reply.code(416).header('Content-Range', `bytes */${size}`).send();
        }
        reply
          .code(206)
          .header('Content-Range', `bytes ${start}-${end}/${size}`)
          .header('Content-Length', String(end - start + 1));
        return reply.send(localDisk.readStream(row.storage_key, { start, end }));
      }
    }
    reply.header('Content-Length', String(size));
    return reply.send(localDisk.readStream(row.storage_key));
  });

  // 头像/昵称图片：头像被活跃用户引用时任意人可读（流式输出只读公开资料图）
  app.get('/api/v1/avatars/:uid', async (req, reply) => {
    const uid = (req.params as { uid: string }).uid;
    const att = svc.getAttachmentRow(uid);
    if (!att) throw new AppError('NOT_FOUND', '附件不存在');
    const used = getDb().prepare(`SELECT 1 AS x FROM users WHERE avatar_attachment_uid = ? AND status = 'active'`).get(uid);
    if (!used || !localDisk.exists(att.storage_key)) throw new AppError('NOT_FOUND', '附件不存在');
    const size = localDisk.stat(att.storage_key).size;
    reply
      .header('Content-Type', att.mime_type)
      .header('Content-Length', String(size))
      .header('Cache-Control', 'public, max-age=86400')
      // 头像是公开资料图，加 CSP/sandbox 防被当作脚本载体
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('X-Content-Type-Options', 'nosniff');
    return reply.send(localDisk.readStream(att.storage_key));
  });

  app.post('/api/v1/entries/:uid/attachments', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(attachSchema, req.body);
    return ok(reply, svc.attachToEntry(userId, (req.params as { uid: string }).uid, body.attachment_uids));
  });

  app.delete('/api/v1/entries/:uid/attachments/:auid', async (req, reply) => {
    const userId = requireUserId(req);
    const p = req.params as { uid: string; auid: string };
    return ok(reply, svc.detachFromEntry(userId, p.uid, p.auid));
  });

  app.delete('/api/v1/attachments/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.deleteAttachment(userId, (req.params as { uid: string }).uid));
  });
}
