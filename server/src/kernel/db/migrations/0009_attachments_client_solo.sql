-- 附件上传按 client_id 幂等（离线重传不产生重复附件）
ALTER TABLE attachments ADD COLUMN client_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attachments_client ON attachments(uploader_id, client_id) WHERE client_id IS NOT NULL;
-- 孤儿附件清理按 created_at 扫描
CREATE INDEX IF NOT EXISTS idx_attachments_orphan ON attachments(created_at) WHERE entry_uid IS NULL;
-- 单人模式偏好多端一致
ALTER TABLE users ADD COLUMN solo_mode INTEGER NOT NULL DEFAULT 0;
