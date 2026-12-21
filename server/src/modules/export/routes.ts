import type { FastifyInstance } from 'fastify';
import { AppError } from '../../kernel/errors.js';
import { requireUserId } from '../../kernel/http.js';
import {
  buildExportArchive,
  checkAndConsumeExportRateLimit,
  importUserArchive,
  MAX_IMPORT_ZIP_BYTES,
} from './service.js';

export async function exportRoutes(app: FastifyInstance): Promise<void> {
  // 支持直接上传 application/zip 二进制体，与 multipart/form-data 并存
  app.addContentTypeParser(
    'application/zip',
    { parseAs: 'buffer', bodyLimit: MAX_IMPORT_ZIP_BYTES },
    (_req, body, done) => {
      done(null, body);
    },
  );

  /**
   * GET /api/v1/export
   * 流式导出当前登录账号本人的全部数据为 zip（不整包读进内存），限流每用户 10 分钟 1 次。
   */
  app.get('/api/v1/export', async (req, reply) => {
    const userId = requireUserId(req);
    const { retryAfterSec } = checkAndConsumeExportRateLimit(userId);
    if (retryAfterSec > 0) {
      reply.header('retry-after', String(retryAfterSec));
      throw new AppError('RATE_LIMITED', '导出过于频繁，请 10 分钟后再试', { retry_after: retryAfterSec });
    }

    const archive = buildExportArchive(userId);
    reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="${archive.filename}"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff');
    return reply.send(archive.stream);
  });

  /**
   * POST /api/v1/import
   * 将导出包还原到当前登录账号（支持 multipart/form-data 字段 file 或 application/zip 原始字节）。
   */
  app.post('/api/v1/import', { bodyLimit: MAX_IMPORT_ZIP_BYTES }, async (req) => {
    const userId = requireUserId(req);
    const contentType = req.headers['content-type'] ?? '';
    let buf: Buffer;

    if (contentType.includes('multipart/form-data')) {
      const part = await req.file({ limits: { fileSize: MAX_IMPORT_ZIP_BYTES, files: 1 } });
      if (!part) throw new AppError('VALIDATION', '缺少导入文件（字段名 file）');
      buf = await part.toBuffer();
      if (part.file.truncated) throw new AppError('VALIDATION', '导入包不能超过 50MB');
    } else if (Buffer.isBuffer(req.body)) {
      buf = req.body;
    } else {
      throw new AppError('VALIDATION', '请使用 multipart/form-data（字段 file）或 application/zip 上传导出包');
    }

    return importUserArchive(userId, buf);
  });
}
