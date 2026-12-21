/**
 * 小助手回帖：广场里别人刚发的公开帖，挑一条值得接话的，温和回一句。
 *
 * 边界（和站务发帖一致）：
 * - 只读那条公开帖的标题与正文；不读附件，不读 couple / private 条目，不读评论。
 * - 每条帖最多回一次，每天至多 DAILY_CAP 条；开关与「小助手发帖」分开，管理员可单独关。
 * - 开关关闭、模型未配置、额度用尽、模型失败都直接跳过，不重试、不补发。
 * - 回帖的 source = 'system'，所以不会进「一问一答」、不算活跃、也不再被审核扫。
 */
import { getDb } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { createEntry } from '../entries/service.js';
import { aiEnabled, chat, getSetting, jobDone, markJob, setSetting, triedToday } from './client.js';
import { ensureHelperUser } from './helper.js';
import { dayKey } from '../rituals/service.js';
import { dayStartSec, hourIn } from './util.js';
import { config } from '../../config.js';

/** 每天最多回几条 */
export const DAILY_CAP = 3;
/** 只看最近这些小时内的帖（再旧的接话就晚了） */
export const FRESH_HOURS = 72;
/** 发出去至少这么久、还没人评论的帖，小助手才接话（留给朋友先回） */
export const QUIET_MINUTES = 45;
/** 站点时区几点之后才回，避免半夜推醒人 */
export const REPLY_FROM_HOUR = 9;
export const COMMENT_MAX = 60;

/** 明显在等回复的写法；有这些词的帖优先接话。 */
const QUESTION = /[？?]|求助|怎么办|求推荐|有没有|大家|你们会|推荐|建议|帮忙|求教|想问/;
/** 不接话：涉及钱、联系方式、医疗、投诉举报的帖，交给人处理 */
const SKIP = /转账|红包|借款|贷款|微信|加群|私信|地址|投诉|举报|律师|医院|药|直播|推广|代购|刷单/;

const SYSTEM = `你是「站里的小助手」，一个温和、克制的社区账号。给下面这条公开帖子写一条评论：
- 40 字以内，一句就够，像熟人随口接话
- 可以共情、鼓励、回应问题；不要说教、不要下结论、不要推销
- 不要反问对方，不要 @ 人，不要写链接，不要提 AI、模型、机器人
- 用「你」称呼对方，不要用「您」，不要用「作为一个…」
- 拿不准就写一句祝福或加油，别编经历
只输出评论正文：不要引号、不要署名、不要解释。`;

export function helperCommentsEnabled(): boolean {
  return getSetting('helper_comments') !== 'off';
}
export function setHelperCommentsEnabled(on: boolean): void {
  setSetting('helper_comments', on ? 'on' : 'off');
}

export interface CommentCandidate {
  uid: string;
  text: string;
  score: number;
}

/**
 * 挑一条待回帖：公开、72 小时内、不是小助手自己的、还没被小助手回过，
 * 且满足「在等回复」或「发了 45 分钟还没人评论」。按分数取第一条。
 */
export function pickCommentCandidate(helperId: number, now = nowSec()): CommentCandidate | null {
  const conn = getDb();
  const rows = conn
    .prepare(
      `SELECT e.uid, e.title, e.content, e.created_at,
              (SELECT COUNT(*) FROM entries c WHERE c.parent_uid = e.uid AND c.kind = 'comment' AND c.deleted_at IS NULL) AS comments
         FROM entries e
        WHERE e.visibility = 'public' AND e.deleted_at IS NULL AND e.kind = 'memo' AND e.source <> 'system'
          AND e.author_id <> ?
          AND e.created_at > ? AND e.created_at <= ?
          AND TRIM(e.title || e.content) <> ''
          AND NOT EXISTS (SELECT 1 FROM entries h WHERE h.parent_uid = e.uid AND h.kind = 'comment' AND h.author_id = ?)`,
    )
    .all(helperId, now - FRESH_HOURS * 3600, now - 5 * 60, helperId) as Array<{
    uid: string;
    title: string;
    content: string;
    created_at: number;
    comments: number;
  }>;

  let best: CommentCandidate | null = null;
  for (const r of rows) {
    const text = `${r.title ? `${r.title}\n` : ''}${r.content}`.trim().slice(0, 300);
    if (SKIP.test(text)) continue;
    const asking = QUESTION.test(text);
    const quiet = r.comments === 0 && now - r.created_at >= QUIET_MINUTES * 60;
    if (!asking && !quiet) continue;
    // 问句优先；其次无人问津的新帖；太旧的降权
    const score = (asking ? 100 : 0) + (r.comments === 0 ? 40 : 0) + Math.max(0, 30 - Math.floor((now - r.created_at) / 3600));
    if (!best || score > best.score) best = { uid: r.uid, text, score };
  }
  return best;
}

/** 清掉模型回复里不该进评论的东西；不合格返回 null。 */
export function cleanComment(raw: string): string | null {
  let s = String(raw).replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^["'“”「『]+/, '').replace(/["'”』」]+$/, '').trim();
  if (!s) return null;
  if (/https?:\/\/|www\.|@|AI|人工智能|模型|机器人/i.test(s)) return null;
  // 评论里不称呼自己，也不反问
  if (/^小助手|作为一个/.test(s)) return null;
  if (s.length > COMMENT_MAX) {
    const cut = s.slice(0, COMMENT_MAX);
    const last = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('～'));
    s = last > 12 ? cut.slice(0, last + 1) : cut.trim();
  }
  return s.trim() || null;
}

export interface HelperCommentOutcome {
  status: 'skipped' | 'posted' | 'failed';
  reason?: string;
  entryUid?: string;
}

/** 定时入口调用：一天最多 DAILY_CAP 条。失败只记日志，不抛。 */
export async function runHelperComment(): Promise<HelperCommentOutcome> {
  if (!aiEnabled() || !helperCommentsEnabled()) return { status: 'skipped', reason: 'off' };
  const now = nowSec();
  if (hourIn(config().tz || 'Asia/Shanghai', now) < REPLY_FROM_HOUR) return { status: 'skipped', reason: 'early' };
  const today = dayKey(now);
  if (jobDone('helper_comment', today) || triedToday('helper_comment', today)) return { status: 'skipped', reason: 'done_today' };

  const helperId = ensureHelperUser();
  const posted = (
    getDb()
      .prepare(
        `SELECT COUNT(*) AS n FROM entries WHERE author_id = ? AND kind = 'comment' AND source = 'system' AND created_at >= ?`,
      )
      .get(helperId, dayStartSec(today, config().tz || 'Asia/Shanghai')) as { n: number }
  ).n;
  if (posted >= DAILY_CAP) {
    markJob('helper_comment', today, 'done', 'cap');
    return { status: 'skipped', reason: 'cap' };
  }

  const cand = pickCommentCandidate(helperId, now);
  // 没有合适的帖就什么都不记：一天里还会有新帖，下一轮再看（这一步不调模型，不占额度）
  if (!cand) return { status: 'skipped', reason: 'none' };

  const res = await chat(
    [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `<post>\n${cand.text}\n</post>` },
    ],
    { purpose: 'helper_comment', temperature: 0.8, maxTokens: 200, quotaShare: 0.8 },
  );
  const text = res ? cleanComment(res.text) : null;
  if (!text) {
    markJob('helper_comment', today, 'failed', res ? 'unusable' : 'no_result');
    return { status: 'failed', reason: res ? 'unusable' : 'no_result' };
  }

  const entry = createEntry(helperId, {
    kind: 'comment',
    content: text,
    parent_uid: cand.uid,
    visibility: 'public',
    source: 'system',
  }) as { uid: string };
  // 满额度就记 done，否则留给下一轮（下一轮会重新数当天条数）
  const after = posted + 1;
  if (after >= DAILY_CAP) markJob('helper_comment', today, 'done', `${after}/${DAILY_CAP}`);
  else markJob('helper_comment', `${today}#${after}`, 'done', 'posted');
  return { status: 'posted', entryUid: entry.uid };
}
