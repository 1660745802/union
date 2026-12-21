import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 托管 web 构建产物：同源部署时无需另起 web 服务。
 * 未构建 web 时静默跳过（API 仍可单独运行）。
 */
export async function installWebStatic(app: FastifyInstance): Promise<void> {
  const root = process.env.WEB_DIR ?? fileURLToPath(new URL('../../../web/dist', import.meta.url));
  if (!existsSync(root)) {
    app.log.warn(`web 静态目录不存在（${root}），只提供 API`);
    return;
  }
  const staticPlugin = (await import('@fastify/static')).default;
  await app.register(staticPlugin, { root, wildcard: false, index: ['index.html'] });

  // SPA 回退：非 API 的页面请求返回 index.html（API 交给统一的 404 处理器）
  app.get('/*', async (req, reply) => {
    const isApi = req.url.startsWith('/api/') || req.url === '/health';
    if (isApi) return reply.callNotFound();
    if (!(req.headers.accept ?? '').includes('text/html')) return reply.callNotFound();
    return reply.sendFile('index.html');
  });
}
