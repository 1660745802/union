import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.js';
import { getDb } from './kernel/db/index.js';
import { installAuthHook, installErrorHandling, ok } from './kernel/http.js';
import { identityRoutes } from './modules/identity/routes.js';
import { socialRoutes } from './modules/social/routes.js';
import { entriesRoutes } from './modules/entries/routes.js';
import { mediaRoutes } from './modules/media/routes.js';
import { syncRoutes } from './modules/sync/routes.js';
import { miniappRoutes } from './modules/miniapps/routes.js';
import { ritualRoutes } from './modules/rituals/routes.js';
import { ensureBuiltinQuestions } from './modules/rituals/service.js';
import { purgeOrphanAttachments } from './modules/media/service.js';
import { notifyRoutes } from './modules/notify/routes.js';
import { greetingRoutes } from './modules/greetings/routes.js';
import { exportRoutes } from './modules/export/routes.js';
import { runNotifyTick } from './modules/notify/service.js';
import { releasesRoutes } from './modules/releases/routes.js';
import { aiRoutes, aiJob } from './modules/ai/index.js';
import { startScheduler } from './kernel/scheduler.js';
import compress from '@fastify/compress';
import { installWebStatic } from './kernel/static.js';

export async function buildApp(): Promise<FastifyInstance> {
  const cfg = config();
  const app = Fastify({
    logger: cfg.nodeEnv === 'test' ? false : { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: 'loopback', // 只信任来自本机反代的转发头，不信任远端客户端伪造的 X-Forwarded-For 链
  });

  // CORS：默认不放行任何跨域（同源部署不需要 CORS）；配置白名单时只反射白名单来源。
  // 不再使用 origin:true + credentials:true（会反射任意来源，等于没有 CORS 策略）。
  await app.register(cors, {
    origin: cfg.corsOrigins.length ? cfg.corsOrigins : false,
    credentials: false,
  });
  // 只压文本类响应；SSE（text/event-stream）、图片、APK、zip 不碰，避免缓冲实时流
  await app.register(compress, {
    global: true,
    threshold: 1024,
    encodings: ['br', 'gzip'],
    customTypes: /^(application\/(json|javascript)|text\/(html|css|javascript|plain)|image\/svg\+xml)/,
  });
  await app.register(multipart, { limits: { fileSize: cfg.maxUploadMb * 1024 * 1024, files: 1 } });
  // S3：限流只作用于 /api/ 下的写接口与认证接口（认证接口在路由上有更严的单独上限）。
  // 静态资源（/assets、/icon.svg、SPA 页面）、小应用页面（/miniapps/*、/sdk/*）与 /api 读请求豁免，
  // 否则同一 IP 首次加载一个页面的几十个资源就可能 429。
  await app.register(rateLimit, {
    max: cfg.rateLimitMax,
    timeWindow: '1 minute',
    global: cfg.rateLimitEnabled,
    hook: 'preHandler',
    allowList: (req) => !isLimitedRequest(req.method, req.url),
  });

  // 基础安全响应头：无 Helmet 依赖的最小集合
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    return payload;
  });

  installErrorHandling(app);
  // 内置题库幂等灌库（首次启动写入）
  try {
    ensureBuiltinQuestions();
  } catch (e) {
    app.log.warn(`题库初始化失败: ${(e as Error).message}`);
  }
  installAuthHook(app);

  app.get('/health', async (_req, reply) => {
    try {
      getDb().prepare('SELECT 1').get();
      return ok(reply, { status: 'ok', version: '0.1.0' });
    } catch {
      return reply.code(503).send({ error: { code: 'UNAVAILABLE', message: 'database unavailable' } });
    }
  });

  await app.register(aiRoutes); // 先注册：它的 5xx 计数钩子要覆盖后面所有路由
  await app.register(identityRoutes);
  await app.register(socialRoutes);
  await app.register(entriesRoutes);
  await app.register(mediaRoutes);
  await app.register(syncRoutes);
  await app.register(miniappRoutes);
  await app.register(ritualRoutes);
  await app.register(notifyRoutes);
  await app.register(greetingRoutes);
  await app.register(exportRoutes);
  await app.register(releasesRoutes);
  // 定时任务（测试环境不启动，测试直接调用函数）
  if (cfg.nodeEnv !== 'test') {
    const stop = startScheduler(
      [
        { name: 'purge-orphan-attachments', everyMs: 60 * 60_000, run: () => purgeOrphanAttachments() },
        { name: 'notify-tick', everyMs: 60 * 60_000, run: () => runNotifyTick() },
        aiJob,
      ],
      (m) => app.log.warn(m),
    );
    app.addHook('onClose', async () => stop());
  }

  await installWebStatic(app);

  return app;
}

/** 是否计入限流：仅 /api/ 下的非只读请求。 */
export function isLimitedRequest(method: string, url: string): boolean {
  if (!url.startsWith('/api/')) return false;
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}
