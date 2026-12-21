-- 早晚安打卡（P-C13）：同一用户同一天同一时段只留一条，重复提交返回已有记录。
CREATE TABLE greetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('morning','night')),
  day TEXT NOT NULL,              -- YYYY-MM-DD（实例时区）
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_greetings_user_kind_day ON greetings(user_id, kind, day);
