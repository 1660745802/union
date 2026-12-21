-- 0002_attachments_meta: 附件来源与校验信息（导入文件用；普通上传 source='upload'）

ALTER TABLE attachments ADD COLUMN sha256 TEXT;
ALTER TABLE attachments ADD COLUMN external_url TEXT;
ALTER TABLE attachments ADD COLUMN source TEXT NOT NULL DEFAULT 'upload';
