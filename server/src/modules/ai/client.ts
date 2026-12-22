/**
 * 服务端模型客户端（OpenAI 兼容 /chat/completions）。
 *
 * - 配置由管理员在后台填写并入库（API Key 用 JWT_SECRET 派生密钥 AES-256-GCM 加密）；
 *   环境变量 AI_BASE_URL / AI_API_KEY / AI_MODEL / AI_DAILY_LIMIT 只是首次默认值，库里保存过的优先。
 *   地址或模型为空、或总开关关闭 = 模块关闭，所有入口静默返回 null。
 * - 永不抛错：超时（15 秒）、网络错误、非 2xx、超额、返回格式不对，一律返回 null。
 * - 每次调用在 ai_runs 记一行（用途、成败、token 数、耗时），不存提示词和返回正文。
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { getDb } from '../../kernel/db/index.js';
import { config } from '../../config.js';
import { nowMs, nowSec } from '../../kernel/clock.js';
import { dayKey } from '../../kernel/calendar.js';

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  dailyLimit: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  /** 用途标签，记入 ai_runs（如 questions / weekly / helper_post / moderation） */
  purpose: string;
  temperature?: number;
  maxTokens?: number;
  /** 当日已用次数达到 limit 的该比例后不再调用（给后台批处理让出额度），默认 1 */
  quotaShare?: number;
  /** 忽略总开关（管理员「测试连接」用，开关关着也能测） */
  ignoreSwitch?: boolean;
  /** 忽略每日上限（只用于测试连接） */
  ignoreLimit?: boolean;
}

export interface ChatResult {
  text: string;
  tokens: number;
}

export type CallResult = ({ ok: true; latencyMs: number } & ChatResult) | { ok: false; error: string; latencyMs: number };

export const AI_TIMEOUT_MS = 90_000;
export const DEFAULT_DAILY_LIMIT = 50;

// ── 配置：管理员在后台保存的值（入库，API Key 加密）优先，环境变量只是首次默认值 ──

export const CFG_KEYS = {
  baseUrl: 'cfg_base_url',
  model: 'cfg_model',
  dailyLimit: 'cfg_daily_limit',
  enabled: 'cfg_enabled',
  apiKeyEnc: 'cfg_api_key_enc',
} as const;

let override: AiConfig | null | undefined;

/** 测试用：传入配置覆盖一切；传 undefined 恢复正常解析；传 null 强制关闭。 */
export function setAiConfig(cfg: AiConfig | null | undefined): void {
  override = cfg;
}

/** 只看环境变量的配置（首次默认值）。 */
export function envConfig(env: NodeJS.ProcessEnv = process.env): AiConfig | null {
  const baseUrl = (env.AI_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const model = (env.AI_MODEL ?? '').trim();
  if (!baseUrl || !model) return null;
  return { baseUrl, apiKey: (env.AI_API_KEY ?? '').trim(), model, dailyLimit: envLimit(env) };
}

function envLimit(env: NodeJS.ProcessEnv): number {
  const n = Number.parseInt((env.AI_DAILY_LIMIT ?? '').trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_LIMIT;
}

let cachedDerivedKey: { secret: string; key: Buffer } | null = null;

/** 用 JWT_SECRET 派生的 32 字节密钥（HKDF-SHA256），换了 JWT_SECRET 旧密文就解不开。 */
function secretKey(): Buffer {
  const s = config().jwtSecret;
  if (cachedDerivedKey && cachedDerivedKey.secret === s) return cachedDerivedKey.key;
  const key = Buffer.from(hkdfSync('sha256', s, 'union-ai-settings', 'api-key-v1', 32));
  cachedDerivedKey = { secret: s, key };
  return key;
}

/** AES-256-GCM：base64(iv12 | tag16 | 密文)。空串不加密，返回空串。 */
export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', secretKey(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

/** 解不开（密文损坏或 JWT_SECRET 变了）返回 null。 */
export function decryptSecret(enc: string): string | null {
  if (!enc) return '';
  try {
    const buf = Buffer.from(enc, 'base64');
    const d = createDecipheriv('aes-256-gcm', secretKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export interface ResolvedSettings {
  baseUrl: string;
  model: string;
  dailyLimit: number;
  apiKey: string;
  /** 总开关（默认开；开了也要地址和模型齐全才算启用） */
  switchOn: boolean;
  /** 数据库里有密文但解不开 */
  keyUnreadable: boolean;
  source: { base_url: 'db' | 'env' | 'none'; model: 'db' | 'env' | 'none'; api_key: 'db' | 'env' | 'none'; daily_limit: 'db' | 'env' | 'default' };
}

let decryptedKeyCache: { enc: string; secret: string; plain: string | null } | null = null;

export function invalidateAiSettingsCache(): void {
  decryptedKeyCache = null;
}

export function resolveSettings(env: NodeJS.ProcessEnv = process.env): ResolvedSettings {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT key, value FROM ai_settings WHERE key IN (?, ?, ?, ?, ?)`,
    )
    .all(CFG_KEYS.baseUrl, CFG_KEYS.model, CFG_KEYS.dailyLimit, CFG_KEYS.enabled, CFG_KEYS.apiKeyEnc) as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const dbBase = map.get(CFG_KEYS.baseUrl) ?? null;
  const dbModel = map.get(CFG_KEYS.model) ?? null;
  const dbLimit = map.get(CFG_KEYS.dailyLimit) ?? null;
  const dbKey = map.get(CFG_KEYS.apiKeyEnc) ?? null;
  const dbEnabled = map.get(CFG_KEYS.enabled) ?? null;
  const envBase = (env.AI_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const envModel = (env.AI_MODEL ?? '').trim();
  const envKey = (env.AI_API_KEY ?? '').trim();
  let apiKey = envKey;
  let keyUnreadable = false;
  if (dbKey !== null) {
    const secret = config().jwtSecret;
    let plain: string | null;
    if (decryptedKeyCache && decryptedKeyCache.enc === dbKey && decryptedKeyCache.secret === secret) {
      plain = decryptedKeyCache.plain;
    } else {
      plain = decryptSecret(dbKey);
      decryptedKeyCache = { enc: dbKey, secret, plain };
    }
    apiKey = plain ?? '';
    keyUnreadable = plain === null;
  }
  const hasEnvLimit = (env.AI_DAILY_LIMIT ?? '').trim() !== '';
  return {
    baseUrl: dbBase ?? envBase,
    model: dbModel ?? envModel,
    dailyLimit: dbLimit !== null ? Math.max(0, Number.parseInt(dbLimit, 10) || 0) : envLimit(env),
    apiKey,
    switchOn: dbEnabled !== 'off',
    keyUnreadable,
    source: {
      base_url: dbBase !== null ? 'db' : envBase ? 'env' : 'none',
      model: dbModel !== null ? 'db' : envModel ? 'env' : 'none',
      api_key: dbKey !== null ? 'db' : envKey ? 'env' : 'none',
      daily_limit: dbLimit !== null ? 'db' : hasEnvLimit ? 'env' : 'default',
    },
  };
}

/** 当前生效的配置；总开关关闭或地址/模型不全返回 null。永不抛错。 */
export function aiConfig(opts: { ignoreSwitch?: boolean } = {}): AiConfig | null {
  if (override !== undefined) return override;
  try {
    const r = resolveSettings();
    if (!r.baseUrl || !r.model) return null;
    if (!r.switchOn && !opts.ignoreSwitch) return null;
    return { baseUrl: r.baseUrl, apiKey: r.apiKey, model: r.model, dailyLimit: r.dailyLimit };
  } catch {
    return null;
  }
}

export function aiEnabled(): boolean {
  return aiConfig() !== null;
}

/** 今天已发起的调用次数（含进行中与失败；失败也占额度，避免故障时反复重试刷爆网关）。 */
export function usedToday(day: string = dayKey()): number {
  const row = getDb().prepare(`SELECT COUNT(*) AS n FROM ai_runs WHERE day = ? AND purpose <> 'test'`).get(day) as { n: number };
  return row.n;
}

function errCode(e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
  return 'network';
}

function finish(id: number, status: 'ok' | 'fail', tokens: number, started: number, error: string): void {
  try {
    getDb()
      .prepare('UPDATE ai_runs SET status = ?, tokens = ?, duration_ms = ?, error = ? WHERE id = ?')
      .run(status, tokens, Math.max(0, nowMs() - started), error, id);
  } catch {
    /* 记账失败不影响主流程 */
  }
}

/**
 * 调用一次聊天补全，带失败原因。永不抛错。
 * 额度在发起前先占位（pending 行），并发调用也不会超过每日上限。
 */
export async function callModel(messages: ChatMessage[], opts: ChatOptions): Promise<CallResult> {
  const started = nowMs();
  const fail = (error: string): CallResult => ({ ok: false, error, latencyMs: Math.max(0, nowMs() - started) });
  const cfg = aiConfig({ ignoreSwitch: opts.ignoreSwitch });
  if (!cfg) return fail('disabled');
  let runId: number;
  try {
    const day = dayKey();
    if (!opts.ignoreLimit) {
      const limit = Math.floor(cfg.dailyLimit * Math.min(1, Math.max(0, opts.quotaShare ?? 1)));
      if (usedToday(day) >= limit) return fail('limit');
    }
    runId = Number(
      getDb()
        .prepare(`INSERT INTO ai_runs (day, purpose, status, created_at) VALUES (?, ?, 'pending', ?)`)
        .run(day, opts.purpose, nowSec()).lastInsertRowid,
    );
  } catch {
    return fail('db');
  }

  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      // 不跟随重定向：避免把密钥带到别处
      redirect: 'error',
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 1200,
        stream: false,
      }),
    });
    if (!res.ok) {
      finish(runId, 'fail', 0, started, `http_${res.status}`);
      return fail(`http_${res.status}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { total_tokens?: unknown };
    };
    const content = json?.choices?.[0]?.message?.content;
    const tokensRaw = Number(json?.usage?.total_tokens);
    const tokens = Number.isFinite(tokensRaw) && tokensRaw > 0 ? Math.floor(tokensRaw) : 0;
    if (typeof content !== 'string' || !content.trim()) {
      finish(runId, 'fail', tokens, started, 'empty');
      return fail('empty');
    }
    finish(runId, 'ok', tokens, started, '');
    return { ok: true, text: content.trim(), tokens, latencyMs: Math.max(0, nowMs() - started) };
  } catch (e) {
    const code = errCode(e);
    finish(runId, 'fail', 0, started, code);
    return fail(code);
  }
}

/** 调用一次聊天补全。关闭、超额、失败时返回 null，绝不抛错。 */
export async function chat(messages: ChatMessage[], opts: ChatOptions): Promise<ChatResult | null> {
  const r = await callModel(messages, opts);
  return r.ok ? { text: r.text, tokens: r.tokens } : null;
}

/** 从模型回复里取出第一个 JSON 值（容忍 ```json 围栏和前后说明文字）。解析不了返回 null。 */
export function extractJson<T = unknown>(text: string): T | null {
  const stripped = text.replace(/```(?:json)?/gi, '').trim();
  const tryParse = (s: string): T | null => {
    try {
      return JSON.parse(s) as T;
    } catch {
      return null;
    }
  };
  const whole = tryParse(stripped);
  if (whole !== null) return whole;
  for (const [open, close] of [
    ['[', ']'],
    ['{', '}'],
  ] as const) {
    const a = stripped.indexOf(open);
    const b = stripped.lastIndexOf(close);
    if (a >= 0 && b > a) {
      const v = tryParse(stripped.slice(a, b + 1));
      if (v !== null) return v;
    }
  }
  return null;
}

// ── 通用小工具（周期任务、设置） ──

export function getSetting(key: string): string | null {
  const r = getDb().prepare('SELECT value FROM ai_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare('INSERT INTO ai_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
  invalidateAiSettingsCache();
}

export function jobDone(job: string, period: string): boolean {
  const r = getDb().prepare('SELECT status FROM ai_jobs WHERE job = ? AND period = ?').get(job, period) as { status: string } | undefined;
  return r?.status === 'done';
}

/** 今天是否已经尝试过且失败（失败的任务每天最多重试一次，避免故障期刷额度）。 */
export function triedToday(job: string, period: string): boolean {
  const r = getDb().prepare('SELECT last_try_day FROM ai_jobs WHERE job = ? AND period = ?').get(job, period) as
    | { last_try_day: string }
    | undefined;
  return r?.last_try_day === dayKey();
}

export function markJob(job: string, period: string, status: 'done' | 'failed', detail = ''): void {
  getDb()
    .prepare(
      `INSERT INTO ai_jobs (job, period, status, attempts, last_try_day, detail, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(job, period) DO UPDATE SET status = excluded.status, attempts = attempts + 1,
         last_try_day = excluded.last_try_day, detail = excluded.detail, updated_at = excluded.updated_at`,
    )
    .run(job, period, status, dayKey(), detail.slice(0, 200), nowSec());
}
