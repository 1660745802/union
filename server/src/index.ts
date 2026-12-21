import 'dotenv/config';
import fs from 'node:fs';
import { loadConfig, validateStartupConfig } from './config.js';
import { initDb } from './kernel/db/index.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  validateStartupConfig(cfg);
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.mkdirSync(cfg.uploadsDir, { recursive: true });
  initDb(cfg.dbPath);

  const app = await buildApp();
  await app.listen({ host: '0.0.0.0', port: cfg.port });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
