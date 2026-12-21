-- 归属与共享日程
-- 1) 情侣级条目记录发布时所属情侣（解绑后新伴侣看不到旧情侣内容；历史行回填作者当前 active 情侣）。
-- 2) 共享日程（P-C2）：is_plan=1 的条目 occurred_at 即计划时间，默认 couple 可见。
ALTER TABLE entries ADD COLUMN couple_id INTEGER;
ALTER TABLE entries ADD COLUMN is_plan INTEGER NOT NULL DEFAULT 0;

UPDATE entries
   SET couple_id = (
     SELECT c.id FROM couples c
      WHERE c.status = 'active' AND (c.user_a_id = entries.author_id OR c.user_b_id = entries.author_id)
      LIMIT 1
   )
 WHERE visibility = 'couple';

CREATE INDEX idx_entries_couple ON entries(couple_id, occurred_at DESC, id DESC)
  WHERE couple_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX idx_entries_plan ON entries(occurred_at) WHERE is_plan = 1 AND deleted_at IS NULL;
