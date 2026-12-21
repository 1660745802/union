-- 0016_ai_copy.sql — 服务端预生成文案库（0014 已在部分库应用过，所以单独一个迁移）
-- 预生成文案库（通知变体、起笔提示、小助手帖文）：批量生成、存库、离线读取；管理员可停用
CREATE TABLE ai_copy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                             -- notify_page / notify_plan / notify_remind / prompt / helper_post
  text TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT '',                   -- helper_post 用：对应的节日/节气名
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_ai_copy_kind ON ai_copy(kind, disabled, id);
