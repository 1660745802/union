/**
 * 仪式（rituals）：纪念日、99 件小事、今日一问、那年今日、月刊。
 *
 * 全部按 `couple_id` 隔离：未绑定情侣时这些接口一律 409 `COUPLE_NOT_ACTIVE`
 * （REQUIREMENTS R-REL-8：未绑定时降级隐藏，前端不展示入口）。
 */
import { WISH_TEMPLATES } from './wish-templates.js';
import { getDb, tx } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { dayKey, dayNumber, dayStartSec, monthRange, tzOffsetSec, yearRange } from '../../kernel/calendar.js';
import { newUid } from '../../kernel/ids.js';
import { AppError } from '../../kernel/errors.js';
import { effectiveActiveCoupleOf, isBlockedEitherWay, type Visibility } from '../../kernel/access/index.js';
import { entryScope } from '../../kernel/access/scope.js';
import { getUserBriefMap } from '../../kernel/users.js';
import { createEntry, getEntry, listCalendarRows, serializeEntry, type EntryRow } from '../entries/service.js';
import { periodDigest, pickQuarterPhotos } from './digest.js';
import { Lunar, LunarMonth, Solar } from 'lunar-javascript';


function nextOccurrence(date: string, repeat: boolean, today: string): string | null {
  if (!repeat) return date >= today ? date : null;
  const [, m, d] = date.split('-') as [string, string, string];
  const [ty] = today.split('-').map(Number) as [number];
  const ymd = `${ty}-${m}-${d}`;
  return ymd >= today ? ymd : `${ty + 1}-${m}-${d}`;
}

/** 农历 (年, 月, 日) → 公历 YYYY-MM-DD。该月没有 30 日时落到当月最后一天。 */
function lunarToSolar(lunarYear: number, month: number, day: number): string {
  const count = LunarMonth.fromYm(lunarYear, month)?.getDayCount() ?? 29;
  return Lunar.fromYmd(lunarYear, month, Math.min(day, count)).getSolar().toYmd();
}

/** 公历日期对应的农历月日（闰月记为正月份：闰六月 → 6）。 */
export function solarToLunarMd(date: string): { month: number; day: number; label: string } {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const l = Solar.fromYmd(y, m, d).getLunar();
  return { month: Math.abs(l.getMonth()), day: l.getDay(), label: `农历${l.getMonthInChinese()}月${l.getDayInChinese()}` };
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** 纪念日在某个公历年里的发生日期；不重复的只在原年份出现。 */
export function occurrenceInYear(
  row: Pick<EventRow, 'date' | 'repeat' | 'calendar' | 'lunar_month' | 'lunar_day'>,
  year: number,
): string[] {
  const startYear = Number(row.date.slice(0, 4));
  if (row.repeat !== 1) return startYear === year ? [row.date] : [];
  if (year < startYear) return [];
  if (row.calendar === 'lunar' && row.lunar_month && row.lunar_day) {
    // 农历年与公历年错开：上一农历年的腊月可能落在本公历年 1-2 月
    return [year - 1, year]
      .map((ly) => lunarToSolar(ly, row.lunar_month!, row.lunar_day!))
      .filter((d) => Number(d.slice(0, 4)) === year && d >= row.date);
  }
  const md = row.date.slice(5);
  // 2 月 29 日在平年落到 2 月 28 日
  if (md === '02-29' && !isLeapYear(year)) return [`${year}-02-28`];
  return [`${year}-${md}`];
}

function nextOccurrenceOf(row: EventRow, today: string): string | null {
  if (row.calendar !== 'lunar' && row.date.slice(5) !== '02-29') return nextOccurrence(row.date, row.repeat === 1, today);
  if (row.repeat !== 1) return row.date >= today ? row.date : null;
  const ty = Number(today.slice(0, 4));
  for (const y of [ty, ty + 1, ty + 2]) {
    const hit = occurrenceInYear(row, y).find((d) => d >= today);
    if (hit) return hit;
  }
  return null;
}

// ── 情侣上下文 ──

export interface CoupleCtx {
  id: number;
  partner_id: number;
  user_a_id: number;
  user_b_id: number;
  start_date: string | null;
  uid: string;
}

export function requireCouple(conn: ReturnType<typeof getDb>, userId: number): CoupleCtx {
  const c = effectiveActiveCoupleOf(conn, userId);
  if (!c) throw new AppError('COUPLE_NOT_ACTIVE', '还没有绑定情侣');
  const row = conn
    .prepare('SELECT uid, user_a_id, user_b_id, start_date FROM couples WHERE id = ?')
    .get(c.id) as { uid: string; user_a_id: number; user_b_id: number; start_date: string | null };
  return { id: c.id, partner_id: c.partner_id, ...row };
}

// ── 纪念日 ──

export interface EventRow {
  id: number;
  uid: string;
  couple_id: number;
  title: string;
  date: string;
  kind: 'anniversary' | 'custom';
  repeat: number;
  remind_days: number;
  note: string;
  created_by: number;
  created_at: number;
  updated_at: number;
  calendar: 'solar' | 'lunar';
  lunar_month: number | null;
  lunar_day: number | null;
  remind_7: number;
  remind_1: number;
}

export interface EventView {
  uid: string;
  title: string;
  date: string;
  kind: 'anniversary' | 'custom';
  repeat: boolean;
  remind_days: number;
  note: string;
  next_date: string | null;
  days_left: number | null;
  passed_days: number | null;
  /** P-C5：公历 / 农历；农历时给出「农历七月初七」 */
  calendar: 'solar' | 'lunar';
  lunar_label: string | null;
  remind_7: boolean;
  remind_1: boolean;
  /** 今天该发的提醒：'7d' | '1d' | 'today' | null（P-C6 推送读这个） */
  reminder_due: '7d' | '1d' | 'today' | null;
  /** 重复纪念日：下一次是第几个周年 */
  years: number | null;
  created_by: { uid: string; nickname: string } | null;
}

function serializeEvent(row: EventRow, today: string, creators?: Map<number, { uid: string; nickname: string }>): EventView {
  const next = nextOccurrenceOf(row, today);
  const daysLeft = next === null ? null : dayNumber(next) - dayNumber(today);
  const due: EventView['reminder_due'] =
    daysLeft === 0 ? 'today' : daysLeft === 7 && row.remind_7 ? '7d' : daysLeft === 1 && row.remind_1 ? '1d' : null;
  let creator = creators?.get(row.created_by) ?? null;
  if (!creator) {
    const u = getDb().prepare('SELECT uid, nickname, username FROM users WHERE id = ?').get(row.created_by) as
      | { uid: string; nickname: string | null; username: string }
      | undefined;
    creator = u ? { uid: u.uid, nickname: u.nickname || u.username } : null;
  }
  return {
    uid: row.uid,
    title: row.title,
    date: row.date,
    kind: row.kind,
    repeat: row.repeat === 1,
    remind_days: row.remind_days,
    note: row.note,
    next_date: next,
    days_left: daysLeft,
    passed_days: daysLeft === null ? null : Math.max(0, -daysLeft),
    calendar: row.calendar ?? 'solar',
    lunar_label: row.calendar === 'lunar' ? solarToLunarMd(row.date).label : null,
    remind_7: row.remind_7 !== 0,
    remind_1: row.remind_1 !== 0,
    reminder_due: due,
    years: row.repeat === 1 && next ? Number(next.slice(0, 4)) - Number(row.date.slice(0, 4)) : null,
    created_by: creator,
  };
}

export function listEvents(userId: number): EventView[] {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const today = dayKey();
  const rows = conn.prepare('SELECT * FROM events WHERE couple_id = ? ORDER BY date, id').all(c.id) as EventRow[];
  const users = conn
    .prepare('SELECT id, uid, nickname, username FROM users WHERE id IN (?, ?)')
    .all(userId, c.partner_id) as { id: number; uid: string; nickname: string | null; username: string }[];
  const creators = new Map(users.map((u) => [u.id, { uid: u.uid, nickname: u.nickname || u.username }]));
  return rows.map((r) => serializeEvent(r, today, creators));
}

export function upcomingEvents(userId: number, days = 30): EventView[] {
  return listEvents(userId)
    .filter((e) => e.days_left !== null && e.days_left <= days)
    .sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));
}

export interface EventInput {
  title: string;
  date: string;
  kind?: 'anniversary' | 'custom';
  repeat?: boolean;
  remind_days?: number;
  note?: string;
  calendar?: 'solar' | 'lunar';
  remind_7?: boolean;
  remind_1?: boolean;
}

/** 农历纪念日：按所选公历日期换算出农历月日存下，此后每年按农历重复。 */
function lunarCols(calendar: 'solar' | 'lunar', date: string): ['solar' | 'lunar', number | null, number | null] {
  if (calendar !== 'lunar') return ['solar', null, null];
  const md = solarToLunarMd(date);
  return ['lunar', md.month, md.day];
}

export function createEvent(userId: number, input: EventInput): EventView {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new AppError('VALIDATION', 'date 需要是 YYYY-MM-DD');
  if (!input.title.trim()) throw new AppError('VALIDATION', '标题不能为空');
  return tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const now = nowSec();
    const uid = newUid();
    conn
      .prepare(
        `INSERT INTO events (uid, couple_id, title, date, kind, repeat, remind_days, note, created_by, created_at, updated_at,
                             calendar, lunar_month, lunar_day, remind_7, remind_1)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        uid,
        c.id,
        input.title.trim(),
        input.date,
        input.kind ?? 'anniversary',
        input.repeat === false ? 0 : 1,
        input.remind_days ?? 0,
        input.note ?? '',
        userId,
        now,
        now,
        ...lunarCols(input.calendar ?? 'solar', input.date),
        input.remind_7 === false ? 0 : 1,
        input.remind_1 === false ? 0 : 1,
      );
    return serializeEvent(conn.prepare('SELECT * FROM events WHERE uid = ?').get(uid) as EventRow, dayKey());
  });
}

export function patchEvent(userId: number, uid: string, input: Partial<EventInput>): EventView {
  return tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const row = conn.prepare('SELECT * FROM events WHERE uid = ? AND couple_id = ?').get(uid, c.id) as EventRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', '纪念日不存在');
    const title = input.title?.trim() ?? row.title;
    const date = input.date ?? row.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('VALIDATION', 'date 需要是 YYYY-MM-DD');
    conn
      .prepare(
        `UPDATE events SET title = ?, date = ?, kind = ?, repeat = ?, remind_days = ?, note = ?, updated_at = ?,
                calendar = ?, lunar_month = ?, lunar_day = ?, remind_7 = ?, remind_1 = ? WHERE id = ?`,
      )
      .run(
        title,
        date,
        input.kind ?? row.kind,
        input.repeat === undefined ? row.repeat : input.repeat ? 1 : 0,
        input.remind_days ?? row.remind_days,
        input.note ?? row.note,
        nowSec(),
        ...lunarCols(input.calendar ?? row.calendar ?? 'solar', date),
        input.remind_7 === undefined ? row.remind_7 : input.remind_7 ? 1 : 0,
        input.remind_1 === undefined ? row.remind_1 : input.remind_1 ? 1 : 0,
        row.id,
      );
    return serializeEvent(conn.prepare('SELECT * FROM events WHERE id = ?').get(row.id) as EventRow, dayKey());
  });
}

export function deleteEvent(userId: number, uid: string): void {
  tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const r = conn.prepare('DELETE FROM events WHERE uid = ? AND couple_id = ?').run(uid, c.id);
    if (r.changes === 0) throw new AppError('NOT_FOUND', '纪念日不存在');
  });
}

/** 在一起天数：优先 couples.start_date，否则用绑定生效时间。 */
export function togetherDays(
  userId: number,
): { days: number; day_number: number; start_date: string | null } | null {
  const conn = getDb();
  const c = effectiveActiveCoupleOf(conn, userId);
  if (!c) return null;
  const row = conn.prepare('SELECT start_date, accepted_at FROM couples WHERE id = ?').get(c.id) as {
    start_date: string | null;
    accepted_at: number | null;
  };
  const start = row.start_date ?? (row.accepted_at ? dayKey(row.accepted_at) : null);
  if (!start) return null;
  const days = Math.max(0, dayNumber(dayKey()) - dayNumber(start));
  // 绑定当天算「在一起第 1 天」，day_number = days + 1。
  return { days, day_number: days + 1, start_date: start };
}

// ── 99 件小事 ──

export interface WishRow {
  id: number;
  uid: string;
  couple_id: number;
  title: string;
  note: string;
  sort: number;
  done: number;
  done_at: number | null;
  done_by: number | null;
  entry_uid: string | null;
  created_by: number;
  created_at: number;
  updated_at: number;
}

export interface WishView {
  uid: string;
  title: string;
  note: string;
  done: boolean;
  done_at: number | null;
  entry_uid: string | null;
  sort: number;
}

function serializeWish(row: WishRow): WishView {
  return {
    uid: row.uid,
    title: row.title,
    note: row.note,
    done: row.done === 1,
    done_at: row.done_at,
    entry_uid: row.entry_uid,
    sort: row.sort,
  };
}

export function listWishes(userId: number): { items: WishView[]; total: number; done: number } {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const rows = conn.prepare('SELECT * FROM wishes WHERE couple_id = ? ORDER BY done, sort, id').all(c.id) as WishRow[];
  return {
    items: rows.map(serializeWish),
    total: rows.length,
    done: rows.filter((r) => r.done === 1).length,
  };
}

export const WISH_LIMIT = 99;
export const WISH_BATCH_LIMIT = 10;

export function createWish(userId: number, input: { title: string; note?: string }): WishView {
  if (!input.title.trim()) throw new AppError('VALIDATION', '愿望不能为空');
  return tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const count = (conn.prepare('SELECT COUNT(*) AS n FROM wishes WHERE couple_id = ?').get(c.id) as { n: number }).n;
    if (count >= WISH_LIMIT) throw new AppError('CONFLICT', `清单已经有 ${WISH_LIMIT} 件了，先完成或删掉几件再加`);
    const uid = newUid();
    const now = nowSec();
    const sort = (conn.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM wishes WHERE couple_id = ?').get(c.id) as { n: number }).n;
    conn
      .prepare('INSERT INTO wishes (uid, couple_id, title, note, sort, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(uid, c.id, input.title.trim(), input.note ?? '', sort, userId, now, now);
    return serializeWish(conn.prepare('SELECT * FROM wishes WHERE uid = ?').get(uid) as WishRow);
  });
}

export function wishTemplates(): { items: Array<{ cat: string; title: string }> } {
  return { items: WISH_TEMPLATES.map((t) => ({ cat: t.cat, title: t.title })) };
}

/** 批量加入（最多 10 条）：按标题去重（含已有清单），超过 99 件上限的部分跳过。 */
export function createWishesBatch(userId: number, titles: string[]): { items: WishView[]; skipped: string[] } {
  if (titles.length > WISH_BATCH_LIMIT) throw new AppError('VALIDATION', `一次最多加 ${WISH_BATCH_LIMIT} 件`);
  return tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const existing = new Set(
      (conn.prepare('SELECT title FROM wishes WHERE couple_id = ?').all(c.id) as Array<{ title: string }>).map((r) => r.title),
    );
    let count = existing.size;
    let sort = (conn.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM wishes WHERE couple_id = ?').get(c.id) as { n: number }).n;
    const insert = conn.prepare(
      'INSERT INTO wishes (uid, couple_id, title, note, sort, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const items: WishView[] = [];
    const skipped: string[] = [];
    const now = nowSec();
    for (const raw of titles) {
      const title = raw.trim();
      if (!title || existing.has(title) || count >= WISH_LIMIT) {
        skipped.push(raw);
        continue;
      }
      const uid = newUid();
      insert.run(uid, c.id, title, '', sort++, userId, now, now);
      existing.add(title);
      count++;
      items.push(serializeWish(conn.prepare('SELECT * FROM wishes WHERE uid = ?').get(uid) as WishRow));
    }
    return { items, skipped };
  });
}

export function patchWish(userId: number, uid: string, input: { title?: string; note?: string; done?: boolean }): WishView {
  return tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const row = conn.prepare('SELECT * FROM wishes WHERE uid = ? AND couple_id = ?').get(uid, c.id) as WishRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', '愿望不存在');
    if (input.done === true && row.done === 0) {
      throw new AppError('VALIDATION', '请走「完成愿望」接口，会自动生成一条里程碑');
    }
    conn
      .prepare('UPDATE wishes SET title = ?, note = ?, done = ?, updated_at = ? WHERE id = ?')
      .run(
        input.title?.trim() || row.title,
        input.note ?? row.note,
        input.done === undefined ? row.done : input.done ? 1 : 0,
        nowSec(),
        row.id,
      );
    return serializeWish(conn.prepare('SELECT * FROM wishes WHERE id = ?').get(row.id) as WishRow);
  });
}

export function deleteWish(userId: number, uid: string): void {
  tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const r = conn.prepare('DELETE FROM wishes WHERE uid = ? AND couple_id = ?').run(uid, c.id);
    if (r.changes === 0) throw new AppError('NOT_FOUND', '愿望不存在');
  });
}

/** 勾选完成 → 自动生成一条 `wish_done` 条目（情侣级），refs 回指愿望。 */
export function completeWish(
  userId: number,
  uid: string,
  input: { content?: string } = {},
): { wish: WishView; entry: unknown } {
  return tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const row = conn.prepare('SELECT * FROM wishes WHERE uid = ? AND couple_id = ?').get(uid, c.id) as WishRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', '愿望不存在');
    if (row.done === 1) throw new AppError('CONFLICT', '这个愿望已经完成过了');
    const entry = createEntry(userId, {
      kind: 'wish_done',
      title: row.title,
      content: input.content?.trim() || `✅ 一起完成：${row.title}`,
      visibility: 'couple',
      refs: { wish_uid: row.uid, wish_title: row.title },
      source: 'system',
    });
    const now = nowSec();
    conn.prepare('UPDATE wishes SET done = 1, done_at = ?, done_by = ?, entry_uid = ?, updated_at = ? WHERE id = ?').run(now, userId, (entry as { uid: string }).uid, now, row.id);
    return { wish: serializeWish(conn.prepare('SELECT * FROM wishes WHERE id = ?').get(row.id) as WishRow), entry };
  });
}

// ── 今日一问 ──

export interface QuestionRow {
  id: number;
  uid: string;
  text: string;
  builtin: number;
  created_by: number | null;
  created_at: number;
}

const BUILTIN_QUESTIONS: string[] = [
  '我们第一次见面那天，你最先注意到我哪里？',
  '最近一次因为对方笑到停不下来是什么时候？',
  '如果明天突然放假一天，你想和我怎么过？',
  '你觉得我做过最贴心的一件小事是什么？',
  '有没有一首歌，一听就想到我们？',
  '我们之间最常说的一句口头禅是什么？',
  '你最想和我一起去的地方是哪里？为什么？',
  '如果把我们的一天拍成电影，片名会叫什么？',
  '我做的哪道菜/哪次点餐让你最满意？',
  '你觉得我最近的一个小变化是什么？',
  '我们俩谁更容易心软？举个例子。',
  '如果只能保留我们手机里一张合照，你会选哪张？',
  '你最希望我改掉的一个小习惯是什么？',
  '哪一次吵架让你觉得我们反而更近了？',
  '你觉得"家"应该是什么味道的？',
  '我们认识这么久，你对我最大的误解是什么？',
  '如果现在能瞬间学会一项技能一起用，你想学什么？',
  '你最喜欢我们哪种相处状态？各忙各的还是黏在一起？',
  '最近有没有什么话想说但一直没说出口？',
  '如果给我们的关系打个分（满分 100），你打多少？差的那几分是什么？',
  '你童年最想重来的一天是哪天？想带我去看看吗？',
  '我们之间最有默契的一次是什么事？',
  '你觉得我身上最"反差萌"的地方是什么？',
  '如果有一天我们老了，你想怎么形容现在的我们？',
  '最近一次觉得"幸好是你"是什么时候？',
  '你更在意仪式感还是日常感？为什么？',
  '我们一起做过最疯狂的一件事是什么？',
  '如果可以给过去的我们带一句话，你想说什么？',
  '你觉得我们俩谁更浪漫？',
  '有没有一个地方，你想每年都和我去一次？',
  '你最想和我一起养成的习惯是什么？',
  '如果明天起交换身份一天，你第一件事会做什么？',
  '你手机里最舍不得删的聊天记录是哪段？',
  '我们之间最像"老夫老妻"的瞬间是什么？',
  '你希望我怎么安慰你？抱一下还是讲道理？',
  '你觉得我最吸引你的一个瞬间是什么时候？',
  '如果只能带三样东西去旅行，你会带什么？',
  '最近一次被我感动是因为什么？',
  '你觉得我们还缺一次什么样的约会？',
  '有没有一件小事，你一直想和我一起做但没做成？',
  '你最喜欢我哪种笑？',
  '如果给我们的故事写一句开头，你会怎么写？',
  '你最怕我哪一点？',
  '我们俩一起做家务时，你最喜欢哪一部分？',
  '你觉得理想的周末应该是什么样子的？',
  '最近有没有什么想一起学的？',
  '你最想和我重温哪一次旅行？',
  '你觉得我们谁更会照顾人？',
  '如果现在立刻能去一个地方，你想去哪？',
  '你觉得我们之间最珍贵的习惯是什么？',
  '有没有一句话你一直想对我说？',
];

/** 幂等地把内置题库灌进 questions 表。 */
export function ensureBuiltinQuestions(): number {
  return tx(() => {
    const conn = getDb();
    let n = 0;
    for (const text of BUILTIN_QUESTIONS) {
      const uid = `q_builtin_${newUid().slice(0, 8)}`;
      const exists = conn.prepare('SELECT id FROM questions WHERE text = ? AND builtin = 1 LIMIT 1').get(text) as { id: number } | undefined;
      if (exists) continue;
      conn.prepare('INSERT INTO questions (uid, text, builtin, created_by, created_at) VALUES (?, ?, 1, NULL, ?)').run(uid, text, nowSec());
      n++;
    }
    return n;
  });
}

function pickQuestionForCouple(coupleId: number, day: string): QuestionRow {
  const conn = getDb();
  const existing = conn
    .prepare(
      `SELECT q.* FROM couple_questions cq JOIN questions q ON q.id = cq.question_id
        WHERE cq.couple_id = ? AND cq.day = ?`,
    )
    .get(coupleId, day) as QuestionRow | undefined;
  if (existing) return existing;
  // 避开最近 90 天做过的题
  const recent = new Set(
    (
      conn
        .prepare('SELECT question_id FROM couple_questions WHERE couple_id = ? ORDER BY day DESC LIMIT 90')
        .all(coupleId) as Array<{ question_id: number }>
    ).map((r) => r.question_id),
  );
  const all = conn.prepare('SELECT * FROM questions WHERE disabled = 0 ORDER BY id').all() as QuestionRow[];
  if (all.length === 0) throw new AppError('NOT_FOUND', '题库暂时为空，稍后再来');
  // 优先避开该情侣已经答过的所有题目（防 51 题答满后因 question_answers 唯一键冲突报 500），其次避开最近 90 天抽过的题
  const answered = new Set(
    (
      conn
        .prepare('SELECT DISTINCT question_id FROM question_answers WHERE couple_id = ?')
        .all(coupleId) as Array<{ question_id: number }>
    ).map((r) => r.question_id),
  );
  const freshPool = all.filter((q) => !answered.has(q.id) && !recent.has(q.id));
  const unansweredPool = freshPool.length ? freshPool : all.filter((q) => !answered.has(q.id));
  const list = unansweredPool.length ? unansweredPool : all.filter((q) => !recent.has(q.id));
  const candidates = list.length ? list : all;
  const idx = Math.abs(dayNumber(day) + coupleId * 7) % candidates.length;
  const chosen = candidates[idx]!;
  conn.prepare('INSERT INTO couple_questions (couple_id, day, question_id, created_at) VALUES (?, ?, ?, ?)').run(coupleId, day, chosen.id, nowSec());
  return chosen;
}

export interface QuestionView {
  uid: string;
  text: string;
  day: string;
  my_answer: string | null;
  partner_answer: string | null;
  answered: boolean;
  /** 只说明 ta 答没答，不泄露答案（答案要等自己也答了才揭晓）。 */
  partner_answered: boolean;
  revealed: boolean;
}

function questionView(userId: number, q: QuestionRow, coupleId: number, partnerId: number, day: string): QuestionView {
  const conn = getDb();
  const answers = conn
    .prepare('SELECT user_id, answer FROM question_answers WHERE couple_id = ? AND question_id = ?')
    .all(coupleId, q.id) as Array<{ user_id: number; answer: string }>;
  const mine = answers.find((a) => a.user_id === userId)?.answer ?? null;
  const partner = answers.find((a) => a.user_id === partnerId)?.answer ?? null;
  return {
    uid: q.uid,
    text: q.text,
    day,
    my_answer: mine,
    partner_answer: mine && partner ? partner : null,
    answered: !!mine,
    partner_answered: !!partner,
    revealed: !!mine && !!partner,
  };
}

export function todayQuestion(userId: number): QuestionView {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const day = dayKey();
  const q = pickQuestionForCouple(c.id, day);
  return questionView(userId, q, c.id, c.partner_id, day);
}

export interface AnswerResult {
  question: QuestionView;
  revealed: boolean;
  entry_uid: string | null;
}

export function answerQuestion(userId: number, answer: string): AnswerResult {
  const text = answer.trim();
  if (!text) throw new AppError('VALIDATION', '答案不能为空');
  if (text.length > 500) throw new AppError('VALIDATION', '答案太长（≤500 字）');
  return tx(() => {
    const conn = getDb();
    const c = requireCouple(conn, userId);
    const day = dayKey();
    const q = pickQuestionForCouple(c.id, day);
    const already = conn
      .prepare('SELECT answer FROM question_answers WHERE couple_id = ? AND question_id = ? AND user_id = ?')
      .get(c.id, q.id, userId) as { answer: string } | undefined;
    if (already) throw new AppError('CONFLICT', '今天已经答过了');
    conn
      .prepare('INSERT INTO question_answers (couple_id, question_id, user_id, answer, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(c.id, q.id, userId, text, nowSec());
    const view = questionView(userId, q, c.id, c.partner_id, day);
    let entryUid: string | null = null;
    if (view.revealed) {
      const partner = conn
        .prepare('SELECT answer FROM question_answers WHERE couple_id = ? AND question_id = ? AND user_id = ?')
        .get(c.id, q.id, c.partner_id) as { answer: string } | undefined;
      const entry = createEntry(userId, {
        kind: 'question',
        // 问题条目正文留空，展示走 serializeEntry 的 question 字段（按作答者分列）；旧条目仍保留原文，客户端按 kind 渲染。
        content: '',
        visibility: 'couple',
        refs: { question_uid: q.uid, day },
        source: 'system',
        source_uid: `question:${c.id}:${q.uid}`,
      });
      entryUid = (entry as { uid: string }).uid;
    }
    return { question: view, revealed: view.revealed, entry_uid: entryUid };
  });
}

/** 最近答过的题（含双方答案），用于"回放去年今天"。 */
export function questionHistory(userId: number, limit = 20): Array<{ day: string; text: string; mine: string | null; partner: string | null }> {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const rows = conn
    .prepare(
      `SELECT cq.day, q.id AS qid, q.uid AS quuid, q.text FROM couple_questions cq
         JOIN questions q ON q.id = cq.question_id
        WHERE cq.couple_id = ? ORDER BY cq.day DESC LIMIT ?`,
    )
    .all(c.id, limit) as Array<{ day: string; qid: number; quuid: string; text: string }>;
  const out: Array<{ day: string; text: string; mine: string | null; partner: string | null }> = [];
  for (const r of rows) {
    const answers = conn
      .prepare('SELECT user_id, answer FROM question_answers WHERE couple_id = ? AND question_id = ?')
      .all(c.id, r.qid) as Array<{ user_id: number; answer: string }>;
    const mine = answers.find((a) => a.user_id === userId)?.answer ?? null;
    const partner = answers.find((a) => a.user_id === c.partner_id)?.answer ?? null;
    out.push({ day: r.day, text: r.text, mine, partner: mine && partner ? partner : null });
  }
  return out;
}

/**
 * P-C8 今日一问 streak：只统计两人都答了的天数。
 * current_run：截至今天（今天还没都答完则截至昨天）的连续天数；断签不清零累计，文案由客户端写得温和。
 */
export function questionStats(userId: number): {
  total_days: number;
  current_run: number;
  best_run: number;
  last_together_day: string | null;
  answered_today: 'none' | 'mine' | 'both';
} {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const days = (
    conn
      .prepare(
        `SELECT cq.day FROM couple_questions cq
          WHERE cq.couple_id = ?
            AND (SELECT COUNT(DISTINCT qa.user_id) FROM question_answers qa
                  WHERE qa.couple_id = cq.couple_id AND qa.question_id = cq.question_id
                    AND qa.user_id IN (?, ?)) = 2
          ORDER BY cq.day`,
      )
      .all(c.id, userId, c.partner_id) as Array<{ day: string }>
  ).map((r) => dayNumber(r.day));
  const set = new Set(days);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const d of days) {
    run = prev !== null && d === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  const today = dayNumber(dayKey());
  let cur = 0;
  let d = set.has(today) ? today : today - 1;
  while (set.has(d)) {
    cur++;
    d--;
  }
  const q = todayQuestion(userId);
  const answered_today = q.answered && q.partner_answered ? 'both' : q.answered ? 'mine' : 'none';
  const lastRow = conn
    .prepare(
      `SELECT cq.day FROM couple_questions cq
        WHERE cq.couple_id = ?
          AND (SELECT COUNT(DISTINCT qa.user_id) FROM question_answers qa
                WHERE qa.couple_id = cq.couple_id AND qa.question_id = cq.question_id AND qa.user_id IN (?, ?)) = 2
        ORDER BY cq.day DESC LIMIT 1`,
    )
    .get(c.id, userId, c.partner_id) as { day: string } | undefined;
  return { total_days: days.length, current_run: cur, best_run: best, last_together_day: lastRow?.day ?? null, answered_today };
}

/** 往年的今天答过的题（回放）。 */
export function questionOnThisDay(userId: number): { day: string; text: string; mine: string | null; partner: string | null } | null {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const today = dayKey();
  const [, mm, dd] = today.split('-') as [string, string, string];
  const rows = conn
    .prepare(
      `SELECT cq.day, q.id AS qid, q.text FROM couple_questions cq
         JOIN questions q ON q.id = cq.question_id
        WHERE cq.couple_id = ? AND substr(cq.day, 6) = ? AND cq.day < ?
        ORDER BY cq.day DESC LIMIT 1`,
    )
    .all(c.id, `${mm}-${dd}`, today) as Array<{ day: string; qid: number; text: string }>;
  const r = rows[0];
  if (!r) return null;
  const answers = conn
    .prepare('SELECT user_id, answer FROM question_answers WHERE couple_id = ? AND question_id = ?')
    .all(c.id, r.qid) as Array<{ user_id: number; answer: string }>;
  const mine = answers.find((a) => a.user_id === userId)?.answer ?? null;
  const partner = answers.find((a) => a.user_id === c.partner_id)?.answer ?? null;
  return { day: r.day, text: r.text, mine, partner: mine && partner ? partner : null };
}

// ── 那年今日 / 随机漫步 ──

export interface MemoryCard {
  uid: string;
  kind: string;
  title: string;
  content: string;
  occurred_at: number;
  author_uid: string;
  author_name: string;
}

const MEMORY_COLS = 'uid, kind, title, content, occurred_at, author_id';

function memoryFromRow(conn: ReturnType<typeof getDb>, row: { uid: string; kind: string; title: string; content: string; occurred_at: number; author_id: number }, names: Map<number, { uid: string; nickname: string }>): MemoryCard {
  const who = names.get(row.author_id);
  return {
    uid: row.uid,
    kind: row.kind,
    title: row.title,
    content: row.content,
    occurred_at: row.occurred_at,
    author_uid: who?.uid ?? '',
    author_name: who?.nickname ?? '',
  };
}

/** 那年今日：去年（或更早）的今天写的条目。 */

export function onThisDay(userId: number): { day: string; years: Array<{ year: string; items: MemoryCard[] }> } {
  const conn = getDb();
  // 未绑定也可用（只看自己）；已绑定时伴侣的条目只取非私有、非未解锁胶囊，
  // 情侣级还必须属于当前这段关系（不把前一段关系的内容带进来）。
  const c = effectiveActiveCoupleOf(conn, userId);
  const today = dayKey();
  const [, mm, dd] = today.split('-') as [string, string, string];
  const now = nowSec();
  const targetMmDd = `${mm}-${dd}`;
  // 先在 SQL 按 MM-DD 过滤（用配置时区的固定偏移换算，边界条目再由 JS 的 dayKey 兜底），
  // 避免「先 LIMIT 60 再过滤」把早年同日的条目截掉。
  const tzOffset = tzOffsetSec(now);
  const scope = entryScope(conn, userId, now);
  const full = scope.fullWhere('e');
  const rows = conn
    .prepare(
      `SELECT ${MEMORY_COLS} FROM entries e
        WHERE e.state = 'normal' AND e.kind <> 'comment' AND ${full.sql}
          AND e.author_id IN (?, ?)
          AND e.occurred_at < ?
          AND strftime('%m-%d', e.occurred_at + ?, 'unixepoch') = ?
        ORDER BY e.occurred_at DESC LIMIT 60`,
    )
    .all(...full.params, userId, c?.partner_id ?? -1, dayStartSec(`${today.slice(0, 4)}-01-01`), tzOffset, targetMmDd) as Array<{
    uid: string;
    kind: string;
    title: string;
    content: string;
    occurred_at: number;
    author_id: number;
  }>;
  // 用配置时区的 dayKey 做权威复核（strftime 偏移是近似值，DST 边界可能差一两天）
  const filtered = rows.filter((r) => dayKey(r.occurred_at).slice(5) === targetMmDd);
  const names = getUserBriefMap(conn, filtered.map((r) => r.author_id));
  const byYear = new Map<string, MemoryCard[]>();
  for (const r of filtered) {
    const year = dayKey(r.occurred_at).slice(0, 4);
    if (year >= today.slice(0, 4)) continue;
    const list = byYear.get(year) ?? [];
    list.push(memoryFromRow(conn, r, names));
    byYear.set(year, list);
  }
  return {
    day: today,
    years: [...byYear.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([year, items]) => ({ year, items })),
  };
}

/** 随机翻开一页（只抽可见范围内的条目，返回完整序列化 Entry，兼容旧字段 author_uid/author_name）。 */
export function randomMemory(userId: number) {
  const conn = getDb();
  const c = effectiveActiveCoupleOf(conn, userId);
  const now = nowSec();
  const scope = entryScope(conn, userId, now);
  const vis = scope.visibleWhere('e');
  const row = (
    c
      ? conn
          .prepare(
            `SELECT e.* FROM entries e
              WHERE e.state = 'normal' AND e.kind <> 'comment' AND e.kind <> 'capsule'
                AND e.visibility IN ('couple','public')
                AND (e.visibility <> 'couple' OR e.couple_id = ?)
                AND e.author_id IN (?, ?)
                AND ${vis.sql}
              ORDER BY RANDOM() LIMIT 1`,
          )
          .get(c.id, userId, c.partner_id, ...vis.params)
      : conn
          .prepare(
            `SELECT e.* FROM entries e
              WHERE e.state = 'normal' AND e.kind <> 'comment' AND e.kind <> 'capsule'
                AND e.author_id = ?
                AND ${vis.sql}
              ORDER BY RANDOM() LIMIT 1`,
          )
          .get(userId, ...vis.params)
  ) as EntryRow | undefined;
  if (!row) return null;
  const serialized = serializeEntry(conn, userId, row);
  return {
    ...serialized,
    author_uid: serialized.author.uid,
    author_name: serialized.author.nickname,
  };
}

// ── 我们的月刊 ──

export interface MonthlyRecap {
  month: string;
  entry_count: number;
  by_author: Array<{ uid: string; name: string; count: number }>;
  photo_count: number;
  locations: string[];
  tags: Array<{ tag: string; count: number }>;
  wishes_done: number;
  games: number;
  quote_a: { uid: string; name: string; text: string } | null;
  quote_b: { uid: string; name: string; text: string } | null;
  days_written: number;
  /** 本月代表照片 uid（≤9，优先 couple 级），供月刊海报 3×3。 */
  photos: string[];
  /** 本月双方都作答的今日一问次数。 */
  question_days: number;
  /** 本月置顶那一条的正文（已截 30 字），没有置顶为 null；海报「一句话」优先用它。 */
  pinned_text: string | null;
  /** 月刊海报引语：本月置顶的 memo 优先，否则最长的 memo 正文（已截 30 字、带省略号）。 */
  poster_quote: { text: string; name: string; pinned: boolean } | null;
}

/** 月刊：只统计可见范围内的条目（口径与年刊/里程碑统一，见 digest.ts），绝不泄漏 private 内容。 */
export function monthlyRecap(userId: number, month: string): MonthlyRecap {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError('VALIDATION', 'month 需要是 YYYY-MM');
  const conn = getDb();
  requireCouple(conn, userId); // 未绑定情侣：409
  const { from, to } = monthRange(month);
  const d = periodDigest(userId, { from, to });
  return {
    month,
    entry_count: d.entryCount,
    by_author: d.byAuthor,
    photo_count: d.photoCount,
    locations: d.locations,
    tags: d.tags.slice(0, 8),
    wishes_done: d.wishesDone,
    games: d.games,
    quote_a: d.quoteA,
    quote_b: d.quoteB,
    days_written: d.daysWritten,
    photos: d.photos,
    question_days: d.questionDays,
    pinned_text: d.pinnedText,
    poster_quote: d.posterQuote,
  };
}

// ---------- P-C9 年度回顾 ----------
export interface YearRecap {
  year: number;
  bound: boolean;
  together_days: number | null;
  entry_count: number;
  photo_count: number;
  months: Array<{ month: number; count: number }>;
  photos: string[];
  wishes_done: number;
  question_days: number;
  events: Array<{ uid: string; title: string; date: string; kind: string; repeat: boolean }>;
  tags: Array<{ tag: string; count: number }>;
  quote_a: { uid: string; name: string; text: string } | null;
  quote_b: { uid: string; name: string; text: string } | null;
}

/**
 * 年度回顾：只汇总请求者能看到的条目（经 kernel/access，统一在 digest.ts），未解锁胶囊不计内容；
 * 未绑定时只汇总自己。
 */
export function yearlyRecap(userId: number, yearStr: string): YearRecap {
  if (!/^\d{4}$/.test(yearStr)) throw new AppError('VALIDATION', 'year 需要是 YYYY');
  const year = Number(yearStr);
  const conn = getDb();
  const now = nowSec();
  const { from, to } = yearRange(year);
  const d = periodDigest(userId, { from, to });

  const months: Array<{ month: number; count: number }> = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, count: 0 }));
  for (const r of d.rows) {
    const m = Number(dayKey(r.occurred_at).slice(5, 7));
    if (m >= 1 && m <= 12) months[m - 1]!.count += 1;
  }

  const events = d.coupleId
    ? (
        conn.prepare('SELECT uid, title, date, kind, repeat FROM events WHERE couple_id = ? ORDER BY date ASC').all(d.coupleId) as Array<{
          uid: string;
          title: string;
          date: string;
          kind: string;
          repeat: number;
        }>
      )
        .filter((e) => e.repeat === 1 || e.date.startsWith(`${year}-`))
        .map((e) => ({ uid: e.uid, title: e.title, date: e.date, kind: e.kind, repeat: !!e.repeat }))
    : [];

  let togetherDays: number | null = null;
  if (d.coupleId && d.startDate) {
    const start = new Date(`${d.startDate}T00:00:00Z`).getTime() / 1000;
    togetherDays = Math.max(0, Math.floor((Math.min(to, now) - start) / 86400));
  }

  return {
    year,
    bound: d.bound,
    together_days: togetherDays,
    entry_count: d.entryCount,
    photo_count: d.photoCount,
    months,
    photos: pickQuarterPhotos(d.photoCandidates),
    wishes_done: d.wishesDone,
    question_days: d.questionDays,
    events,
    tags: d.tags.slice(0, 5),
    quote_a: d.quoteA,
    quote_b: d.quoteB,
  };
}

// ---------- P-C1 首页「今天」聚合卡 ----------
export interface TodaySummary {
  bound: boolean;
  partner: { uid: string; username: string; nickname: string; avatar_attachment_uid: string | null } | null;
  /** ta 的显示名（未绑定 null）：小卡/小组件标题用，避免前端各处拼 nickname。 */
  partner_name: string | null;
  /** days = 今天 − 起始日；day_number = days + 1（「在一起第 N 天」用这个）。 */
  together: { days: number; day_number: number; start_date: string | null } | null;
  next_event: EventView | null;
  question: { text: string; answered: boolean; partner_answered: boolean; revealed: boolean } | null;
  partner_latest: ReturnType<typeof getEntry> | null;
  on_this_day: number;
  /** 自己写过内容的天数（未绑定时首页展示「已记录 N 天」）。 */
  recorded_days: number;
  /** 今天两人的早晚安回执（未绑定 partner 为 null）。 */
  greetings: import('../greetings/service.js').TodayGreetings;
}

function recordedDays(conn: ReturnType<typeof getDb>, userId: number): number {
  const row = conn
    .prepare(
      `SELECT COUNT(DISTINCT strftime('%Y-%m-%d', occurred_at, 'unixepoch', 'localtime')) AS n
         FROM entries WHERE author_id = ? AND deleted_at IS NULL AND state = 'normal' AND kind <> 'comment'`,
    )
    .get(userId) as { n: number };
  return row.n;
}

/** 一次请求拿齐首页卡片需要的东西；未绑定时只返回 bound=false 与那年今日数量。 */
import { todayGreetings } from '../greetings/service.js';

export function todaySummary(userId: number): TodaySummary {
  const conn = getDb();
  const memories = onThisDay(userId).years.reduce((n, y) => n + y.items.length, 0);
  const couple = effectiveActiveCoupleOf(conn, userId);
  const recorded = recordedDays(conn, userId);
  if (!couple) {
    return {
      bound: false, partner: null, partner_name: null, together: null, next_event: null, question: null,
      partner_latest: null, on_this_day: memories, recorded_days: recorded,
      greetings: todayGreetings(userId, null),
    };
  }
  const partner = conn
    .prepare('SELECT uid, username, nickname, avatar_attachment_uid FROM users WHERE id = ?')
    .get(couple.partner_id) as TodaySummary['partner'];
  const next = listEvents(userId)
    .filter((e) => e.days_left !== null)
    .sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0))[0] ?? null;
  const q = todayQuestion(userId);
  const scope = entryScope(conn, userId, nowSec());
  const full = scope.fullWhere('e');
  const latest = conn
    .prepare(
      `SELECT e.uid FROM entries e
        WHERE e.author_id = ? AND e.visibility = 'couple' AND e.couple_id = ?
          AND e.state = 'normal' AND e.kind <> 'comment' AND ${full.sql}
        ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1`,
    )
    .get(couple.partner_id, couple.id, ...full.params) as { uid: string } | undefined;
  let partnerLatest: TodaySummary['partner_latest'] = null;
  if (latest) {
    try {
      partnerLatest = getEntry(userId, latest.uid);
    } catch {
      partnerLatest = null;
    }
  }
  return {
    bound: true,
    partner,
    partner_name: partner?.nickname || partner?.username || null,
    together: (() => {
      const t = togetherDays(userId);
      return t ? { ...t, day_number: t.days + 1 } : null;
    })(),
    next_event: next,
    question: {
      text: q.text,
      answered: q.answered,
      partner_answered: q.partner_answered,
      revealed: q.revealed,
    },
    partner_latest: partnerLatest,
    on_this_day: memories,
    recorded_days: recorded,
    greetings: todayGreetings(userId, couple.partner_id),
  };
}

// ── 共享日程 / 月历（P-C2） ──


export interface CalendarDay {
  mine: number;
  partner: number;
  plans: number;
  events: string[];
}

export function calendarMonth(userId: number, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError('VALIDATION', 'month 格式应为 YYYY-MM');
  const conn = getDb();
  const couple = effectiveActiveCoupleOf(conn, userId);
  const authorIds = couple ? [userId, couple.partner_id] : [userId];
  const { from, to } = monthRange(month);
  const rows = listCalendarRows(userId, authorIds, from, to);
  const days: Record<string, CalendarDay> = {};
  const day = (k: string) => (days[k] ??= { mine: 0, partner: 0, plans: 0, events: [] });
  const plans = [];
  for (const { row, entry } of rows) {
    const k = dayKey(row.occurred_at);
    const d = day(k);
    if (row.author_id === userId) d.mine++;
    else d.partner++;
    if (row.is_plan) {
      d.plans++;
      plans.push(entry);
    }
  }
  // 纪念日角标：当月出现的日期（每年重复的按月日匹配）
  const events: { uid: string; title: string; date: string; kind: string; repeat: boolean }[] = [];
  if (couple) {
    const evs = conn.prepare('SELECT * FROM events WHERE couple_id = ?').all(couple.id) as EventRow[];
    const [y, m] = month.split('-') as [string, string];
    for (const ev of evs) {
      for (const date of occurrenceInYear(ev, Number(y)).filter((d) => d.slice(5, 7) === m)) {
        events.push({ uid: ev.uid, title: ev.title, date, kind: ev.kind, repeat: ev.repeat === 1 });
        day(date).events.push(ev.title);
      }
    }
  }
  return { month, bound: !!couple, days, plans, events };
}

// ── 桌面小组件（P-C3，Locket 形态） ──

export interface WidgetSummary {
  bound: boolean;
  partner_name: string | null;
  day_number: number | null;
  next_event: { title: string; date: string; days_left: number } | null;
  /** 已绑定：伴侣最新一张情侣级照片；未绑定：自己最近一张照片。没有则 null。 */
  photo: { uid: string; url: string; from: 'partner' | 'me'; entry_uid: string; caption: string; at: number } | null;
  recorded_days: number;
}

/** 小组件只取图片附件：条目正常、非评论、非胶囊（胶囊解锁前也不该上桌面）。 */
function latestPhoto(conn: ReturnType<typeof getDb>, where: string, args: unknown[]) {
  return conn
    .prepare(
      `SELECT a.uid AS uid, e.uid AS entry_uid, e.content AS content, e.occurred_at AS at
         FROM attachments a JOIN entries e ON e.uid = a.entry_uid
        WHERE a.mime_type LIKE 'image/%' AND e.deleted_at IS NULL AND e.state = 'normal'
          AND e.kind NOT IN ('comment','capsule') AND ${where}
        ORDER BY e.occurred_at DESC, e.id DESC, a.id ASC LIMIT 1`,
    )
    .get(...args) as { uid: string; entry_uid: string; content: string; at: number } | undefined;
}

export function widgetSummary(userId: number): WidgetSummary {
  const conn = getDb();
  const couple = effectiveActiveCoupleOf(conn, userId);
  const recorded = recordedDays(conn, userId);
  const toPhoto = (p: ReturnType<typeof latestPhoto>, from: 'partner' | 'me') =>
    p
      ? {
          uid: p.uid,
          url: `/api/v1/attachments/${p.uid}`,
          from,
          entry_uid: p.entry_uid,
          caption: (p.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 40),
          at: p.at,
        }
      : null;
  if (!couple) {
    const mine = latestPhoto(conn, 'e.author_id = ?', [userId]);
    return { bound: false, partner_name: null, day_number: null, next_event: null, photo: toPhoto(mine, 'me'), recorded_days: recorded };
  }
  // 互相屏蔽后不再下发对方的小组件数据（视同未绑定）
  if (isBlockedEitherWay(conn, userId, couple.partner_id)) {
    const mineOnly = latestPhoto(conn, 'e.author_id = ?', [userId]);
    return { bound: false, partner_name: null, day_number: null, next_event: null, photo: toPhoto(mineOnly, 'me'), recorded_days: recorded };
  }
  const partner = conn.prepare('SELECT username, nickname FROM users WHERE id = ?').get(couple.partner_id) as
    | { username: string; nickname: string | null }
    | undefined;
  const full = entryScope(conn, userId, nowSec()).fullWhere('e');
  const theirs = latestPhoto(
    conn,
    `e.author_id = ? AND e.visibility = 'couple' AND e.couple_id = ? AND ${full.sql}`,
    [couple.partner_id, couple.id, ...full.params],
  );
  const next = listEvents(userId)
    .filter((e) => e.days_left !== null)
    .sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0))[0];
  const t = togetherDays(userId);
  return {
    bound: true,
    partner_name: partner ? partner.nickname || partner.username : null,
    day_number: t ? t.days + 1 : null,
    next_event: next && next.days_left !== null ? { title: next.title, date: next.next_date ?? next.date, days_left: next.days_left } : null,
    photo: toPhoto(theirs, 'partner'),
    recorded_days: recorded,
  };
}

// ── 纪念日当天聚合（P-C5） ──

/** 往年每一次纪念日当天，两个人记下的内容（逐条过可见性），按年份倒序。 */
export function eventMemories(userId: number, uid: string) {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const row = conn.prepare('SELECT * FROM events WHERE uid = ? AND couple_id = ?').get(uid, c.id) as EventRow | undefined;
  if (!row) throw new AppError('NOT_FOUND', '纪念日不存在');
  const today = dayKey();
  const startYear = Number(row.date.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  const years: { year: number; date: string; items: ReturnType<typeof listCalendarRows>[number]['entry'][] }[] = [];
  for (let y = thisYear; y >= startYear && years.length < 30; y--) {
    for (const date of occurrenceInYear(row, y)) {
      if (date > today) continue;
      const from = dayStartSec(date);
      const items = listCalendarRows(userId, [userId, c.partner_id], from, from + 86400).map((x) => x.entry);
      years.push({ year: y, date, items });
    }
  }
  return { event: serializeEvent(row, today), years };
}

/** 今天需要提醒的纪念日（给 P-C6 推送调度用）。 */
export function dueReminders(today: string = dayKey()) {
  const conn = getDb();
  const rows = conn
    .prepare(`SELECT ev.* FROM events ev JOIN couples c ON c.id = ev.couple_id AND c.status = 'active'`)
    .all() as EventRow[];
  return rows
    .map((r) => ({ couple_id: r.couple_id, event: serializeEvent(r, today) }))
    .filter((x) => x.event.reminder_due !== null);
}
