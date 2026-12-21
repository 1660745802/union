-- 可见性收敛为三档：public / couple / private。
-- registered、friends 全部并入 public（含评论：评论与条目同表）。
-- 表上的 CHECK 约束保持原样（仍允许旧值但应用层不再写入），无需重建表。
-- friend_relations 表与数据保留，不再被读取。
UPDATE entries SET visibility = 'public' WHERE visibility IN ('registered', 'friends');
UPDATE users SET default_visibility = 'public' WHERE default_visibility IN ('registered', 'friends');
UPDATE change_log SET visibility = 'public' WHERE visibility IN ('registered', 'friends');
-- 让已缓存旧数据的客户端整体重拉一次
UPDATE sync_meta SET rev = rev + 1 WHERE id = 1;
