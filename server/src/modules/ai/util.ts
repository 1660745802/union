/** 日期小工具：全部用 YYYY-MM-DD 字符串，与运行环境时区无关。 */

function toUtc(day: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86400000);
}

/** 星期几：1=周一 … 7=周日 */
export function isoWeekday(day: string): number {
  const w = toUtc(day).getUTCDay();
  return w === 0 ? 7 : w;
}

/** 该日所在周的周一 */
export function weekStartOf(day: string): string {
  return addDays(day, -(isoWeekday(day) - 1));
}

/** 站点时区当前的小时（0-23） */
export function hourIn(tz: string, ts: number): number {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date(ts * 1000));
  return Number(h) % 24;
}

/** 站点时区某天 00:00 对应的 Unix 秒 */
export function dayStartSec(day: string, tz: string): number {
  // 先按 UTC 午夜估算，再用该时刻在 tz 下的偏移修正
  const guess = Math.floor(toUtc(day).getTime() / 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(guess * 1000));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second')) / 1000;
  return guess - (asUtc - guess);
}
