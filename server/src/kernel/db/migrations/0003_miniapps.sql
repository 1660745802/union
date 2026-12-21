-- 双人 H5 小应用平台：注册表（实例级）+ 状态/分数/授权（按情侣或个人隔离）

CREATE TABLE miniapps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  entry TEXT NOT NULL DEFAULT 'index.html',
  icon TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'game',
  mode TEXT NOT NULL DEFAULT 'solo'
       CHECK(mode IN ('solo','async','realtime','same-screen')),
  orientation TEXT NOT NULL DEFAULT 'portrait',
  capabilities TEXT NOT NULL DEFAULT '[]',
  manifest TEXT NOT NULL DEFAULT '{}',
  storage_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  installed_by INTEGER REFERENCES users(id),
  installed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- scope_id > 0：情侣 id；scope_id < 0：-user_id（未绑定用户的个人应用）
CREATE TABLE miniapp_state (
  miniapp_uid TEXT NOT NULL REFERENCES miniapps(uid) ON DELETE CASCADE,
  scope_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (miniapp_uid, scope_id, key)
);

CREATE TABLE miniapp_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  miniapp_uid TEXT NOT NULL REFERENCES miniapps(uid) ON DELETE CASCADE,
  scope_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  score REAL NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_miniapp_scores ON miniapp_scores(miniapp_uid, scope_id, score DESC);

CREATE TABLE miniapp_grants (
  miniapp_uid TEXT NOT NULL REFERENCES miniapps(uid) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  capability TEXT NOT NULL,
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (miniapp_uid, user_id, capability)
);
