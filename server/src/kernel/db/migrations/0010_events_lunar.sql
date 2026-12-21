-- P-C5 纪念日增强：农历重复、提前 7 天 / 1 天提醒开关
ALTER TABLE events ADD COLUMN calendar TEXT NOT NULL DEFAULT 'solar' CHECK(calendar IN ('solar','lunar'));
ALTER TABLE events ADD COLUMN lunar_month INTEGER;        -- 1..12（闰月按正月份记）
ALTER TABLE events ADD COLUMN lunar_day INTEGER;          -- 1..30
ALTER TABLE events ADD COLUMN remind_7 INTEGER NOT NULL DEFAULT 1;
ALTER TABLE events ADD COLUMN remind_1 INTEGER NOT NULL DEFAULT 1;
