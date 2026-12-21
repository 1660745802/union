-- 0019_attachment_captured_at.sql — 附件拍摄时间（EXIF DateTimeOriginal），用于旧照片按拍摄日期归档
ALTER TABLE attachments ADD COLUMN captured_at INTEGER;
