-- 0001_init: core schema (identity + social + entries + media + sync)

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  avatar_attachment_uid TEXT,
  bio TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK(role IN ('admin','member')) DEFAULT 'member',
  status TEXT NOT NULL CHECK(status IN ('active','disabled')) DEFAULT 'active',
  default_visibility TEXT NOT NULL
       CHECK(default_visibility IN ('public','registered','friends','couple','private')) DEFAULT 'couple',
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE invite_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  used_by INTEGER REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  family_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_refresh_family ON refresh_tokens(family_id);
CREATE INDEX idx_refresh_user ON refresh_tokens(user_id);

-- social ─────────────────────────────────────────────
CREATE TABLE couples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  user_a_id INTEGER NOT NULL REFERENCES users(id),
  user_b_id INTEGER NOT NULL REFERENCES users(id),
  requested_by INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','active','ended')) DEFAULT 'pending',
  start_date TEXT,
  unbind_requested_by INTEGER,
  unbind_requested_at INTEGER,
  created_at INTEGER NOT NULL,
  accepted_at INTEGER,
  ended_at INTEGER,
  CHECK (user_a_id <> user_b_id)
);
CREATE UNIQUE INDEX idx_couple_active_a ON couples(user_a_id) WHERE status = 'active';
CREATE UNIQUE INDEX idx_couple_active_b ON couples(user_b_id) WHERE status = 'active';
CREATE INDEX idx_couple_pair ON couples(user_a_id, user_b_id, status);

CREATE TABLE friend_relations (
  user_low_id INTEGER NOT NULL REFERENCES users(id),
  user_high_id INTEGER NOT NULL REFERENCES users(id),
  requested_by INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted')) DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  accepted_at INTEGER,
  PRIMARY KEY (user_low_id, user_high_id),
  CHECK (user_low_id < user_high_id)
);

CREATE TABLE user_blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id),
  blocked_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

-- entries ────────────────────────────────────────────
CREATE TABLE entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  author_id INTEGER NOT NULL REFERENCES users(id),
  parent_uid TEXT,
  kind TEXT NOT NULL DEFAULT 'memo'
       CHECK(kind IN ('memo','capsule','question','wish_done','milestone','comment')),
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  occurred_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  visibility TEXT NOT NULL
       CHECK(visibility IN ('public','registered','friends','couple','private')) DEFAULT 'couple',
  state TEXT NOT NULL CHECK(state IN ('normal','archived')) DEFAULT 'normal',
  pinned INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  location_name TEXT,
  lat REAL,
  lng REAL,
  mood TEXT NOT NULL DEFAULT '',
  refs TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'web'
       CHECK(source IN ('web','android','import','system','ai','miniapp')),
  source_uid TEXT,
  client_id TEXT,
  deleted_at INTEGER
);
CREATE INDEX idx_entries_author_time ON entries(author_id, occurred_at DESC, id DESC)
  WHERE parent_uid IS NULL AND deleted_at IS NULL AND state = 'normal';
CREATE UNIQUE INDEX idx_entries_source ON entries(author_id, source_uid) WHERE source_uid IS NOT NULL;
CREATE UNIQUE INDEX idx_entries_client ON entries(author_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX idx_entries_parent ON entries(parent_uid) WHERE parent_uid IS NOT NULL;
CREATE INDEX idx_entries_time ON entries(occurred_at DESC, id DESC) WHERE parent_uid IS NULL AND deleted_at IS NULL;

CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE entry_tags (
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  tag_id INTEGER NOT NULL REFERENCES tags(id),
  PRIMARY KEY (entry_id, tag_id)
);

CREATE TABLE reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  stamp TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(entry_id, user_id, stamp)
);

-- media ──────────────────────────────────────────────
CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  uploader_id INTEGER NOT NULL REFERENCES users(id),
  entry_uid TEXT,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  storage_key TEXT NOT NULL,
  thumb_key TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_attachments_entry ON attachments(entry_uid);
CREATE INDEX idx_attachments_uploader ON attachments(uploader_id);

-- sync ───────────────────────────────────────────────
CREATE TABLE change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL
       CHECK(entity IN ('entry','reaction','event','wish','question','attachment','miniapp','profile','couple','friend')),
  entity_uid TEXT NOT NULL,
  op TEXT NOT NULL CHECK(op IN ('upsert','delete')),
  author_id INTEGER,
  couple_id INTEGER,
  visibility TEXT,
  actor_id INTEGER,
  changed_at_ms INTEGER NOT NULL
);
CREATE INDEX idx_change_entity ON change_log(entity, seq);
CREATE INDEX idx_change_author ON change_log(author_id, seq);

CREATE TABLE sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL DEFAULT 1
);
INSERT INTO sync_meta (id, rev) VALUES (1, 1);
