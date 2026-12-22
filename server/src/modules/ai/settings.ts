/**
 * 管理员配置（存 ai_settings 表，优先于环境变量）：
 * 地址、模型名、每日上限、总开关明文；API Key 用 JWT_SECRET 派生密钥 AES-256-GCM 加密存储。
 * 读接口只回打码后的 key（后 4 位），只有管理员能读写。
 */
import { aiConfig, callModel, CFG_KEYS, encryptSecret, resolveSettings, setSetting, type ResolvedSettings } from './client.js';
import { getDb } from '../../kernel/db/index.js';
import { AppError } from '../../kernel/errors.js';

export interface AdminSettingsView {
  enabled: boolean;
  switch_on: boolean;
  base_url: string;
  model: string;
  daily_limit: number;
  api_key_set: boolean;
  /** 打码后的 key：只露后 4 位 */
  api_key_masked: string;
  /** 库里存的 key 解不开（通常是 JWT_SECRET 变了），需要管理员重新填写 */
  api_key_unreadable: boolean;
  helper_posts: boolean;
  helper_comments: boolean;
  source: ResolvedSettings['source'];
}

export function maskKey(key: string): string {
  if (!key) return '';
  return key.length <= 4 ? '••••' : `••••${key.slice(-4)}`;
}

export function adminSettingsView(): AdminSettingsView {
  const r = resolveSettings();
  const eff = aiConfig();
  return {
    enabled: eff !== null,
    switch_on: r.switchOn,
    base_url: r.baseUrl,
    model: r.model,
    daily_limit: r.dailyLimit,
    api_key_set: r.apiKey !== '' || r.keyUnreadable,
    api_key_masked: maskKey(r.apiKey),
    api_key_unreadable: r.keyUnreadable,
    helper_posts: helperOn(),
    helper_comments: helperCommentsOn(),
    source: r.source,
  };
}

function helperOn(): boolean {
  const row = getDb().prepare(`SELECT value FROM ai_settings WHERE key = 'helper_posts'`).get() as { value: string } | undefined;
  return row?.value !== 'off';
}

/** 小助手回帖与发帖各一个开关：默认开，管理员可单独关。 */
function helperCommentsOn(): boolean {
  const row = getDb().prepare(`SELECT value FROM ai_settings WHERE key = 'helper_comments'`).get() as { value: string } | undefined;
  return row?.value !== 'off';
}

export interface SettingsInput {
  enabled?: boolean;
  base_url?: string;
  model?: string;
  daily_limit?: number;
  /** 新 key；不传或 undefined 表示不改；空串表示清空 */
  api_key?: string;
  helper_posts?: boolean;
  helper_comments?: boolean;
}

function validBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AppError('VALIDATION', 'AI 地址格式不正确，应以 http:// 或 https:// 开头');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new AppError('VALIDATION', 'AI 地址只支持 http / https');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  // 拦截云厂商元数据与链路本地地址（防 SSRF 探测云凭证），仍保留 127.0.0.1/局域网自建网关可用性
  if (
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.startsWith('169.254.') ||
    host.startsWith('fe80:') ||
    host === 'fd00:ec2::254' ||
    host === '100.100.100.200'
  ) {
    throw new AppError('VALIDATION', '不允许将 AI 地址指向云元数据或链路本地地址');
  }
  return raw.replace(/\/+$/, '');
}

/** 保存管理员配置。数据库只写显式给出的字段；api_key 只写密文。 */
export function saveAiSettings(input: SettingsInput): AdminSettingsView {
  if (input.base_url !== undefined) {
    const v = input.base_url.trim();
    setSetting(CFG_KEYS.baseUrl, v ? validBaseUrl(v) : '');
  }
  if (input.model !== undefined) setSetting(CFG_KEYS.model, input.model.trim().slice(0, 120));
  if (input.daily_limit !== undefined) setSetting(CFG_KEYS.dailyLimit, String(Math.min(100_000, Math.max(0, Math.floor(input.daily_limit)))));
  if (input.enabled !== undefined) setSetting(CFG_KEYS.enabled, input.enabled ? 'on' : 'off');
  if (input.api_key !== undefined) setSetting(CFG_KEYS.apiKeyEnc, encryptSecret(input.api_key.trim()));
  if (input.helper_posts !== undefined) setSetting('helper_posts', input.helper_posts ? 'on' : 'off');
  if (input.helper_comments !== undefined) setSetting('helper_comments', input.helper_comments ? 'on' : 'off');
  return adminSettingsView();
}

export interface TestResult {
  ok: boolean;
  latency_ms: number;
  error?: string;
  model?: string;
}

/** 用当前保存的配置（开关关着也能测）发一句最短的请求，回连通与耗时。不占每日额度。 */
export async function testConnection(): Promise<TestResult> {
  const cfg = aiConfig({ ignoreSwitch: true });
  if (!cfg || !resolveSettings().baseUrl || !resolveSettings().model) return { ok: false, latency_ms: 0, error: 'not_configured' };
  const r = await callModel([{ role: 'user', content: 'ping' }], { purpose: 'test', maxTokens: 512, temperature: 0, ignoreSwitch: true, ignoreLimit: true });
  return r.ok ? { ok: true, latency_ms: r.latencyMs, model: cfg.model } : { ok: false, latency_ms: r.latencyMs, error: r.error };
}
