/**
 * 关系里程碑自动回顾（A2）：在一起第 100 / 365 / 520 / 1000 天、恋爱周年与重复纪念日。
 * 只汇总请求者能看到的条目（couple 可见 + 自己写的），绝不泄漏 private 内容。
 */
import { getDb } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { AppError } from '../../kernel/errors.js';
import { activeCoupleOf, type Visibility } from '../../kernel/access/index.js';
import { getUserBriefMap } from '../../kernel/users.js';
import { dayKey, requireCouple, togetherDays, occurrenceInYear, type EventRow } from './service.js';

export const MILESTONE_DAYS = [100, 365, 520, 1000] as const;

export interface MilestoneItem {
  key: string;
  type: 'days' | 'couple_anniversary' | 'event_anniversary';
  title: string;
  date: string;
  days_until: number;
  reached: boolean;
  is_today: boolean;
  day?: number;
  years?: number;
}

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** 与 monthlyRecap 相同的站点时区口径（Asia/Shanghai，固定 -8h） */
function dayStartTs(day: string): number {
  return Math.floor(new Date(`${day}T00:00:00Z`).getTime() / 1000) - 8 * 3600;
}

/** start_date 的月日在公历年 year 的发生日期；2 月 29 日在平年落到 2 月 28 日 */
function coupleAnniversaryInYear(start: string, year: number): string {
  const md = start.slice(5);
  if (md === '02-29') {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return `${year}-${leap ? '02-29' : '02-28'}`;
  }
  return `${year}-${md}`;
}

function milestoneItem(base: Omit<MilestoneItem, 'days_until' | 'reached' | 'is_today'>, today: string): MilestoneItem {
  const daysUntil = dayNumber(base.date) - dayNumber(today);
  return { ...base, days_until: daysUntil, reached: daysUntil <= 0, is_today: daysUntil === 0 };
}

export function listMilestones(userId: number): { today: string; together: { days: number; day_number: number; start_date: string | null } | null; items: MilestoneItem[] } {
  const today = dayKey();
  const conn = getDb();
  const couple = activeCoupleOf(conn, userId);
  const together = togetherDays(userId);
  if (!couple || !together || !together.start_date) return { today, together, items: [] };
  const start = together.start_date;
  const startYear = Number(start.slice(0, 4));
  const items: MilestoneItem[] = [];

  // 1) 第 100 / 365 / 520 / 1000 天
  for (const day of MILESTONE_DAYS) {
    const date = addDays(start, day - 1);
    items.push(milestoneItem({ key: `days-${day}`, type: 'days', title: `在一起第 ${day} 天`, date, day }, today));
  }

  // 2) 在一起周年：已到达的（最多最近 10 个）+ 下一个即将到来的
  const currentYear = Number(today.slice(0, 4));
  const anniversaries: Array<{ date: string; year: number }> = [];
  for (let y = startYear + 1; y <= currentYear + 2; y++) {
    anniversaries.push({ date: coupleAnniversaryInYear(start, y), year: y });
  }
  const reached = anniversaries.filter((a) => a.date <= today).slice(-10);
  const upcoming = anniversaries.find((a) => a.date > today);
  for (const a of upcoming ? [...reached, upcoming] : reached) {
    const years = a.year - startYear;
    items.push(
      milestoneItem(
        { key: `couple-anniv-${a.year}`, type: 'couple_anniversary', title: `在一起 ${years} 周年`, date: a.date, years },
        today,
      ),
    );
  }

  // 3) 重复的纪念日事件（公历/农历都按 occurrenceInYear 展开）
  const events = conn
    .prepare("SELECT uid, title, date, repeat, calendar, lunar_month, lunar_day FROM events WHERE couple_id = ? AND repeat = 1 AND kind = 'anniversary'")
    .all(couple.id) as Array<Pick<EventRow, 'uid' | 'title' | 'date' | 'repeat' | 'calendar' | 'lunar_month' | 'lunar_day'>>;
  for (const ev of events) {
    const evStartYear = Number(ev.date.slice(0, 4));
    const dates: string[] = [];
    for (let y = evStartYear; y <= currentYear + 2; y++) {
      for (const d of occurrenceInYear(ev, y)) {
        if (d >= ev.date && !dates.includes(d)) dates.push(d);
      }
    }
    dates.sort();
    const evReached = dates.filter((d) => d <= today).slice(-5);
    const evUpcoming = dates.find((d) => d > today);
    for (const d of evUpcoming ? [...evReached, evUpcoming] : evReached) {
      const years = Number(d.slice(0, 4)) - evStartYear;
      items.push(
        milestoneItem(
          {
            key: `event-anniv-${ev.uid}-${d}`,
            type: 'event_anniversary',
            title: years > 0 ? `${ev.title} · ${years} 周年` : ev.title,
            date: d,
            years,
          },
          today,
        ),
      );
    }
  }

  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { today, together, items };
}

export interface MilestoneRecap {
  key: string;
  type: MilestoneItem['type'];
  title: string;
  date: string;
  from: string;
  to: string;
  /** 到那一天为止，在一起第几天 */
  days_together: number;
  entry_count: number;
  photo_count: number;
  days_written: number;
  tags: Array<{ tag: string; count: number }>;
  photos: string[];
  wishes_done: number;
  question_days: number;
  quote_a: { uid: string; name: string; text: string } | null;
  quote_b: { uid: string; name: string; text: string } | null;
}

function clipQuote(raw: string, max = 30): string {
  const t = raw.trim().replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function pickRecapPhotos(conn: ReturnType<typeof getDb>, ids: number[]): string[] {
  if (!ids.length) return [];
  const ph = ids.map(() => '?').join(',');
  const rows = conn
    .prepare(
      `SELECT a.uid AS photo_uid, e.visibility, e.occurred_at
         FROM attachments a JOIN entries e ON e.uid = a.entry_uid
        WHERE e.id IN (${ph}) AND e.deleted_at IS NULL
        ORDER BY e.occurred_at ASC, a.id ASC`,
    )
    .all(...ids) as Array<{ photo_uid: string; visibility: Visibility; occurred_at: number }>;
  const rank = (v: Visibility) => (v === 'couple' ? 0 : 1);
  const sorted = [...rows].sort((a, b) => rank(a.visibility) - rank(b.visibility) || a.occurred_at - b.occurred_at);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of sorted) {
    if (seen.has(r.photo_uid)) continue;
    seen.add(r.photo_uid);
    out.push(r.photo_uid);
    if (out.length >= 9) break;
  }
  return out;
}

export function milestoneRecap(userId: number, key: string): MilestoneRecap {
  const conn = getDb();
  const c = requireCouple(conn, userId);
  const today = dayKey();
  const start = c.start_date ?? dayKey();
  let type: MilestoneItem['type'];
  let title: string;
  let from: string;
  let to: string;
  let daysTogether: number;

  const daysMatch = /^days-(\d+)$/.exec(key);
  const coupleMatch = /^couple-anniv-(\d{4})$/.exec(key);
  const eventMatch = /^event-anniv-(.+)-(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (daysMatch) {
    const day = Number(daysMatch[1]);
    if (!(MILESTONE_DAYS as readonly number[]).includes(day)) throw new AppError('NOT_FOUND', '没有这个里程碑');
    type = 'days';
    title = `在一起第 ${day} 天`;
    from = start;
    to = addDays(start, day - 1);
    daysTogether = day;
  } else if (coupleMatch) {
    const year = Number(coupleMatch[1]);
    const startYear = Number(start.slice(0, 4));
    if (year <= startYear) throw new AppError('NOT_FOUND', '没有这个里程碑');
    type = 'couple_anniversary';
    const years = year - startYear;
    title = `在一起 ${years} 周年`;
    from = year - 1 === startYear ? start : coupleAnniversaryInYear(start, year - 1);
    to = coupleAnniversaryInYear(start, year);
    daysTogether = dayNumber(to) - dayNumber(start) + 1;
  } else if (eventMatch) {
    const [, uid, date] = eventMatch as unknown as [string, string, string];
    const ev = conn
      .prepare("SELECT uid, title, date, repeat, calendar, lunar_month, lunar_day FROM events WHERE couple_id = ? AND uid = ?")
      .get(c.id, uid) as Pick<EventRow, 'uid' | 'title' | 'date' | 'repeat' | 'calendar' | 'lunar_month' | 'lunar_day'> | undefined;
    if (!ev) throw new AppError('NOT_FOUND', '没有这个里程碑');
    const evStartYear = Number(ev.date.slice(0, 4));
    const year = Number(date.slice(0, 4));
    const years = year - evStartYear;
    // 上一次发生日期：尽量取上一年；农历/闰年取同一事件上一年度里早于本次的最后一次
    const prevCandidates: string[] = [];
    for (let y = year - 2; y <= year - 1; y++) {
      for (const d of occurrenceInYear(ev, y)) if (d < date) prevCandidates.push(d);
    }
    prevCandidates.sort();
    type = 'event_anniversary';
    title = years > 0 ? `${ev.title} · ${years} 周年` : ev.title;
    from = prevCandidates.length ? prevCandidates[prevCandidates.length - 1]! : ev.date > date ? date : ev.date;
    to = date;
    daysTogether = dayNumber(to) - dayNumber(start) + 1;
  } else {
    throw new AppError('NOT_FOUND', '没有这个里程碑');
  }

  if (to > today) throw new AppError('CONFLICT', '还没到这一天，到了再来看回顾');
  if (from > to) from = to;

  const fromTs = dayStartTs(from);
  const toTs = dayStartTs(addDays(to, 1));
  const rows = conn
    .prepare(
      `SELECT id, content, author_id, kind, occurred_at, pinned FROM entries
        WHERE deleted_at IS NULL AND state = 'normal' AND kind <> 'comment'
          AND author_id IN (?, ?) AND occurred_at >= ? AND occurred_at < ?
          AND ((visibility = 'couple' AND couple_id = ?) OR author_id = ?)
          AND NOT (kind = 'capsule' AND locked_until IS NOT NULL AND locked_until > ?)`,
    )
    .all(c.user_a_id, c.user_b_id, fromTs, toTs, c.id, userId, nowSec()) as Array<{
    id: number;
    content: string;
    author_id: number;
    kind: string;
    occurred_at: number;
    pinned: number;
  }>;

  const names = getUserBriefMap(conn, [c.user_a_id, c.user_b_id]);
  const ids = rows.map((r) => r.id);
  let photoCount = 0;
  let tags: Array<{ tag: string; count: number }> = [];
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    photoCount = (conn.prepare(`SELECT COUNT(*) AS n FROM attachments WHERE entry_uid IN (SELECT uid FROM entries WHERE id IN (${ph}))`).get(...ids) as { n: number }).n;
    tags = (
      conn
        .prepare(`SELECT t.name AS tag, COUNT(*) AS n FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id IN (${ph}) GROUP BY t.name ORDER BY n DESC LIMIT 6`)
        .all(...ids) as Array<{ tag: string; n: number }>
    ).map((t) => ({ tag: t.tag, count: t.n }));
  }
  const wishesDone = (
    conn.prepare('SELECT COUNT(*) AS n FROM wishes WHERE couple_id = ? AND done = 1 AND done_at >= ? AND done_at < ?').get(c.id, fromTs, toTs) as { n: number }
  ).n;
  const questionDays = (
    conn
      .prepare(
        `SELECT COUNT(*) AS n FROM (
           SELECT cq.day FROM couple_questions cq
             JOIN question_answers qa ON qa.couple_id = cq.couple_id AND qa.question_id = cq.question_id
            WHERE cq.couple_id = ? AND cq.day >= ? AND cq.day <= ? AND qa.user_id IN (?, ?)
            GROUP BY cq.day HAVING COUNT(DISTINCT qa.user_id) = 2)`,
      )
      .get(c.id, from, to, c.user_a_id, c.user_b_id) as { n: number }
  ).n;

  const pickQuote = (uid: number) => {
    const memos = rows.filter((r) => r.author_id === uid && r.kind === 'memo' && r.content.trim().length > 0);
    if (!memos.length) return null;
    const pinned = memos.filter((r) => r.pinned === 1).sort((a, b) => b.occurred_at - a.occurred_at)[0];
    const best = pinned ?? memos.reduce((a, b) => (b.content.length > a.content.length ? b : a));
    const brief = names.get(uid);
    return brief ? { uid: brief.uid, name: brief.nickname, text: clipQuote(best.content) } : null;
  };

  return {
    key,
    type,
    title,
    date: to,
    from,
    to,
    days_together: daysTogether,
    entry_count: rows.length,
    photo_count: photoCount,
    days_written: new Set(rows.map((r) => dayKey(r.occurred_at))).size,
    tags,
    photos: pickRecapPhotos(conn, ids),
    wishes_done: wishesDone,
    question_days: questionDays,
    quote_a: pickQuote(c.user_a_id),
    quote_b: pickQuote(c.user_b_id),
  };
}
