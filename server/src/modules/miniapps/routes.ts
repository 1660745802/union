import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../../kernel/errors.js';
import { ok, parse, requireAdmin, requireUserId, viewerOf } from '../../kernel/http.js';
import { config } from '../../config.js';
import { installApp as installAppSvc } from './service.js';
import * as svc from './service.js';
import { SDK_JS } from './sdk.js';
import { bridgeSpecJson } from './bridge.js';

const stateSchema = z.object({
  key: z.string().min(1).max(64),
  value: z.string().max(65536),
  expected_rev: z.number().int().nonnegative().nullable().optional(),
});
const scoreSchema = z.object({ score: z.number().finite(), meta: z.record(z.unknown()).nullable().optional() });
const grantSchema = z.object({ capability: z.string().min(1).max(24) });
const postSchema = z.object({
  content: z.string().min(1).max(500),
  attachment_uids: z.array(z.string().max(32)).max(3).optional(),
});
const eventSchema = z.object({ payload: z.unknown() });

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

function safeJoin(root: string, rel: string): string {
  const target = path.resolve(root, '.' + path.sep + rel);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new AppError('NOT_FOUND', '文件不存在');
  }
  return target;
}

export async function miniappRoutes(app: FastifyInstance): Promise<void> {
  // 小应用 SDK（宿主用，注入到 iframe 前由父页面加载；也可被应用直接 import）
  app.get('/sdk/union.js', async (_req, reply) => {
    return reply.type('text/javascript; charset=utf-8').send(SDK_JS);
  });

  // 桥协议表（方法与能力的唯一事实来源）：宿主按它做授权门控与参数校验
  const bridgeJson = bridgeSpecJson();
  const bridgeEtag = `"bridge-${crypto.createHash('sha1').update(bridgeJson).digest('hex').slice(0, 16)}"`;
  app.get('/sdk/bridge.json', async (req, reply) => {
    if (req.headers['if-none-match'] === bridgeEtag) {
      return reply.code(304).header('ETag', bridgeEtag).header('Cache-Control', 'no-cache').send();
    }
    return reply
      .type('application/json; charset=utf-8')
      .header('ETag', bridgeEtag)
      .header('Cache-Control', 'no-cache')
      .send(bridgeJson);
  });

  // 静态文件：/miniapps/<slug>/<path>，用于 Web iframe 与 Android WebViewAssetLoader
  app.get('/miniapps/:slug/*', async (req, reply) => {
    const p = req.params as { slug: string; '*': string };
    const row = svc.appExists(p.slug);
    if (!row) throw new AppError('NOT_FOUND', '小应用不存在');
    const rel = p['*'] || row.entry;
    const root = path.join(configuredDataDir(), 'miniapps', p.slug);
    const target = safeJoin(root, rel);
    if (!fs.existsSync(target)) throw new AppError('NOT_FOUND', '文件不存在');
    const stat = fs.statSync(target);
    if (!stat.isFile()) throw new AppError('NOT_FOUND', '文件不存在');
    const ext = path.extname(target).toLowerCase();
    const etag = `"miniapp-${row.version_sha256 ?? '0'}"`;
    if (req.headers['if-none-match'] === etag) {
      return reply.code(304).header('ETag', etag).header('Cache-Control', 'no-cache').send();
    }
    return reply
      .header('Content-Type', MIME[ext] ?? 'application/octet-stream')
      .header('Content-Length', String(stat.size))
      .header('X-Content-Type-Options', 'nosniff')
      // 包内文件用 sha256 做 ETag；入口 HTML 与 manifest 必须每次协商，其余资源也协商（URL 不带版本号，不能 immutable）
      .header('Cache-Control', 'no-cache')
      .header('ETag', etag)
      // 应用内只允许访问自己的资源，杜绝外传（能力一律经宿主桥）；
      // HTML 响应额外加 sandbox allow-scripts，确保即便在浏览器顶层标签页直接打开也处于不透明源，读不到主站 localStorage 令牌
      .header(
        'Content-Security-Policy',
        `default-src 'self' data: blob:; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' data: blob:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'self'${ext === '.html' || ext === '.htm' ? '; sandbox allow-scripts' : ''}`,
      )
      .send(fs.createReadStream(target));
  });

  app.get('/api/v1/miniapps', async (req, reply) => {
    const userId = requireUserId(req);
    const includeDisabled = (req.query as { all?: string }).all === '1' && req.requester?.role === 'admin';
    return ok(reply, { items: svc.listApps(userId, includeDisabled) });
  });

  app.get('/api/v1/miniapps/:slug', async (req, reply) => {
    const viewerId = viewerOf(req);
    const slug = (req.params as { slug: string }).slug;
    return ok(reply, svc.getApp(slug, viewerId));
  });

  app.get('/api/v1/miniapps/:slug/versions', async (req, reply) => {
    requireAdmin(req);
    return ok(reply, { items: svc.listVersions((req.params as { slug: string }).slug) });
  });
  app.post('/api/v1/miniapps/:slug/rollback', async (req, reply) => {
    const adminId = requireAdmin(req);
    const slug = (req.params as { slug: string }).slug;
    const version = (req.body as { version?: string } | undefined)?.version;
    return ok(reply, svc.rollbackApp(adminId, slug, version));
  });
  app.post('/api/v1/miniapps/install', async (req, reply) => {
    const adminId = requireAdmin(req);
    const file = await (
      req as unknown as { file: () => Promise<{ filename: string; file: { truncated?: boolean }; toBuffer: () => Promise<Buffer> } | undefined> }
    ).file();
    if (!file) throw new AppError('VALIDATION', '缺少上传文件');
    const data = await file.toBuffer();
    if (file.file?.truncated) throw new AppError('VALIDATION', '上传文件超过大小上限');
    const app = await installAppSvc(adminId, { filename: file.filename, data });
    return ok(reply, app, 201);
  });

  app.post('/api/v1/miniapps/:slug/enabled', async (req, reply) => {
    const adminId = requireAdmin(req);
    const slug = (req.params as { slug: string }).slug;
    const body = parse(z.object({ enabled: z.boolean() }), req.body);
    return ok(reply, svc.setEnabled(adminId, slug, body.enabled));
  });

  // 状态 KV
  app.get('/api/v1/miniapps/:slug/state', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, { state: svc.getState(userId, (req.params as { slug: string }).slug) });
  });
  app.put('/api/v1/miniapps/:slug/state', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(stateSchema, req.body);
    const slug = (req.params as { slug: string }).slug;
    return ok(reply, svc.setState(userId, slug, body.key, body.value, body.expected_rev ?? null));
  });
  app.delete('/api/v1/miniapps/:slug/state', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.clearState(userId, (req.params as { slug: string }).slug));
  });

  // 分数
  app.post('/api/v1/miniapps/:slug/scores', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(scoreSchema, req.body);
    const slug = (req.params as { slug: string }).slug;
    return ok(reply, svc.submitScore(userId, slug, body.score, body.meta ?? null), 201);
  });
  app.get('/api/v1/miniapps/:slug/scores', async (req, reply) => {
    const userId = requireUserId(req);
    const q = req.query as { limit?: string };
    const limit = q.limit ? Number(q.limit) : 20;
    return ok(reply, { items: svc.listScores(userId, (req.params as { slug: string }).slug, limit) });
  });

  // 能力授权
  app.post('/api/v1/miniapps/:slug/grants', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(grantSchema, req.body);
    return ok(reply, svc.grantCapability(userId, (req.params as { slug: string }).slug, body.capability), 201);
  });
  app.get('/api/v1/miniapps/:slug/grants', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, { capabilities: svc.listGrants(userId, (req.params as { slug: string }).slug) });
  });
  app.delete('/api/v1/miniapps/:slug/grants/:capability', async (req, reply) => {
    const userId = requireUserId(req);
    const p = req.params as { slug: string; capability: string };
    return ok(reply, svc.revokeCapability(userId, p.slug, p.capability));
  });

  // 能力：随机照片
  app.get('/api/v1/miniapps/:slug/photos/random', async (req, reply) => {
    const userId = requireUserId(req);
    const q = req.query as { count?: string };
    const count = q.count ? Number(q.count) : 1;
    return ok(reply, { items: svc.photosRandom(userId, (req.params as { slug: string }).slug, count) });
  });

  // 能力：投递到并集时间轴（固定 couple 可见）
  app.post('/api/v1/miniapps/:slug/timeline', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(postSchema, req.body);
    return ok(reply, svc.timelinePost(userId, (req.params as { slug: string }).slug, body.content, body.attachment_uids ?? []), 201);
  });

  // 实时：SSE 订阅 + 发布（同作用域双人）
  app.get('/api/v1/miniapps/:slug/events', async (req, reply) => {
    const userId = requireUserId(req);
    const slug = (req.params as { slug: string }).slug;
    const res = reply.raw;
    const sub = {
      write: (chunk: string) => {
        try {
          res.write(chunk);
        } catch {
          /* 连接已断 */
        }
      },
      close: () => {
        res.end();
      },
    };
    // 先 subscribe 再 hijack/writeHead，避免头部已发却订阅失败的窗口
    const { leave } = svc.subscribe(userId, slug, sub);
    reply.hijack();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 3000\n\n`);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* ignore */
      }
    }, 25000);
    heartbeat.unref();
    const cleanup = () => {
      clearInterval(heartbeat);
      leave();
      try {
        res.end();
      } catch {
        /* ignore */
      }
    };
    sub.close = cleanup;
    req.raw.on('close', cleanup);
    return reply;
  });

  app.addHook('onClose', async () => {
    svc.disconnectAll();
  });

  app.post('/api/v1/miniapps/:slug/events', async (req, reply) => {
    const userId = requireUserId(req);
    const slug = (req.params as { slug: string }).slug;
    const body = parse(eventSchema, req.body);
    return ok(reply, svc.publish(userId, slug, body.payload ?? null));
  });

  app.get('/api/v1/miniapps/:slug/presence', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.roomPresence(userId, (req.params as { slug: string }).slug));
  });
}

function configuredDataDir(): string {
  return config().dataDir;
}
