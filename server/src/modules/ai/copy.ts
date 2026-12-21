/**
 * 服务端文案库：给通知、发布器起笔提示、小助手发帖用。
 * 全部由后台定时任务（或管理员点「现在生成」）批量生成并入库，使用时只读库，从不在用户请求里调模型。
 * 模型拿不到任何用户内容；管理员可查看、停用；停用的不再被选中。没有可用文案时调用方回退到固定文案。
 */
import { getDb } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { dayKey } from '../../kernel/calendar.js';
import { aiEnabled, chat, extractJson, markJob, triedToday } from './client.js';

export const COPY_KINDS = ['notify_page', 'notify_plan', 'notify_remind', 'prompt', 'helper_post'] as const;
export type CopyKind = (typeof COPY_KINDS)[number];

/** 需要预生成的类别与库存目标；helper_post 随节日按需生成，不在这里批量。 */
export const COPY_TARGET: Partial<Record<CopyKind, number>> = {
  notify_page: 10,
  notify_plan: 10,
  notify_remind: 10,
  prompt: 60,
};
/** 每类每个自然月最多尝试生成的次数（失败也算），整体仍受每日调用上限约束 */
export const COPY_MONTHLY_RUNS = 3;
export const NOTIFY_MAX_LEN = 20;
export const PROMPT_MAX_LEN = 10;
const COPY_QUOTA_SHARE = 0.8;

const LEAK = /AI|人工智能|模型|机器人|ChatGPT|GPT|https?:\/\/|www\./i;
const SENSITIVE = /身份证|银行卡|密码|工资|前任|出轨|怀孕|抑郁|自杀|死亡|去世|宗教|政治|脏话/;

const normalize = (s: string) => s.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

// ── 校验 ──

/** 通知模板：含 {name}、不超过 20 字（含占位符本身）、单行、无不当字样。 */
export function cleanNotifyTemplate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().replace(/^["'“”「」\d.、)）\s-]+|["'“”「」\s]+$/g, '');
  if (!t || t.length > NOTIFY_MAX_LEN || /[\n\r]/.test(t)) return null;
  if (t.split('{name}').length !== 2) return null; // 恰好出现一次
  if (/[{}]/.test(t.replace('{name}', ''))) return null;
  if (LEAK.test(t) || SENSITIVE.test(t)) return null;
  return t;
}

/** 起笔提示：2–10 字，去掉结尾标点，不当字样丢弃。 */
export function cleanPrompt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().replace(/^["'“”「」\d.、)）\s-]+|["'“”「」\s。！!？?，,；;…]+$/g, '');
  if (t.length < 2 || t.length > PROMPT_MAX_LEN || /[\n\r]/.test(t)) return null;
  if (LEAK.test(t) || SENSITIVE.test(t)) return null;
  return t;
}

function cleanFor(kind: CopyKind, raw: unknown): string | null {
  return kind === 'prompt' ? cleanPrompt(raw) : kind === 'helper_post' ? null : cleanNotifyTemplate(raw);
}

// ── 库 ──

export interface CopyItem {
  id: number;
  kind: CopyKind;
  text: string;
  tag: string;
  disabled: boolean;
  created_at: number;
}

interface CopyRow {
  id: number;
  kind: CopyKind;
  text: string;
  tag: string;
  disabled: number;
  created_at: number;
}

const toItem = (r: CopyRow): CopyItem => ({ id: r.id, kind: r.kind, text: r.text, tag: r.tag, disabled: r.disabled === 1, created_at: r.created_at });

export function enabledCount(kind: CopyKind): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM ai_copy WHERE kind = ? AND disabled = 0').get(kind) as { n: number }).n;
}

export function storeCopy(kind: CopyKind, text: string, tag = ''): void {
  getDb().prepare('INSERT INTO ai_copy (kind, text, tag, disabled, created_at) VALUES (?, ?, ?, 0, ?)').run(kind, text, tag, nowSec());
}

export function listCopy(kind: CopyKind, limit = 200): { items: CopyItem[]; enabled_count: number } {
  const rows = getDb().prepare('SELECT * FROM ai_copy WHERE kind = ? ORDER BY id DESC LIMIT ?').all(kind, limit) as CopyRow[];
  return { items: rows.map(toItem), enabled_count: enabledCount(kind) };
}

export function setCopyDisabled(id: number, disabled: boolean): CopyItem | null {
  const info = getDb().prepare('UPDATE ai_copy SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, id);
  if (!info.changes) return null;
  return toItem(getDb().prepare('SELECT * FROM ai_copy WHERE id = ?').get(id) as CopyRow);
}

// ── 读取（用户请求链路里只做这几个同步读库操作） ──

/** 通知用：随机取一条未停用的模板并代入 {name}；模块关闭或没有库存返回 null（调用方用固定文案）。永不抛错。 */
export function pickCopy(kind: CopyKind, vars: { name: string }, rand: () => number = Math.random): string | null {
  try {
    if (!aiEnabled()) return null;
    const rows = getDb().prepare('SELECT text FROM ai_copy WHERE kind = ? AND disabled = 0 ORDER BY id').all(kind) as Array<{ text: string }>;
    if (!rows.length) return null;
    const tpl = rows[Math.min(rows.length - 1, Math.floor(rand() * rows.length))]!.text;
    return tpl.split('{name}').join(vars.name);
  } catch {
    return null;
  }
}

/** 小助手用：同一节日/节气已有未停用的存稿就直接复用。 */
export function pickStoredByTag(kind: CopyKind, tag: string): string | null {
  const r = getDb().prepare('SELECT text FROM ai_copy WHERE kind = ? AND tag = ? AND disabled = 0 ORDER BY id DESC LIMIT 1').get(kind, tag) as
    | { text: string }
    | undefined;
  return r?.text ?? null;
}

/** 今日起笔提示：按日期稳定选 3 条（同一天所有人、所有端看到的一样）；没有库存返回空数组。 */
export function todayPrompts(day: string = dayKey(), count = 3): string[] {
  try {
    if (!aiEnabled()) return [];
    const rows = getDb().prepare(`SELECT text FROM ai_copy WHERE kind = 'prompt' AND disabled = 0 ORDER BY id`).all() as Array<{ text: string }>;
    if (rows.length <= count) return rows.map((r) => r.text);
    const dayIndex = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400_000);
    const start = (((dayIndex * count) % rows.length) + rows.length) % rows.length;
    return Array.from({ length: count }, (_, i) => rows[(start + i) % rows.length]!.text);
  } catch {
    return [];
  }
}

// ── 生成 ──

const SYSTEMS: Record<Exclude<CopyKind, 'helper_post'>, string> = {
  notify_page: `你在给一款情侣日记小站写手机推送的标题模板。场景：对方刚写了一页新的记录。
要求：每条不超过 20 个字（含占位符），必须恰好包含一次 {name}（代表对方的昵称），口吻温和、轻松，不夸张，不催促，
不出现具体内容、链接、表情符号。只输出一个 JSON 字符串数组。`,
  notify_plan: `你在给一款情侣日记小站写手机推送的标题模板。场景：对方新加了一个共同安排，或改了安排的时间。
要求：每条不超过 20 个字（含占位符），必须恰好包含一次 {name}（代表对方的昵称），中性温和，不暗示好坏，
不出现具体内容、链接、表情符号。只输出一个 JSON 字符串数组。`,
  notify_remind: `你在给一款情侣日记小站写手机推送的标题模板。场景：纪念日当天，或一个时空胶囊到了开启时间。
要求：每条不超过 20 个字（含占位符），必须恰好包含一次 {name}（代表纪念日的名字或「时空胶囊」，两种都要读得通顺），
温暖、简短，不出现链接、表情符号。只输出一个 JSON 字符串数组。`,
  prompt: `你在给一款情侣日记小站的发布器写「起笔提示」：点一下就把它当作写作的开头，帮不知道写什么的人开个头。
要求：每条 4 到 10 个字，名词短语或半句话，日常、具体、温和，如「今天最想留住的瞬间」「最近让我笑的小事」；
不要问句、不要标点结尾，不涉及隐私、金钱、前任、政治宗教。只输出一个 JSON 字符串数组。`,
};

export interface CopyOutcome {
  status: 'disabled' | 'enough' | 'generated' | 'failed';
  added: number;
}

/** 补到目标库存。模型失败或没有可用内容返回 failed，不抛错。 */
export async function generateCopy(kind: CopyKind, opts: { force?: boolean } = {}): Promise<CopyOutcome> {
  if (!aiEnabled()) return { status: 'disabled', added: 0 };
  if (kind === 'helper_post') return { status: 'failed', added: 0 };
  const target = COPY_TARGET[kind] ?? 0;
  const need = opts.force ? target : Math.max(0, target - enabledCount(kind));
  if (need === 0) return { status: 'enough', added: 0 };

  const existing = (getDb().prepare('SELECT text FROM ai_copy WHERE kind = ?').all(kind) as Array<{ text: string }>).map((r) => normalize(r.text));
  const ask = Math.min(40, need + Math.ceil(need * 0.3));
  const res = await chat(
    [
      { role: 'system', content: SYSTEMS[kind] },
      { role: 'user', content: `请写 ${ask} 条，互相不要重复。${existing.length ? '已有的不要重复写。' : ''}` },
    ],
    { purpose: `copy_${kind}`, temperature: 0.9, maxTokens: 1500, quotaShare: COPY_QUOTA_SHARE },
  );
  const list = res ? extractJson<unknown[]>(res.text) : null;
  if (!Array.isArray(list)) return { status: 'failed', added: 0 };
  const seen = new Set(existing);
  const fresh: string[] = [];
  for (const c of list) {
    const t = cleanFor(kind, c);
    if (!t || seen.has(normalize(t))) continue;
    seen.add(normalize(t));
    fresh.push(t);
    if (fresh.length >= need) break;
  }
  if (!fresh.length) return { status: 'failed', added: 0 };
  for (const t of fresh) storeCopy(kind, t);
  return { status: 'generated', added: fresh.length };
}

/** 本月已尝试次数（含失败）。 */
function monthAttempts(kind: CopyKind, month: string): number {
  const r = getDb().prepare('SELECT attempts FROM ai_jobs WHERE job = ? AND period = ?').get(`copy:${kind}`, month) as { attempts: number } | undefined;
  return r?.attempts ?? 0;
}

/** 定时入口：库存低于目标就补；每类每月最多 3 次尝试，同一天至多一次。 */
export async function runCopyTick(): Promise<void> {
  if (!aiEnabled()) return;
  const month = dayKey().slice(0, 7);
  for (const kind of Object.keys(COPY_TARGET) as CopyKind[]) {
    if (enabledCount(kind) >= (COPY_TARGET[kind] ?? 0)) continue;
    const job = `copy:${kind}`;
    if (monthAttempts(kind, month) >= COPY_MONTHLY_RUNS || triedToday(job, month)) continue;
    const r = await generateCopy(kind);
    markJob(job, month, r.status === 'failed' ? 'failed' : 'done', r.status === 'generated' ? `added ${r.added}` : r.status);
  }
}
