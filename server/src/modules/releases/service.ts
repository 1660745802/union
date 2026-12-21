/**
 * App 内更新：管理员上传 APK，客户端查询最新版并下载。
 * APK 存 DATA_DIR/releases/<version_code>.apk，文件名只由服务端的整数 version_code 生成，不使用上传的文件名。
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { config } from '../../config.js';
import { AppError } from '../../kernel/errors.js';

export interface ReleaseRow {
  id: number;
  version_code: number;
  version_name: string;
  notes: string;
  file_name: string;
  size: number;
  sha256: string;
  created_at: number;
  disabled: number;
}

export const MAX_APK_MB = 300;

export function releasesDir(): string {
  return path.join(config().dataDir, 'releases');
}

export function apkPath(versionCode: number): string {
  return path.join(releasesDir(), `${versionCode}.apk`);
}

export function maxVersionCode(): number {
  const r = getDb().prepare('SELECT MAX(version_code) AS m FROM app_releases').get() as { m: number | null };
  return r.m ?? 0;
}

export function toView(r: ReleaseRow) {
  return {
    id: r.id,
    version_code: r.version_code,
    version_name: r.version_name,
    notes: r.notes,
    size: r.size,
    sha256: r.sha256,
    created_at: r.created_at,
    disabled: r.disabled === 1,
    url: `/api/v1/app/releases/${r.version_code}.apk`,
  };
}

export function listReleases() {
  const rows = getDb().prepare('SELECT * FROM app_releases ORDER BY version_code DESC').all() as ReleaseRow[];
  return rows.map(toView);
}

/** 登记一次发布：临时文件已写好并算出 size / sha256。版本号必须大于已有最大值（含已停用的）。 */
export function registerRelease(input: {
  versionCode: number;
  versionName: string;
  notes: string;
  tmpPath: string;
  size: number;
  sha256: string;
}): ReleaseRow {
  if (input.versionCode <= maxVersionCode()) {
    throw new AppError('CONFLICT', `version_code 必须大于已有最大值 ${maxVersionCode()}`);
  }
  fs.mkdirSync(releasesDir(), { recursive: true });
  const dest = apkPath(input.versionCode);
  fs.renameSync(input.tmpPath, dest);
  try {
    const id = getDb()
      .prepare(
        `INSERT INTO app_releases (version_code, version_name, notes, file_name, size, sha256, created_at, disabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(input.versionCode, input.versionName, input.notes, `${input.versionCode}.apk`, input.size, input.sha256, nowSec()).lastInsertRowid;
    return getDb().prepare('SELECT * FROM app_releases WHERE id = ?').get(Number(id)) as ReleaseRow;
  } catch (e) {
    fs.rmSync(dest, { force: true });
    throw e;
  }
}

export function setDisabled(id: number, disabled: boolean): ReleaseRow {
  const info = getDb().prepare('UPDATE app_releases SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, id);
  if (!info.changes) throw new AppError('NOT_FOUND', '发布记录不存在');
  return getDb().prepare('SELECT * FROM app_releases WHERE id = ?').get(id) as ReleaseRow;
}

/** 未停用的最大版本；没有返回 null。 */
export function latestRelease(): ReleaseRow | null {
  return (
    (getDb().prepare('SELECT * FROM app_releases WHERE disabled = 0 ORDER BY version_code DESC LIMIT 1').get() as ReleaseRow | undefined) ?? null
  );
}

/** 下载用：只给未停用且文件还在的版本。 */
export function downloadable(versionCode: number): ReleaseRow | null {
  const r = getDb().prepare('SELECT * FROM app_releases WHERE version_code = ? AND disabled = 0').get(versionCode) as ReleaseRow | undefined;
  if (!r || !fs.existsSync(apkPath(versionCode))) return null;
  return r;
}

/** 解析单段 Range: bytes=a-b / a- / -n。无法满足返回 'invalid'，没有 Range 头返回 null。 */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // 不认识的写法按整文件处理
  const [, a, b] = m;
  if (a === '' && b === '') return null;
  let start: number;
  let end: number;
  if (a === '') {
    const n = Number(b);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}
