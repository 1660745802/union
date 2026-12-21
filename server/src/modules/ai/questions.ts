/**
 * B. 每日一问题库扩充：每周一次，未用过的题少于 60 道时补 20 道。
 * 模型只拿到「要求」和已有题目的短摘录（用于避免重复），不接触任何用户内容。
 */
import { getDb, tx } from '../../kernel/db/index.js';
import { nowSec } from '../../kernel/clock.js';
import { newUid } from '../../kernel/ids.js';
import { AppError } from '../../kernel/errors.js';
import { dayKey } from '../rituals/service.js';
import { aiEnabled, chat, extractJson, jobDone, markJob, triedToday } from './client.js';
import { weekStartOf } from './util.js';

export const LOW_STOCK = 60;
export const BATCH_SIZE = 20;

/** 还没分配给任何情侣、且未停用的题数。 */
export function unusedQuestionCount(): number {
  const r = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM questions
        WHERE disabled = 0 AND id NOT IN (SELECT DISTINCT question_id FROM couple_questions)`,
    )
    .get() as { n: number };
  return r.n;
}

/** 不适合当「每日一问」的词：隐私、金钱、身体、旧情与冒犯。命中即丢弃。 */
const BANNED = /身份证|银行卡|密码|手机号|住址|家庭住址|工资|收入|存款|负债|裸|性生活|床上|前任|前男友|前女友|出轨|劈腿|堕胎|怀孕|病史|抑郁|自杀|死亡|去世|宗教|政治|党派|种族|歧视|脏话|傻[逼B]|AI|人工智能|模型/i;

function normalize(s: string): string {
  return s.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

function bigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

/** 两道题的二字组 Jaccard 相似度。 */
export function similarity(a: string, b: string): number {
  const A = bigrams(normalize(a));
  const B = bigrams(normalize(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

/** 过滤 + 去重：长度合理、无敏感词、不与已有题或本批内其他题近似。 */
export function filterNewQuestions(candidates: unknown[], existing: string[]): string[] {
  const kept: string[] = [];
  const pool = [...existing];
  for (const c of candidates) {
    if (typeof c !== 'string') continue;
    const text = c.trim().replace(/^\d+[.、)）]\s*/, '');
    if (text.length < 8 || text.length > 60) continue;
    if (!/[?？]$/.test(text)) continue;
    if (BANNED.test(text)) continue;
    if (pool.some((p) => normalize(p) === normalize(text) || similarity(p, text) >= 0.6)) continue;
    kept.push(text);
    pool.push(text);
  }
  return kept;
}

const SYSTEM = `你是情侣小站「每日一问」的题库编辑。每天两个人会各自回答同一道题，答完才互相看到。
请写出新的题目，要求：
- 中文，一句话，8 到 40 个字，以问号结尾，口吻像朋友聊天，温和、具体、容易开口；
- 围绕日常小事、偏好、回忆、小愿望、相处习惯；
- 不涉及隐私（证件、账户、住址、收入、健康）、前任、性、政治宗教、攻击和冒犯；
- 不要和给出的已有题重复或意思相近；
- 只输出一个 JSON 字符串数组，不要任何解释。`;

export interface GenerateOutcome {
  status: 'skipped' | 'enough' | 'generated' | 'failed';
  added: number;
}

/**
 * 调一次模型、过滤去重后最多写入 BATCH_SIZE 道。不抛错。
 */
async function generateBatch(): Promise<{ added: number; error: string }> {
  const existing = (getDb().prepare('SELECT text FROM questions ORDER BY id DESC').all() as Array<{ text: string }>).map((r) => r.text);
  // 只给最近 60 道的摘录做「避免重复」提示；完整去重在本地做
  const sample = existing.slice(0, 60).map((t) => `- ${t}`).join('\n');
  const res = await chat(
    [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `已有题目（节选）：\n${sample}\n\n请再写 ${BATCH_SIZE + 6} 道新题，输出 JSON 数组。` },
    ],
    { purpose: 'questions', temperature: 0.9, maxTokens: 1500, quotaShare: 0.8 },
  );
  const list = res ? extractJson<unknown[]>(res.text) : null;
  if (!Array.isArray(list)) return { added: 0, error: res ? 'parse' : 'no_result' };
  const fresh = filterNewQuestions(list, existing).slice(0, BATCH_SIZE);
  if (!fresh.length) return { added: 0, error: 'none_usable' };
  tx(() => {
    const ins = getDb().prepare(
      `INSERT INTO questions (uid, text, builtin, source, created_by, created_at) VALUES (?, ?, 1, 'ai', NULL, ?)`,
    );
    for (const text of fresh) ins.run(`q_ai_${newUid(8)}`, text, nowSec());
  });
  return { added: fresh.length, error: '' };
}

/**
 * 每周至多成功一次。库存充足也算本周完成；模型失败则今天不再重试，明天再试。
 */
export async function generateQuestionsIfNeeded(): Promise<GenerateOutcome> {
  if (!aiEnabled()) return { status: 'skipped', added: 0 };
  const period = weekStartOf(dayKey());
  if (jobDone('questions', period) || triedToday('questions', period)) return { status: 'skipped', added: 0 };

  if (unusedQuestionCount() >= LOW_STOCK) {
    markJob('questions', period, 'done', 'enough');
    return { status: 'enough', added: 0 };
  }
  const r = await generateBatch();
  if (!r.added) {
    markJob('questions', period, 'failed', r.error);
    return { status: 'failed', added: 0 };
  }
  markJob('questions', period, 'done', `added ${r.added}`);
  return { status: 'generated', added: r.added };
}

/** 管理员「现在生成 20 道」：不看库存与周周期，直接生成一批；也把本周记为已完成。 */
export async function generateQuestionsNow(): Promise<{ status: 'disabled' | 'generated' | 'failed'; added: number; unused: number }> {
  if (!aiEnabled()) return { status: 'disabled', added: 0, unused: unusedQuestionCount() };
  const r = await generateBatch();
  if (!r.added) return { status: 'failed', added: 0, unused: unusedQuestionCount() };
  markJob('questions', weekStartOf(dayKey()), 'done', `manual +${r.added}`);
  return { status: 'generated', added: r.added, unused: unusedQuestionCount() };
}

// ── 管理端 ──

export interface AdminQuestion {
  uid: string;
  text: string;
  disabled: boolean;
  used_days: number;
  created_at: number;
}

export function listAiQuestions(): { items: AdminQuestion[]; unused: number } {
  const rows = getDb()
    .prepare(
      `SELECT q.uid, q.text, q.disabled, q.created_at,
              (SELECT COUNT(*) FROM couple_questions cq WHERE cq.question_id = q.id) AS used_days
         FROM questions q WHERE q.source = 'ai' ORDER BY q.id DESC LIMIT 500`,
    )
    .all() as Array<{ uid: string; text: string; disabled: number; created_at: number; used_days: number }>;
  return {
    items: rows.map((r) => ({ uid: r.uid, text: r.text, disabled: r.disabled === 1, used_days: r.used_days, created_at: r.created_at })),
    unused: unusedQuestionCount(),
  };
}

export function setQuestionDisabled(uid: string, disabled: boolean): AdminQuestion {
  const conn = getDb();
  const r = conn.prepare(`SELECT id FROM questions WHERE uid = ? AND source = 'ai'`).get(uid) as { id: number } | undefined;
  if (!r) throw new AppError('NOT_FOUND', '题目不存在');
  conn.prepare('UPDATE questions SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, r.id);
  return listAiQuestions().items.find((q) => q.uid === uid)!;
}
