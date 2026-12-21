-- 0018_bot_role.sql — users.role 允许 'bot'（站务小助手账号），Web 靠 author.is_bot 识别其发帖
-- 注意：本文件在迁移阶段执行，外键处于关闭状态（见 kernel/db/index.ts openDatabase）。
-- 重建步骤刻意「建新表→删旧表→RENAME 改名」：最后一次 RENAME 会把子表 REFERENCES 改写到 users。
CREATE TABLE users_new_0018 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  avatar_attachment_uid TEXT,
  bio TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK(role IN ('admin','member','bot')) DEFAULT 'member',
  status TEXT NOT NULL CHECK(status IN ('active','disabled')) DEFAULT 'active',
  default_visibility TEXT NOT NULL
       CHECK(default_visibility IN ('public','registered','friends','couple','private')) DEFAULT 'couple',
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  solo_mode INTEGER NOT NULL DEFAULT 0,
  invited_by INTEGER REFERENCES users(id)
);

INSERT INTO users_new_0018 (id, uid, username, password_hash, nickname, avatar_attachment_uid, bio, role, status, default_visibility, token_version, created_at, updated_at, solo_mode, invited_by)
  SELECT id, uid, username, password_hash, nickname, avatar_attachment_uid, bio, role, status, default_visibility, token_version, created_at, updated_at, solo_mode, invited_by FROM users;

DROP TABLE users;
ALTER TABLE users_new_0018 RENAME TO users;

CREATE UNIQUE INDEX idx_users_single_admin ON users(role) WHERE role = 'admin';
CREATE INDEX idx_users_invited_by ON users(invited_by);
