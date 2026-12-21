/**
 * C. 站务小助手：节日、节气、站点纪念日的前一天，在「公开」区发一条短帖。
 * 只用日历与站点自身的日期，不读任何用户内容。每天至多 1 条，管理员可关闭，模型失败就跳过。
 */
import { Solar } from 'lunar-javascript';
import { randomBytes } from 'node:crypto';
import { getDb } from '../../kernel/db/index.js';
import { helperAccountId } from '../../kernel/users.js';
import { nowSec } from '../../kernel/clock.js';
import { newUid } from '../../kernel/ids.js';
import { config } from '../../config.js';
import { dayKey } from '../rituals/service.js';
import { createEntry } from '../entries/service.js';
import { aiEnabled, chat, getSetting, jobDone, markJob, setSetting, triedToday } from './client.js';
import { pickStoredByTag, storeCopy } from './copy.js';
import { addDays, daysBetween, hourIn } from './util.js';

export const HELPER_NICKNAME = '站里的小助手';
/** 站点时区几点之后才发（避免半夜推送） */
export const POST_FROM_HOUR = 9;

// ── 开关 ──

export function helperPostsEnabled(): boolean {
  return getSetting('helper_posts') !== 'off';
}
export function setHelperPostsEnabled(on: boolean): void {
  setSetting('helper_posts', on ? 'on' : 'off');
}

// ── 账号 ──

/** 小助手账号 id：没有就建一个 role=member 的账号（密码哈希不可登录）。 */
export function ensureHelperUser(): number {
  const conn = getDb();
  // 优先复用站里已有的 bot 管理员账号（用户定的「发帖管理」账号）：不新建，也不改它的角色
  const bot = conn.prepare(`SELECT id FROM users WHERE username = 'bot' AND role = 'admin' AND status = 'active'`).get() as
    | { id: number }
    | undefined;
  if (bot) {
    if (Number(getSetting('helper_user_id')) !== bot.id) setSetting('helper_user_id', String(bot.id));
    return bot.id;
  }
  const saved = Number(getSetting('helper_user_id'));
  if (Number.isInteger(saved) && saved > 0) {
    const ok = conn.prepare('SELECT id FROM users WHERE id = ?').get(saved) as { id: number } | undefined;
    if (ok) return ok.id;
  }
  const now = nowSec();
  let username = 'helper';
  for (let i = 2; conn.prepare('SELECT 1 FROM users WHERE username = ?').get(username); i++) username = `helper${i}`;
  // 不是合法的 bcrypt 哈希，任何密码都校验失败 → 无法登录
  const hash = `!locked!${randomBytes(16).toString('hex')}`;
  const id = Number(
    conn
      .prepare(
        `INSERT INTO users (uid, username, password_hash, nickname, role, status, default_visibility, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'bot', 'active', 'public', ?, ?)`,
      )
      .run(newUid(), username, hash, HELPER_NICKNAME, now, now).lastInsertRowid,
  );
  setSetting('helper_user_id', String(id));
  return id;
}

/** 已存在的小助手 id（不会新建）；统计、审核时用来排除。 */
export function helperUserId(): number | null {
  return helperAccountId(getDb());
}

// ── 日历 ──

const FESTIVAL_KEEP = [
  '元旦', '春节', '除夕', '元宵', '龙抬头', '清明', '端午', '七夕', '中元', '中秋', '重阳', '腊八', '小年', '冬至',
  '情人节', '妇女', '劳动', '青年节', '儿童节', '建军', '教师', '国庆', '平安夜', '圣诞', '万圣', '感恩',
];

interface LunarCal {
  getFestivals(): string[];
  getOtherFestivals(): string[];
  getJieQi(): string;
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): number {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
}

/** 某天是什么特别的日子；没有返回 null。`siteSince` 为站点第一个用户的注册日。 */
export function occasionOn(day: string, siteSince: string | null): string | null {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  // 仓库内的类型声明只覆盖了部分 API，这里按运行时实际方法补全
  const solar = Solar.fromYmd(y, m, d) as unknown as { getFestivals(): string[]; getLunar(): LunarCal };
  const lunar = solar.getLunar();
  const names = [...solar.getFestivals(), ...lunar.getFestivals(), ...lunar.getOtherFestivals()];
  const hit = names.find((n) => FESTIVAL_KEEP.some((k) => n.includes(k)));
  if (hit) return hit;
  const jieqi = lunar.getJieQi();
  if (jieqi) return `${jieqi}（节气）`;
  if (m === 5 && d === 20) return '520';
  if (m === 5 && d === nthWeekdayOfMonth(y, 5, 0, 2)) return '母亲节';
  if (m === 6 && d === nthWeekdayOfMonth(y, 6, 0, 3)) return '父亲节';
  if (siteSince && siteSince < day) {
    if (siteSince.slice(5) === day.slice(5)) return `小站 ${Number(day.slice(0, 4)) - Number(siteSince.slice(0, 4))} 周年`;
    const days = daysBetween(siteSince, day);
    if (days > 0 && days % 100 === 0) return `小站开张第 ${days} 天`;
  }
  return null;
}

function siteSinceDay(): string | null {
  const r = getDb().prepare('SELECT MIN(created_at) AS t FROM users WHERE id <> ?').get(helperUserId() ?? -1) as { t: number | null };
  return r.t ? dayKey(r.t) : null;
}

// ── 文案 ──

const LEAK = /AI|人工智能|模型|机器人|语言模型|ChatGPT|GPT|https?:\/\//i;

/** 清理模型文案：去引号与首尾空白，限长；含不该出现的字样返回 null。 */
export function cleanPost(raw: string): string | null {
  const text = raw.replace(/^["'“”「」\s]+|["'“”「」\s]+$/g, '').replace(/\s*\n+\s*/g, '\n').trim();
  if (text.length < 6 || text.length > 120) return null;
  if (LEAK.test(text)) return null;
  return text;
}

const SYSTEM = `你是情侣小站里的「站里的小助手」，在公开区给大家发一句很短的节日问候。
要求：中文，1 到 2 句，不超过 60 个字；亲切、轻松，像邻居打招呼；可以带一个小建议（比如一起做点什么）；
不要自称机器人或 AI，不要出现链接、话题标签；只输出帖子正文本身。`;

export interface HelperOutcome {
  status: 'skipped' | 'posted' | 'failed';
  occasion?: string;
  entryUid?: string;
}

/** 每天检查一次：明天有特别的日子就发一条。每天至多 1 条。 */
export async function runHelperPost(): Promise<HelperOutcome> {
  if (!aiEnabled() || !helperPostsEnabled()) return { status: 'skipped' };
  const now = nowSec();
  if (hourIn(config().tz || 'Asia/Shanghai', now) < POST_FROM_HOUR) return { status: 'skipped' };
  const today = dayKey(now);
  if (jobDone('helper_post', today) || triedToday('helper_post', today)) return { status: 'skipped' };

  const occasion = occasionOn(addDays(today, 1), siteSinceDay());
  if (!occasion) {
    markJob('helper_post', today, 'done', 'none');
    return { status: 'skipped' };
  }
  // 同一节日已有存稿（含管理员没停用的）直接复用，不再调模型
  let text = pickStoredByTag('helper_post', occasion);
  if (!text) {
    const res = await chat(
      [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `明天是：${occasion}。请写今天发出的提前问候。` },
      ],
      { purpose: 'helper_post', temperature: 0.9, maxTokens: 300, quotaShare: 0.8 },
    );
    text = res ? cleanPost(res.text) : null;
    if (!text) {
      markJob('helper_post', today, 'failed', res ? 'unusable' : 'no_result');
      return { status: 'failed', occasion };
    }
    storeCopy('helper_post', text, occasion);
  }
  const entry = createEntry(ensureHelperUser(), { kind: 'memo', content: text, visibility: 'public', source: 'system' }) as { uid: string };
  markJob('helper_post', today, 'done', occasion);
  return { status: 'posted', occasion, entryUid: entry.uid };
}
