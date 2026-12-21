import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayKey,
  dayNumber,
  dayStartSec,
  daysBetween,
  hourIn,
  isoWeekday,
  monthRange,
  nextMonth,
  siteTz,
  tzOffsetSec,
  weekStartOf,
  yearRange,
} from '../src/kernel/calendar.js';

const SH = 'Asia/Shanghai';
const NY = 'America/New_York';

describe('kernel/calendar', () => {
  it('dayKey 按传入时区映射 Unix 秒', () => {
    // 2023-11-14T22:13:20Z：上海已是 15 日清晨，纽约还是 14 日傍晚
    expect(dayKey(1700000000, 'UTC')).toBe('2023-11-14');
    expect(dayKey(1700000000, SH)).toBe('2023-11-15');
    expect(dayKey(1700000000, NY)).toBe('2023-11-14');
    expect(hourIn(SH, 1700000000)).toBe(6);
    expect(hourIn(NY, 1700000000)).toBe(17);
  });

  it('tzOffsetSec 反映时区与夏令时', () => {
    expect(tzOffsetSec(1700000000, SH)).toBe(8 * 3600);
    expect(tzOffsetSec(Date.UTC(2026, 0, 15) / 1000, NY)).toBe(-5 * 3600);
    expect(tzOffsetSec(Date.UTC(2026, 6, 15) / 1000, NY)).toBe(-4 * 3600);
  });

  it('dayStartSec 给出站点时区当天 00:00', () => {
    expect(dayStartSec('2026-03-08', SH)).toBe(Date.UTC(2026, 2, 7, 16) / 1000);
    // 纽约 2026-03-08 凌晨 2 点进入夏令时：当天午夜仍是 EST(-5)，次日午夜是 EDT(-4)
    expect(dayStartSec('2026-03-08', NY)).toBe(Date.UTC(2026, 2, 8, 5) / 1000);
    expect(dayStartSec('2026-03-09', NY)).toBe(Date.UTC(2026, 2, 9, 4) / 1000);
  });

  it('dayKey(dayStartSec(day)) 跨 DST 与跨年都还原同一天', () => {
    for (const tz of [SH, NY, 'UTC']) {
      for (const day of ['2025-12-31', '2026-01-01', '2026-03-08', '2026-03-09', '2026-07-01', '2026-11-01', '2024-02-29']) {
        expect(dayKey(dayStartSec(day, tz), tz)).toBe(day);
      }
    }
  });

  it('monthRange / yearRange 是站点时区的半开区间', () => {
    const feb = monthRange('2026-02', 'UTC');
    expect((feb.to - feb.from) / 86400).toBe(28);
    expect(feb.from).toBe(Date.UTC(2026, 1, 1) / 1000);

    const dec = monthRange('2026-12', SH);
    expect(dec.from).toBe(dayStartSec('2026-12-01', SH));
    expect(dec.to).toBe(dayStartSec('2027-01-01', SH));

    const leap = yearRange(2024, 'UTC');
    expect((leap.to - leap.from) / 86400).toBe(366);
    expect(yearRange(2026, SH).to).toBe(dayStartSec('2027-01-01', SH));
  });

  it('纯日历字符串算术', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(daysBetween('2026-01-01', '2026-03-01')).toBe(59);
    expect(dayNumber('1970-01-01')).toBe(0);
    expect(isoWeekday('2026-12-21')).toBe(1); // 周一
    expect(isoWeekday('2026-12-27')).toBe(7); // 周日
    expect(weekStartOf('2026-12-27')).toBe('2026-12-21');
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2026-01')).toBe('2026-02');
  });

  it('缺省时区取 config().tz（站点时区）', () => {
    expect(siteTz()).toBe('Asia/Shanghai');
    expect(dayKey(1700000000)).toBe('2023-11-15');
    expect(dayStartSec('2026-03-08')).toBe(dayStartSec('2026-03-08', siteTz()));
  });
});
