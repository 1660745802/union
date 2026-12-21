import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireUserId, viewerOf } from '../../kernel/http.js';
import { AppError } from '../../kernel/errors.js';
import { config } from '../../config.js';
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

  // 取流（鉴权继承所属条目可见性）
  app.get('/api/v1/attachments/:uid', async (req, reply) => {
    const viewerId = viewerOf(req);
    const uid = (req.params as { uid: string }).uid;
    const { row, data } = svc.readAttachment(viewerId, uid);
    const inline = svc.isImageMime(row.mime_type) || /^video\//.test(row.mime_type) || /^audio\//.test(row.mime_type);
    reply
      .header('Content-Type', row.mime_type)
      .header('Content-Length', String(data.length))
      // 解绑/屏蔽/重新上锁后旧图不能留在浏览器缓存
      .header('Cache-Control', 'no-store')
      // 非媒体（pdf/zip/文本）强制下载，不在浏览器里渲染
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.filename)}`)
      // 存储型 XSS 纵深：即使类型被绕过，也不给脚本执行环境
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('X-Content-Type-Options', 'nosniff');
    return reply.send(data);
  });

  // 头像/昵称图片：头像被引用时任意人可读（只读的公开资料图）
  app.get('/api/v1/avatars/:uid', async (req, reply) => {
    const uid = (req.params as { uid: string }).uid;
    const { getAttachmentRow } = await import('./service.js');
    const { getDb } = await import('../../kernel/db/index.js');
    const { localDisk } = await import('../../kernel/storage.js');
    const att = getAttachmentRow(uid);
    if (!att) throw new AppError('NOT_FOUND', '附件不存在');
    const used = getDb().prepare('SELECT 1 AS x FROM users WHERE avatar_attachment_uid = ?').get(uid);
    if (!used || !localDisk.exists(att.storage_key)) throw new AppError('NOT_FOUND', '附件不存在');
    reply
      .header('Content-Type', att.mime_type)
      .header('Cache-Control', 'public, max-age=86400')
      // 头像是公开资料图，加 CSP/sandbox 防被当作脚本载体
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('X-Content-Type-Options', 'nosniff');
    return reply.send(localDisk.read(att.storage_key));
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
