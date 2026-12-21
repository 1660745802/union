/**
 * D. 管理员运营周报：每周一（或之后第一次检查）为上一整周生成一份，只喂聚合数字，给 3 条运营建议。
 * 不接触任何条目、回答或评论的正文；结果落库，只通过管理员接口读取。
 */
import { getDb } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { config } from '../../config.js';
import { dayKey } from '../rituals/service.js';
import { aiEnabled, chat, extractJson, jobDone, markJob, triedToday } from './client.js';
import { helperUserId } from './helper.js';
import { addDays, dayStartSec, weekStartOf } from './util.js';

export interface WeekStats {
  week_start: string;
  week_end: string;
  active_couples: number;
  total_couples: number;
  new_posts: number;
  new_public_posts: number;
  qa_assigned: number;
  qa_completed: number;
  /** 一问一答双方都答完的比例，当周没有题目时为 null */
  qa_completion_rate: number | null;
  new_users: number;
  errors_5xx: number;
}

function tz(): string {
  return config().tz || 'Asia/Shanghai';
}

/** 汇总 [weekStart, weekStart+7) 的数字。全部是 COUNT，不读正文。 */
export function weekStats(weekStart: string): WeekStats {
  const conn = getDb();
  const weekEnd = addDays(weekStart, 6);
  const from = dayStartSec(weekStart, tz());
  const to = dayStartSec(addDays(weekStart, 7), tz());
  const helper = helperUserId() ?? -1;
  const one = <T>(sql: string, ...args: unknown[]) => conn.prepare(sql).get(...args) as T;

  const totalCouples = one<{ n: number }>(`SELECT COUNT(*) AS n FROM couples WHERE status = 'active'`).n;
  // 活跃 = 当周至少发过一条帖、答过一次题或打过一次早晚安的情侣
  const active = one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM couples c WHERE c.status = 'active' AND (
       EXISTS (SELECT 1 FROM entries e WHERE e.author_id IN (c.user_a_id, c.user_b_id) AND e.parent_uid IS NULL
                 AND e.deleted_at IS NULL AND e.created_at >= ? AND e.created_at < ?)
       OR EXISTS (SELECT 1 FROM question_answers a WHERE a.couple_id = c.id AND a.created_at >= ? AND a.created_at < ?)
       OR EXISTS (SELECT 1 FROM greetings g WHERE g.user_id IN (c.user_a_id, c.user_b_id) AND g.day >= ? AND g.day <= ?)
     )`,
    from, to, from, to, weekStart, weekEnd,
  ).n;
  const posts = one<{ n: number; pub: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(visibility = 'public'), 0) AS pub FROM entries
      WHERE parent_uid IS NULL AND deleted_at IS NULL AND kind IN ('memo','capsule') AND author_id <> ? AND created_at >= ? AND created_at < ?`,
    helper, from, to,
  );
  const qa = one<{ assigned: number; done: number }>(
    `SELECT COUNT(*) AS assigned,
            COALESCE(SUM((SELECT COUNT(DISTINCT user_id) FROM question_answers a
                           WHERE a.couple_id = cq.couple_id AND a.question_id = cq.question_id) >= 2), 0) AS done
       FROM couple_questions cq WHERE cq.day >= ? AND cq.day <= ?`,
    weekStart, weekEnd,
  );
  const newUsers = one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM users WHERE id <> ? AND created_at >= ? AND created_at < ?',
    helper, from, to,
  ).n;
  const errors = one<{ n: number | null }>(
    `SELECT SUM(n) AS n FROM ops_counters WHERE key = 'http_5xx' AND day >= ? AND day <= ?`,
    weekStart, weekEnd,
  ).n;
  return {
    week_start: weekStart,
    week_end: weekEnd,
    active_couples: active,
    total_couples: totalCouples,
    new_posts: posts.n,
    new_public_posts: posts.pub,
    qa_assigned: qa.assigned,
    qa_completed: qa.done,
    qa_completion_rate: qa.assigned > 0 ? Math.round((qa.done / qa.assigned) * 100) / 100 : null,
    new_users: newUsers,
    errors_5xx: errors ?? 0,
  };
}

const SYSTEM = `你是一个情侣小站的运营顾问。管理员会给你上周和前一周的汇总数字（都是统计值，没有任何用户内容）。
请据此给出恰好 3 条下周可以做的运营建议：
- 每条一句话，不超过 50 个字，具体、可执行（例如做什么、怎么衡量）；
- 数字异常或偏低的地方优先；数据太少时不要硬下结论，建议先观察或补充入口；
- 只输出 JSON 字符串数组，不要解释。`;

export interface WeeklyReport {
  week_start: string;
  stats: WeekStats;
  suggestions: string[];
  created_at: number;
}

export interface WeeklyOutcome {
  status: 'skipped' | 'generated' | 'failed';
  week_start?: string;
}

/** 上一个完整周还没有周报就生成；失败今天不再重试。 */
export async function runWeeklyReport(): Promise<WeeklyOutcome> {
  if (!aiEnabled()) return { status: 'skipped' };
  const weekStart = addDays(weekStartOf(dayKey()), -7);
  if (jobDone('weekly', weekStart) || triedToday('weekly', weekStart)) return { status: 'skipped' };

  const stats = weekStats(weekStart);
  const prev = weekStats(addDays(weekStart, -7));
  const res = await chat(
    [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: JSON.stringify({ last_week: stats, week_before: prev }) },
    ],
    { purpose: 'weekly', temperature: 0.5, maxTokens: 600, quotaShare: 0.8 },
  );
  const list = res ? extractJson<unknown[]>(res.text) : null;
  const suggestions = Array.isArray(list)
    ? list.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim().slice(0, 120)).slice(0, 3)
    : [];
  if (suggestions.length < 3) {
    markJob('weekly', weekStart, 'failed', res ? 'parse' : 'no_result');
    return { status: 'failed', week_start: weekStart };
  }
  getDb()
    .prepare(
      `INSERT INTO ai_weekly (week_start, stats, suggestions, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(week_start) DO UPDATE SET stats = excluded.stats, suggestions = excluded.suggestions, created_at = excluded.created_at`,
    )
    .run(weekStart, JSON.stringify(stats), JSON.stringify(suggestions), nowSec());
  markJob('weekly', weekStart, 'done');
  return { status: 'generated', week_start: weekStart };
}

export function listWeekly(limit = 8): WeeklyReport[] {
  const rows = getDb()
    .prepare('SELECT week_start, stats, suggestions, created_at FROM ai_weekly ORDER BY week_start DESC LIMIT ?')
    .all(limit) as Array<{ week_start: string; stats: string; suggestions: string; created_at: number }>;
  return rows.map((r) => ({
    week_start: r.week_start,
    stats: JSON.parse(r.stats) as WeekStats,
    suggestions: JSON.parse(r.suggestions) as string[],
    created_at: r.created_at,
  }));
}
