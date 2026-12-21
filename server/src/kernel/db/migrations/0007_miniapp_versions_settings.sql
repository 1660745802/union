-- 小应用版本历史（回滚用）与通知偏好（P-C6）。
CREATE TABLE miniapp_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  manifest TEXT NOT NULL DEFAULT '{}',
  installed_at INTEGER NOT NULL,
  installed_by INTEGER,
  dir TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
  UNIQUE(slug, version, sha256)
);
CREATE INDEX idx_miniapp_versions_slug ON miniapp_versions(slug, installed_at DESC);

CREATE TABLE user_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notify_partner INTEGER NOT NULL DEFAULT 1,
  notify_event INTEGER NOT NULL DEFAULT 0,
  notify_capsule INTEGER NOT NULL DEFAULT 0,
  ntfy_topic TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

-- miniapps 当前版本指纹与回滚指针
ALTER TABLE miniapps ADD COLUMN version_sha256 TEXT;
ALTER TABLE miniapps ADD COLUMN prev_version TEXT;
ALTER TABLE miniapps ADD COLUMN etag TEXT;
