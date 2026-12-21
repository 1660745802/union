/**
 * 站点时区的日期/时间算术 —— 全站唯一入口。
 *
 * 口径来自 `config().tz`（缺省 Asia/Shanghai）与 `kernel/clock`：
 * - `dayKey(ts)` 把 Unix 秒映射成站点时区的 `YYYY-MM-DD`；
 * - `dayStartSec(day)` 把 `YYYY-MM-DD` 映射回站点时区当天 00:00 的 Unix 秒；
 * - `monthRange` / `yearRange` 给出半月/整年的 Unix 秒区间；
 * - 其余是纯日历字符串算术（`addDays`、`dayNumber`、`daysBetween`、`weekStartOf`…）。
 *
 * 不要在别处再写 Intl.DateTimeFormat 或硬编码 +8h。
 */
import { config } from '../config.js';
import { nowSec } from './clock.js';

export function siteTz(): string {
  return config().tz || 'Asia/Shanghai';
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

function partsIn(tz: string, ts: number): Parts {
  const parts = formatter(tz).formatToParts(new Date(ts * 1000));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return {
    year: g('year'),
    month: g('month'),
    day: g('day'),
    hour: g('hour') % 24,
    minute: g('minute'),
    second: g('second'),
  };
}

/** 站点时区下的 YYYY-MM-DD */
export function dayKey(ts: number = nowSec(), tz: string = siteTz()): string {
  const p = partsIn(tz, ts);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** 站点时区当前的小时（0-23） */
export function hourIn(tz: string, ts: number): number {
  return partsIn(tz, ts).hour;
}

/** 某时刻在 tz 下相对 UTC 的偏移秒 */
export function tzOffsetSec(ts: number, tz: string = siteTz()): number {
  const p = partsIn(tz, ts);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000;
  return asUtc - Math.floor(ts);
}

/** 某天 00:00（站点时区）对应的 Unix 秒 */
export function dayStartSec(day: string, tz: string = siteTz()): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d) / 1000;
  // 先按 UTC 午夜估算，再用该时刻的偏移修正；跨 DST 时再迭代一次
  let ts = guess - tzOffsetSec(guess, tz);
  ts = guess - tzOffsetSec(ts, tz);
  return ts;
}

// ── 纯日历字符串算术（与运行环境时区无关） ──

function toUtc(day: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

export function dayNumber(day: string): number {
  return Math.floor(toUtc(day).getTime() / 86400000);
}

export function addDays(day: string, n: number): string {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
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

export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** YYYY-MM 整月在站点时区的 Unix 秒区间 [from, to) */
export function monthRange(month: string, tz: string = siteTz()): { from: number; to: number } {
  return {
    from: dayStartSec(`${month}-01`, tz),
    to: dayStartSec(`${nextMonth(month)}-01`, tz),
  };
}

/** 某公历年在站点时区的 Unix 秒区间 [from, to) */
export function yearRange(year: number | string, tz: string = siteTz()): { from: number; to: number } {
  const y = Number(year);
  return {
    from: dayStartSec(`${y}-01-01`, tz),
    to: dayStartSec(`${y + 1}-01-01`, tz),
  };
}
