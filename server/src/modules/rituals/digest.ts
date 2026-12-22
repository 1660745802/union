/**
 * 周期摘要（period digest）：月刊、年度回顾、里程碑回顾共用的取数与统计。
 *
 * 三个回顾原来各写一份条目/照片/标签/愿望/答题/引语 SQL，可见性与胶囊解锁口径容易漂移。
 * 这里一个接口把「一个时间段内请求者能看到什么」算清楚，三个回顾只做时间窗与标签数的适配。
 * 可见性统一走 kernel/access 的 entryScope().fullWhere：自己的条目 + 情侣可见的对方条目 +
 * 公开条目（对方 public 现在也计入），未解锁胶囊不计。
 */
import { getDb } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { dayKey } from '../../kernel/calendar.js';
import { effectiveActiveCoupleOf, type Visibility } from '../../kernel/access/index.js';
import { entryScope } from '../../kernel/access/scope.js';
import { getUserBriefMap } from '../../kernel/users.js';

export interface DigestEntry {
  id: number;
  author_id: number;
  kind: string;
  content: string;
  occurred_at: number;
  pinned: number;
  location_name: string | null;
}

export interface DigestPhoto {
  photo_uid: string;
  visibility: Visibility;
  occurred_at: number;
}

export interface DigestQuote {
  uid: string;
  name: string;
  text: string;
}

export interface DigestPosterQuote {
  text: string;
  name: string;
  pinned: boolean;
}

export interface PeriodDigest {
  bound: boolean;
  coupleId: number | null;
  userAId: number;
  userBId: number | null;
  /** 情侣起始日（YYYY-MM-DD）；未绑定为 null。 */
  startDate: string | null;
  rows: DigestEntry[];
  entryCount: number;
  daysWritten: number;
  byAuthor: Array<{ uid: string; name: string; count: number }>;
  photoCount: number;
  /** 按 attach 顺序的全部照片候选（年刊再按季度挑，其它按时间挑）。 */
  photoCandidates: DigestPhoto[];
  /** 时间顺序、couple 级优先的 ≤9 张照片。 */
  photos: string[];
  /** 按出现次数降序的全部标签；各回顾自行截取前 N。 */
  tags: Array<{ tag: string; count: number }>;
  locations: string[];
  wishesDone: number;
  games: number;
  questionDays: number;
  quoteA: DigestQuote | null;
  quoteB: DigestQuote | null;
  pinnedText: string | null;
  posterQuote: DigestPosterQuote | null;
}

const QUOTE_LEAD = /^[，。、；：？！…·—～~,.!?;:)\]}）】》]+/;
const QUOTE_TAIL = /[，。、；：？！…·—～~,.!?;:(\[{（【《]+$/;
/** 引语裁剪（月刊/年刊）：按字符数截断（不切 emoji 等代理对），行首行尾不留标点。 */
export function clipQuote(raw: string, max = 60): string {
  const text = raw.trim().replace(/\s+/g, ' ').replace(QUOTE_LEAD, '');
  const chars = Array.from(text);
  if (chars.length <= max) return text; // 不截断时原样保留（含句末标点）
  return `${chars.slice(0, max).join('').replace(QUOTE_TAIL, '')}…`;
}

/** 里程碑回顾一直用的简单裁剪：按长度截断，max=30。 */
export function clipSimpleQuote(raw: string, max = 30): string {
  const t = raw.trim().replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function pickQuote(rows: DigestEntry[], names: ReturnType<typeof getUserBriefMap>, uid: number, clip: (raw: string) => string): DigestQuote | null {
  const memos = rows.filter((r) => r.author_id === uid && r.kind === 'memo' && r.content.trim().length > 0);
  if (!memos.length) return null;
  const pinned = memos.filter((r) => r.pinned === 1).sort((a, b) => b.occurred_at - a.occurred_at)[0];
  const best = pinned ?? memos.reduce((a, b) => (b.content.length > a.content.length ? b : a));
  const brief = names.get(uid);
  return brief ? { uid: brief.uid, name: brief.nickname, text: clip(best.content) } : null;
}

function pickPinnedText(rows: DigestEntry[]): string | null {
  const pinned = rows
    .filter((r) => r.pinned === 1 && r.content.trim().length > 0)
    .sort((a, b) => b.occurred_at - a.occurred_at)[0];
  return pinned ? pinned.content.trim().slice(0, 30) : null;
}

function pickPosterQuote(rows: DigestEntry[], names: ReturnType<typeof getUserBriefMap>): DigestPosterQuote | null {
  // 海报引语只取 memo 正文：问答（kind='question'）带「问：」「我：」前缀，不适合当引语。
  const memos = rows.filter((r) => r.kind === 'memo' && r.content.trim().length > 0);
  if (!memos.length) return null;
  const pinned = memos.filter((r) => r.pinned === 1).sort((a, b) => b.occurred_at - a.occurred_at)[0];
  const best = pinned ?? memos.reduce((a, b) => (b.content.length > a.content.length ? b : a));
  const text = best.content.trim();
  return {
    text: text.length > 30 ? `${text.slice(0, 30)}…` : text,
    name: names.get(best.author_id)?.nickname ?? '',
    pinned: best.pinned === 1,
  };
}

const photoRank = (v: Visibility): number => (v === 'couple' ? 0 : 1);

/** 按可见性（couple 优先）与时间顺序取 9 张，重复 uid 只留一张。 */
export function pickChronologicalPhotos(rows: DigestPhoto[]): string[] {
  const sorted = [...rows].sort((a, b) => photoRank(a.visibility) - photoRank(b.visibility) || a.occurred_at - b.occurred_at);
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

/** 年度回顾：9 张代表照片，每季度至少 1 张（有则取），优先 couple 级，再按时序补足。 */
export function pickQuarterPhotos(rows: DigestPhoto[]): string[] {
  if (!rows.length) return [];
  const byQuarter: DigestPhoto[][] = [[], [], [], []];
  for (const r of rows) {
    const m = Number(dayKey(r.occurred_at).slice(5, 7));
    byQuarter[Math.min(3, Math.max(0, Math.floor((m - 1) / 3)))]!.push(r);
  }
  const picked: string[] = [];
  const used = new Set<string>();
  for (let q = 0; q < 4; q++) {
    const cands = [...byQuarter[q]!].sort((a, b) => photoRank(a.visibility) - photoRank(b.visibility) || a.occurred_at - b.occurred_at);
    if (cands[0]) {
      picked.push(cands[0].photo_uid);
      used.add(cands[0].photo_uid);
    }
  }
  const rest = rows.filter((r) => !used.has(r.photo_uid)).sort((a, b) => photoRank(a.visibility) - photoRank(b.visibility) || a.occurred_at - b.occurred_at);
  for (const r of rest) {
    if (picked.length >= 9) break;
    picked.push(r.photo_uid);
    used.add(r.photo_uid);
  }
  return picked.slice(0, 9);
}

/**
 * 汇总请求者在 [from, to) 时间窗内能看到的一切。
 * 未绑定情侣时只汇总自己的条目（年度回顾支持单人）；月刊/里程碑由调用方先 requireCouple。
 */
export function periodDigest(userId: number, range: { from: number; to: number }, opts: { clip?: (raw: string) => string } = {}): PeriodDigest {
  const conn = getDb();
  const now = nowSec();
  const couple = effectiveActiveCoupleOf(conn, userId);
  let coupleId: number | null = null;
  let userAId = userId;
  let userBId: number | null = null;
  let startDate: string | null = null;
  if (couple) {
    const row = conn
      .prepare('SELECT user_a_id, user_b_id, start_date FROM couples WHERE id = ?')
      .get(couple.id) as { user_a_id: number; user_b_id: number; start_date: string | null };
    coupleId = couple.id;
    userAId = row.user_a_id;
    userBId = row.user_b_id;
    startDate = row.start_date;
  }
  const authorIds = coupleId ? [userAId, userBId!] : [userId];
  const ph = authorIds.map(() => '?').join(',');
  const full = entryScope(conn, userId, now).fullWhere('e');
  const rows = conn
    .prepare(
      `SELECT e.id, e.author_id, e.kind, e.content, e.occurred_at, e.pinned, e.location_name
         FROM entries e
        WHERE e.state = 'normal' AND e.kind <> 'comment'
          AND e.author_id IN (${ph}) AND e.occurred_at >= ? AND e.occurred_at < ?
          AND NOT (e.kind = 'capsule' AND e.locked_until IS NOT NULL AND e.locked_until > ?)
          AND ${full.sql}
        ORDER BY e.occurred_at ASC, e.id ASC`,
    )
    .all(...authorIds, range.from, range.to, now, ...full.params) as DigestEntry[];

  const ids = rows.map((r) => r.id);
  let photoCount = 0;
  let photoCandidates: DigestPhoto[] = [];
  let tags: Array<{ tag: string; count: number }> = [];
  let locations: string[] = [];
  if (ids.length) {
    const eph = ids.map(() => '?').join(',');
    photoCount = (conn.prepare(`SELECT COUNT(*) AS n FROM attachments WHERE entry_uid IN (SELECT uid FROM entries WHERE id IN (${eph}))`).get(...ids) as { n: number }).n;
    tags = (
      conn
        .prepare(`SELECT t.name AS tag, COUNT(*) AS n FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id IN (${eph}) GROUP BY t.name ORDER BY n DESC`)
        .all(...ids) as Array<{ tag: string; n: number }>
    ).map((t) => ({ tag: t.tag, count: t.n }));
    locations = (
      conn
        .prepare(`SELECT DISTINCT location_name FROM entries WHERE id IN (${eph}) AND location_name IS NOT NULL AND location_name <> '' LIMIT 12`)
        .all(...ids) as Array<{ location_name: string }>
    ).map((l) => l.location_name);
    photoCandidates = conn
      .prepare(
        `SELECT a.uid AS photo_uid, e.visibility, e.occurred_at
           FROM attachments a JOIN entries e ON e.uid = a.entry_uid
          WHERE e.id IN (${eph}) AND e.deleted_at IS NULL
          ORDER BY e.occurred_at ASC, a.id ASC`,
      )
      .all(...ids) as DigestPhoto[];
  }

  const counter = new Map<number, number>();
  for (const r of rows) counter.set(r.author_id, (counter.get(r.author_id) ?? 0) + 1);
  const names = getUserBriefMap(conn, authorIds);
  const byAuthor = [...counter.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => ({ uid: names.get(id)?.uid ?? '', name: names.get(id)?.nickname ?? '', count }));

  const wishesDone = coupleId
    ? (conn.prepare('SELECT COUNT(*) AS n FROM wishes WHERE couple_id = ? AND done = 1 AND done_at >= ? AND done_at < ?').get(coupleId, range.from, range.to) as { n: number }).n
    : 0;
  const games = coupleId
    ? (conn.prepare('SELECT COUNT(*) AS n FROM miniapp_scores WHERE scope_id = ? AND created_at >= ? AND created_at < ?').get(coupleId, range.from, range.to) as { n: number }).n
    : 0;
  // 「一起答题天数」= 两人都作答的当天数（day 为 YYYY-MM-DD 文本，按 [from, to) 的日键开闭）
  const questionDays = coupleId
    ? (
        conn
          .prepare(
            `SELECT COUNT(*) AS n FROM (
               SELECT cq.day FROM couple_questions cq
                 JOIN question_answers qa ON qa.couple_id = cq.couple_id AND qa.question_id = cq.question_id
                WHERE cq.couple_id = ? AND cq.day >= ? AND cq.day < ? AND qa.user_id IN (?, ?)
                GROUP BY cq.day HAVING COUNT(DISTINCT qa.user_id) = 2)`,
          )
          .get(coupleId, dayKey(range.from), dayKey(range.to), userAId, userBId!) as { n: number }
      ).n
    : 0;

  const clip = opts.clip ?? ((raw: string) => clipQuote(raw));
  return {
    bound: !!coupleId,
    coupleId,
    userAId,
    userBId,
    startDate,
    rows,
    entryCount: rows.length,
    daysWritten: new Set(rows.map((r) => dayKey(r.occurred_at))).size,
    byAuthor,
    photoCount,
    photoCandidates,
    photos: pickChronologicalPhotos(photoCandidates),
    tags,
    locations,
    wishesDone,
    games,
    questionDays,
    quoteA: pickQuote(rows, names, userAId, clip),
    quoteB: coupleId ? pickQuote(rows, names, userBId!, clip) : null,
    pinnedText: pickPinnedText(rows),
    posterQuote: pickPosterQuote(rows, names),
  };
}
