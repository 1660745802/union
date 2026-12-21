-- 情侣绑定互斥：一个用户最多属于一个 active 情侣（防 (1,2)+(2,3) 并存）。
-- 旧的单列 partial unique 只能挡"同一列重复"，挡不住交叉；改为触发器 + 规范序复合唯一索引。
DROP INDEX IF EXISTS idx_couple_active_a;
DROP INDEX IF EXISTS idx_couple_active_b;

CREATE TRIGGER couples_active_insert
BEFORE INSERT ON couples
WHEN NEW.status = 'active'
 AND EXISTS (
   SELECT 1 FROM couples c
    WHERE c.status = 'active'
      AND c.id <> NEW.id
      AND (c.user_a_id IN (NEW.user_a_id, NEW.user_b_id) OR c.user_b_id IN (NEW.user_a_id, NEW.user_b_id))
 )
BEGIN
  SELECT RAISE(ABORT, 'COUPLE_EXISTS');
END;

CREATE TRIGGER couples_active_update
BEFORE UPDATE ON couples
WHEN NEW.status = 'active'
 AND EXISTS (
   SELECT 1 FROM couples c
    WHERE c.status = 'active'
      AND c.id <> NEW.id
      AND (c.user_a_id IN (NEW.user_a_id, NEW.user_b_id) OR c.user_b_id IN (NEW.user_a_id, NEW.user_b_id))
 )
BEGIN
  SELECT RAISE(ABORT, 'COUPLE_EXISTS');
END;

-- 同一对用户同时只能有一个 active（与上面互补，兜住规范序上的重复行）。
CREATE UNIQUE INDEX idx_couple_pair_active
  ON couples(MIN(user_a_id, user_b_id), MAX(user_a_id, user_b_id))
  WHERE status = 'active';
