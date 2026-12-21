-- 邀请：记录每个人是被谁邀请进来的（只在库里记，界面不显示），并保证全站只有一个管理员。
ALTER TABLE users ADD COLUMN invited_by INTEGER REFERENCES users(id);

UPDATE users
   SET invited_by = (SELECT i.created_by FROM invite_codes i WHERE i.used_by = users.id)
 WHERE role <> 'admin';

CREATE UNIQUE INDEX idx_users_single_admin ON users(role) WHERE role = 'admin';
CREATE INDEX idx_users_invited_by ON users(invited_by);
CREATE INDEX idx_invite_codes_creator ON invite_codes(created_by, used_by);
