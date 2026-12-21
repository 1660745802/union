import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Db = Database.Database;

let db: Db | null = null;
let dbPath: string | null = null;

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * 打开数据库并前进式迁移（forward-only，每个迁移一个事务）。
 * 文件数据库启用 WAL；`:memory:` 用于测试。
 */
export function openDatabase(file: string): Db {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const conn = new Database(file);
  conn.pragma('journal_mode = WAL');
  conn.pragma('busy_timeout = 5000');
  // better-sqlite3 默认 foreign_keys=ON，所以迁移前必须显式关掉：SQLite 在事务内无法切换该 pragma，
  // 而 0018 需要重建 users 表（DROP TABLE 会触发子表外键检查）。
  conn.pragma('foreign_keys = OFF');
  migrate(conn);
  // 带着坏引用开外键会让之后的写入莫名失败：迁移后必须零违规，否则抛错（迁移本身已各自提交，需人工处理）
  const bad = conn.prepare('PRAGMA foreign_key_check').all();
  if (bad.length > 0) {
    conn.close();
    throw new Error(`迁移后外键检查失败（${bad.length} 处违规），拒绝启动：${JSON.stringify(bad.slice(0, 3))}`);
  }
  conn.pragma('foreign_keys = ON');
  return conn;
}

export function initDb(file: string): Db {
  if (db) {
    if (dbPath === file) return db;
    db.close();
  }
  db = openDatabase(file);
  dbPath = file;
  return db;
}

export function getDb(): Db {
  if (!db) throw new Error('[db] database not initialised: call initDb() first');
  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
    dbPath = null;
  }
}

function migrate(conn: Db): void {
  conn.exec(
    `CREATE TABLE IF NOT EXISTS migrations (
       version TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     )`,
  );
  const applied = new Set(
    (conn.prepare('SELECT version FROM migrations').all() as { version: string }[]).map((r) => r.version),
  );
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const run = conn.transaction(() => {
      conn.exec(sql);
      conn.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, ?)').run(version, Date.now());
    });
    run();
  }
}

// ── 提交后回调（after-commit hooks） ──
// 通知、推送等副作用必须在事务提交成功后才发生；回滚时注册的回调被丢弃。
let txDepth = 0;
let commitHooks: Array<() => void> = [];

/** 延迟到当前事务提交成功后执行；不在事务中则立即执行。 */
export function afterCommit(fn: () => void): void {
  if (txDepth === 0) {
    runHook(fn);
    return;
  }
  commitHooks.push(fn);
}

function runHook(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    console.warn(`[db] after-commit hook failed: ${(e as Error).message}`);
  }
}

/** 事务辅助：同步回调，异常回滚。最外层提交后依次执行 afterCommit 注册的回调。 */
export function tx<T>(fn: () => T, conn: Db = getDb()): T {
  const start = commitHooks.length;
  txDepth++;
  let result: T;
  try {
    result = conn.transaction(fn)();
  } catch (e) {
    // 内层 savepoint 或最外层事务回滚：丢弃本次注册的回调
    commitHooks.length = start;
    txDepth--;
    if (txDepth === 0) commitHooks = [];
    throw e;
  }
  txDepth--;
  if (txDepth === 0) {
    const pending = commitHooks;
    commitHooks = [];
    for (const hook of pending) runHook(hook);
  }
  return result;
}
