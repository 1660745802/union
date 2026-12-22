import 'dotenv/config';
import fs from 'node:fs';
import { loadConfig, validateStartupConfig } from './config.js';
import { closeDb, initDb } from './kernel/db/index.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  validateStartupConfig(cfg);
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.mkdirSync(cfg.uploadsDir, { recursive: true });
  initDb(cfg.dbPath);

  const app = await buildApp();
  const host = process.env.HOST?.trim() || '0.0.0.0';
  await app.listen({ host, port: cfg.port });
  app.log.info(
    { host, port: cfg.port, registration: cfg.allowRegistration, rateLimit: cfg.rateLimitEnabled },
    'union server started',
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    const forceExit = setTimeout(() => {
      app.log.error('shutdown timed out, forcing exit');
      try {
        closeDb();
      } catch {
        /* ignore */
      }
      process.exit(1);
    }, 8000);
    forceExit.unref();
    try {
      await app.close();
    } finally {
      closeDb();
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    app.log.error({ err: reason }, 'unhandledRejection');
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
