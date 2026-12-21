-- 0017_app_releases.sql — App 内更新：安卓安装包发布记录（APK 存 DATA_DIR/releases/<version_code>.apk）
CREATE TABLE app_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_code INTEGER NOT NULL UNIQUE,
  version_name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,                        -- 磁盘上的文件名：<version_code>.apk
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0
);
