-- 0004_rituals.sql — 仪式：纪念日、99 件小事、今日一问

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  couple_id INTEGER NOT NULL REFERENCES couples(id),
  title TEXT NOT NULL,
  date TEXT NOT NULL,                    -- YYYY-MM-DD
  kind TEXT NOT NULL DEFAULT 'anniversary' CHECK(kind IN ('anniversary','custom')),
  repeat INTEGER NOT NULL DEFAULT 1,     -- 1=每年重复，0=仅一次
  remind_days INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_events_couple ON events(couple_id, date);

CREATE TABLE wishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  couple_id INTEGER NOT NULL REFERENCES couples(id),
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER,
  done_by INTEGER REFERENCES users(id),
  entry_uid TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_wishes_couple ON wishes(couple_id, sort, id);

CREATE TABLE questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  text TEXT NOT NULL,
  builtin INTEGER NOT NULL DEFAULT 1,    -- 1=内置题库，0=用户自定义
  created_by INTEGER REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_questions_builtin ON questions(builtin, id);

-- 每天给每对情侣分配一道题（保证双方同日同题，且不会重复抽到近期做过的题）
CREATE TABLE couple_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  couple_id INTEGER NOT NULL REFERENCES couples(id),
  day TEXT NOT NULL,                     -- YYYY-MM-DD（按站点时区）
  question_id INTEGER NOT NULL REFERENCES questions(id),
  created_at INTEGER NOT NULL,
  UNIQUE(couple_id, day)
);
CREATE INDEX idx_couple_questions_couple ON couple_questions(couple_id, day);

CREATE TABLE question_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  couple_id INTEGER NOT NULL REFERENCES couples(id),
  question_id INTEGER NOT NULL REFERENCES questions(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  answer TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(couple_id, question_id, user_id)
);
CREATE INDEX idx_question_answers_q ON question_answers(couple_id, question_id);
