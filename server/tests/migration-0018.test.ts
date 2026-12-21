// 0018 在「有数据的库」上迁移：users 被子表引用，重建 users 时不能触发外键失败，数据与角色保留。
// （空 :memory: 库测不出这个问题；3100 上线前回归发现 FOREIGN KEY constraint failed。）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/kernel/db/index.js';

const MIG_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), '../src/kernel/db/migrations');
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'union-mig0018-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** 造一个停在 0017 的库，并塞入引用 users 的各类行。 */
function seedPre0018(file: string): void {
  const conn = new Database(file);
  conn.exec('CREATE TABLE migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (f >= '0018') break;
    conn.exec(fs.readFileSync(path.join(MIG_DIR, f), 'utf8'));
    conn.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, 0)').run(f.replace(/\.sql$/, ''));
  }
  conn.pragma('foreign_keys = ON');
  const now = 1_700_000_000;
  const user = conn.prepare(
    `INSERT INTO users (uid, username, password_hash, nickname, role, default_visibility, created_at, updated_at) VALUES (?, ?, 'h', ?, ?, 'couple', ?, ?)`,
  );
  const adminId = Number(user.run('u_admin', 'bot', '站务', 'admin', now, now).lastInsertRowid);
  const aId = Number(user.run('u_a', 'alice', '甲', 'member', now, now).lastInsertRowid);
  const bId = Number(user.run('u_b', 'bobby', '乙', 'member', now, now).lastInsertRowid);
  conn.prepare('UPDATE users SET invited_by = ? WHERE id IN (?, ?)').run(adminId, aId, bId);
  conn.prepare(`INSERT INTO invite_codes (code, created_by, used_by, created_at) VALUES ('c1', ?, ?, ?)`).run(adminId, aId, now);
  conn.prepare(`INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_at) VALUES (?, 'f', 'th', ?, ?)`).run(aId, now + 999, now);
  conn
    .prepare(`INSERT INTO couples (uid, user_a_id, user_b_id, requested_by, status, start_date, created_at) VALUES ('c_1', ?, ?, ?, 'active', '2024-01-01', ?)`)
    .run(aId, bId, aId, now);
  conn
    .prepare(
      `INSERT INTO entries (uid, author_id, kind, content, occurred_at, created_at, updated_at, updated_at_ms, visibility, source)
       VALUES ('e_1', ?, 'memo', '正文', ?, ?, ?, ?, 'public', 'web')`,
    )
    .run(aId, now, now, now, now * 1000);
  conn
    .prepare(`INSERT INTO attachments (uid, uploader_id, entry_uid, filename, mime_type, size_bytes, storage_key, created_at) VALUES ('a_1', ?, 'e_1', 'a.png', 'image/png', 3, 'uploads/x.png', ?)`)
    .run(aId, now);
  conn.close();
}

describe('0018_bot_role 在有数据的库上迁移', () => {
  it('行数不变、外键检查为空、admin 与角色保留、bot 角色可写入', () => {
    const file = path.join(dir, 'union.db');
    seedPre0018(file);

    const db = openDatabase(file); // 会跑 0018；之前的 bug：FOREIGN KEY constraint failed
    try {
      const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
      expect(n('users')).toBe(3);
      expect(n('invite_codes')).toBe(1);
      expect(n('refresh_tokens')).toBe(1);
      expect(n('couples')).toBe(1);
      expect(n('entries')).toBe(1);
      expect(n('attachments')).toBe(1);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1);

      const roles = db.prepare('SELECT username, role, invited_by FROM users ORDER BY id').all() as Array<{ username: string; role: string; invited_by: number | null }>;
      expect(roles.map((r) => [r.username, r.role])).toEqual([['bot', 'admin'], ['alice', 'member'], ['bobby', 'member']]);
      expect(roles[1]!.invited_by).toBe(1);

      // 子表的外键现在应指向 users（而不是改名后的旧表），且 bot 角色可写入
      const fk = db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'refresh_tokens'`).get() as { sql: string };
      expect(fk.sql).not.toContain('users_old');
      expect(fk.sql).not.toContain('users_new');
      db.prepare(`INSERT INTO users (uid, username, password_hash, role, created_at, updated_at) VALUES ('u_h', 'helper', '!', 'bot', 1, 1)`).run();
      // 唯一管理员索引仍在
      expect(() => db.prepare(`INSERT INTO users (uid, username, password_hash, role, created_at, updated_at) VALUES ('u_x', 'x2', '!', 'admin', 1, 1)`).run()).toThrow();
    } finally {
      db.close();
    }
  });

  it('迁移后外键仍有违规时拒绝启动（不带着坏引用开外键）', () => {
    const file = path.join(dir, 'bad.db');
    seedPre0018(file);
    // 制造孤儿引用：刷新令牌指向不存在的用户（关外键写入）
    const raw = new Database(file);
    raw.pragma('foreign_keys = OFF');
    raw.prepare(`INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_at) VALUES (9999, 'f2', 'th2', 1, 1)`).run();
    raw.close();
    expect(() => openDatabase(file)).toThrow(/外键检查失败/);
  });
});
