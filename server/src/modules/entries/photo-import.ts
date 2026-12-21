import { getDb } from '../../kernel/db/index.js';
import { AppError } from '../../kernel/errors.js';
import { activeCoupleOf, type Visibility } from '../../kernel/access/index.js';
import { getAttachmentRow, attachToEntry } from '../media/service.js';
import { createEntry, getEntry } from './service.js';

export interface PhotoImportItem {
  attachment_uid: string;
  /** 可选：没有 EXIF 拍摄时间时由客户端补（例如 File.lastModified）；有 EXIF 时以 EXIF 为准 */
  captured_at?: number | null;
}

export interface PhotoImportInput {
  items: PhotoImportItem[];
  visibility?: Visibility;
  /** 与 JS Date#getTimezoneOffset() 同义（UTC+8 为 -480）；缺省按服务器本地时区切日 */
  tz_offset_minutes?: number;
}

const MAX_ITEMS = 200;

function dayKeyOf(ts: number, tzOffsetMinutes: number | undefined): string {
  if (tzOffsetMinutes === undefined) {
    const d = new Date(ts * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  // JS getTimezoneOffset() = UTC - 本地；换成"本地墙上时间"后用 UTC getter 取日期
  const d = new Date((ts - tzOffsetMinutes * 60) * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function validTs(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 4_102_444_800 ? v : null;
}

/**
 * 旧照片批量导入：按拍摄日期（EXIF 优先，其次客户端给的 captured_at/lastModified）一天归成一个条目，
 * 全部照片挂在条目上。已挂载的附件会被跳过，因此重复提交是幂等的。
 */
export function importOldPhotos(userId: number, input: PhotoImportInput) {
  if (input.items.length === 0) throw new AppError('VALIDATION', '还没有选择照片');
  if (input.items.length > MAX_ITEMS) throw new AppError('VALIDATION', `一次最多导入 ${MAX_ITEMS} 张照片`);
  if (input.tz_offset_minutes !== undefined && (input.tz_offset_minutes < -840 || input.tz_offset_minutes > 840)) {
    throw new AppError('VALIDATION', '时区偏移不合法');
  }

  // 1) 校验并整理：按日期分组
  const seen = new Set<string>();
  const groups = new Map<string, Array<{ uid: string; capturedAt: number }>>();
  for (const item of input.items) {
    const uid = item.attachment_uid;
    if (seen.has(uid)) continue;
    seen.add(uid);
    const att = getAttachmentRow(uid);
    if (!att || att.uploader_id !== userId) throw new AppError('NOT_FOUND', '有照片不存在，请重新选择');
    if (att.entry_uid !== null) continue; // 已经归档过，跳过
    if (!att.mime_type.startsWith('image/')) throw new AppError('VALIDATION', `只有图片可以导入旧照片（${att.filename}）`);
    const capturedAt = att.captured_at ?? validTs(item.captured_at) ?? att.created_at;
    const key = dayKeyOf(capturedAt, input.tz_offset_minutes);
    const list = groups.get(key) ?? [];
    list.push({ uid, capturedAt });
    groups.set(key, list);
  }
  if (groups.size === 0) throw new AppError('VALIDATION', '这些照片已经归档过了');

  // 默认情侣可见；未绑定情侣时自动落到私有（与创建条目的退化规则一致）
  let visibility: Visibility = input.visibility ?? 'couple';
  if (visibility === 'couple' && activeCoupleOf(getDb(), userId) === null) {
    if (input.visibility === 'couple') throw new AppError('COUPLE_NOT_ACTIVE', '还没有绑定情侣：绑定后才能把照片设为「情侣可见」');
    visibility = 'private';
  }

  // 2) 每天一个条目（按日期升序，时间线里顺序自然）
  const sortedDays = [...groups.keys()].sort();
  const entries = [];
  let imported = 0;
  for (const day of sortedDays) {
    const photos = groups.get(day)!.sort((a, b) => a.capturedAt - b.capturedAt);
    const occurredAt = photos[0]!.capturedAt;
    const uids = photos.map((p) => p.uid);
    const created = createEntry(userId, {
      kind: 'memo',
      // 纯图条目：正文留空，时间线直接看到照片
      content: '',
      occurred_at: occurredAt,
      visibility,
      refs: { imported_photos: { date: day, count: photos.length } },
      source: 'import',
      attachment_uids: uids,
    });
    attachToEntry(userId, created.uid, uids);
    entries.push(getEntry(userId, created.uid));
    imported += uids.length;
  }
  return { entries, imported, days: sortedDays.length };
}
