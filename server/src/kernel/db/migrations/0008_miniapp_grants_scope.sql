-- 小应用授权按 (scope, user, app, capability) 存储。scope = 当前情侣 id，未绑定为 -user_id。
-- 换伴侣 / 解绑后 scope 变化，旧授权自然失效。旧表没有 scope 信息，无法可靠归属，直接丢弃，用户重新授权即可。
DROP TABLE IF EXISTS miniapp_grants;
CREATE TABLE miniapp_grants (
  miniapp_uid TEXT NOT NULL REFERENCES miniapps(uid) ON DELETE CASCADE,
  scope_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  capability TEXT NOT NULL,
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (miniapp_uid, scope_id, user_id, capability)
);
