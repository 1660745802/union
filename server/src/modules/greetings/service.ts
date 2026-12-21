// 早晚安打卡（P-C15）：幂等 —— 同一用户同一天同一时段重复提交返回已有记录，不新增。
import { getDb } from '../../kernel/db/index.js';
import { dayKey } from '../../kernel/calendar.js';

export type GreetingKind = 'morning' | 'night';

export interface GreetingView {
  kind: GreetingKind;
  day: string;
  created_at: number;
}

export interface GreetingDay {
  morning_at: number | null;
  night_at: number | null;
}

export interface TodayGreetings {
  me: GreetingDay;
  /** 未绑定为 null。 */
  partner: GreetingDay | null;
}

const EMPTY: GreetingDay = { morning_at: null, night_at: null };

function rowToView(r: { kind: GreetingKind; day: string; created_at: number }): GreetingView {
  return { kind: r.kind, day: r.day, created_at: r.created_at };
}

/**
 * 记一次早晚安。同一 (user_id, kind, day) 已存在时返回已有记录，不新增（幂等）。
 */
export function recordGreeting(userId: number, kind: GreetingKind): { greeting: GreetingView; created: boolean } {
  const conn = getDb();
  const day = dayKey();
  const existing = conn
    .prepare('SELECT kind, day, created_at FROM greetings WHERE user_id = ? AND kind = ? AND day = ?')
    .get(userId, kind, day) as { kind: GreetingKind; day: string; created_at: number } | undefined;
  if (existing) return { greeting: rowToView(existing), created: false };

  const now = Math.floor(Date.now() / 1000);
  conn
    .prepare('INSERT INTO greetings (user_id, kind, day, created_at) VALUES (?, ?, ?, ?)')
    .run(userId, kind, day, now);
  return { greeting: { kind, day, created_at: now }, created: true };
}

function dayOf(userId: number): GreetingDay {
  const conn = getDb();
  const day = dayKey();
  const rows = conn
    .prepare('SELECT kind, created_at FROM greetings WHERE user_id = ? AND day = ?')
    .all(userId, day) as { kind: GreetingKind; created_at: number }[];
  const out: GreetingDay = { ...EMPTY };
  for (const r of rows) {
    if (r.kind === 'morning') out.morning_at = r.created_at;
    else out.night_at = r.created_at;
  }
  return out;
}

/** 今天两人的早晚安回执。未绑定时 partner 为 null。 */
export function todayGreetings(userId: number, partnerId: number | null): TodayGreetings {
  return {
    me: dayOf(userId),
    partner: partnerId === null ? null : dayOf(partnerId),
  };
}
