const pad = (n: number): string => String(n).padStart(2, '0');

export function toDate(sec: number): Date {
  return new Date(sec * 1000);
}

export function dayKey(sec: number): string {
  const d = toDate(sec);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function dayKeyOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function startOfDaySec(d: Date): number {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.floor(x.getTime() / 1000);
}

export function endOfDaySec(d: Date): number {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return Math.floor(x.getTime() / 1000) - 1;
}

/** 「今天 14:30」「昨天 09:10」「10月3日」 */
export function formatWhen(sec: number): string {
  const d = toDate(sec);
  const now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(d, now)) return `今天 ${hm}`;
  const yesterday = new Date(now.getTime() - 86400_000);
  if (sameDay(d, yesterday)) return `昨天 ${hm}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function formatDate(d: Date): string {
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 「12月21日 周日」（日历页选中日标题用；跨年时补年份） */
export function formatDateWd(d: Date): string {
  const wd = '周' + '日一二三四五六'[d.getDay()];
  const md = `${d.getMonth() + 1}月${d.getDate()}日 ${wd}`;
  return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}年${md}`;
}

/** 'YYYY-MM-DD' → 「12月21日 周日」 */
export function formatDayKeyWd(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return formatDateWd(new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function monthDays(year: number, month: number): (Date | null)[] {
  const first = new Date(year, month, 1);
  const last = new Date(year, month + 1, 0);
  const cells: (Date | null)[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let d = 1; d <= last.getDate(); d++) cells.push(new Date(year, month, d));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function parseDayKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

export function daysBetween(start: Date, end: Date): number {
  const a = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
  const b = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
  return Math.round((b - a) / 86400_000);
}
