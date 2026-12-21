-- 0014_ai.sql — 服务端智能运营（站务助手、题库扩充、运营周报、公开内容温和审核）
-- 全部为服务端内部表：不下发给普通用户，不进入同步日志。

-- 题库：来源与停用标记（管理员可停用某道题；选题逻辑只取 disabled = 0）
ALTER TABLE questions ADD COLUMN source TEXT NOT NULL DEFAULT 'builtin';
ALTER TABLE questions ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;

-- 每次模型调用一行：只记时间、用途、成败、token 数，不存提示词与返回正文
CREATE TABLE ai_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,                              -- 站点时区 YYYY-MM-DD，用于每日限额
  purpose TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','ok','fail')),
  tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',                 -- 简短错误码（timeout / http_500 / parse …）
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_ai_runs_day ON ai_runs(day, purpose);

-- 周期性任务的完成记录（保证每周/每天只做一次，重启可恢复）
CREATE TABLE ai_jobs (
  job TEXT NOT NULL,
  period TEXT NOT NULL,                           -- 周一日期 / 日期
  status TEXT NOT NULL CHECK(status IN ('done','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_try_day TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (job, period)
);

-- 键值设置（小助手发帖开关、助手账号 id、审核游标）
CREATE TABLE ai_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 运营周报（仅管理员可读）
CREATE TABLE ai_weekly (
  week_start TEXT PRIMARY KEY,                    -- 该周周一 YYYY-MM-DD
  stats TEXT NOT NULL,                            -- 聚合数字 JSON
  suggestions TEXT NOT NULL,                      -- 3 条建议 JSON 数组
  created_at INTEGER NOT NULL
);

-- 公开内容的审核标记：只给管理员看，不删除、不通知作者
CREATE TABLE ai_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_uid TEXT NOT NULL UNIQUE,
  author_id INTEGER NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('ad','abuse')),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('open','dismissed','handled')) DEFAULT 'open',
  created_at INTEGER NOT NULL,
  resolved_by INTEGER,
  resolved_at INTEGER
);
CREATE INDEX idx_ai_flags_status ON ai_flags(status, id);

-- 按天计数（周报里的「报错数」：5xx 响应）
CREATE TABLE ops_counters (
  day TEXT NOT NULL,
  key TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);
