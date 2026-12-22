-- 高频查询复合索引：拉黑反查、情侣右端查询、广场/时间线/回收站/小助手筛选
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked_id);
CREATE INDEX IF NOT EXISTS idx_couples_user_b_status ON couples(user_b_id, status);
CREATE INDEX IF NOT EXISTS idx_entries_vis_state_occ ON entries(visibility, state, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_entries_author_deleted ON entries(author_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_entries_author_source_created ON entries(author_id, source, created_at);
