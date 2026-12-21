-- P-C6：推送去重日志（同一事件只推一次）
CREATE TABLE notify_log (
  key TEXT PRIMARY KEY,           -- 例如 event:<uid>:<date>:7d、capsule:<uid>
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('partner','event','capsule','test')),
  sent_at INTEGER NOT NULL
);
CREATE INDEX idx_notify_log_user ON notify_log(user_id, sent_at);
