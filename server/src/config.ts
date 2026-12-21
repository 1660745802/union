import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

export type RegistrationMode = 'open' | 'invite' | 'closed';

export interface AppConfig {
  port: number;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  backupDir: string;
  jwtSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  tz: string;
  maxUploadMb: number;
  allowRegistration: RegistrationMode;
  siteName: string;
  siteUrl: string;
  corsOrigins: string[];
  nodeEnv: string;
  /** P-C6：ntfy 服务地址（如 https://ntfy.sh 或自建）；留空 = 不推送 */
  ntfyUrl: string;
  /** ntfy 访问令牌（自建开启鉴权时用），可空 */
  ntfyToken: string;
  /** 限流开关（测试环境默认关）与 /api 写接口每分钟上限 */
  rateLimitEnabled: boolean;
  rateLimitMax: number;
}

export const PLACEHOLDER_JWT_SECRETS: readonly string[] = [
  'union-dev-secret-change-me-0123456789abcdef',
];

function parsePort(raw: string | undefined): number {
  const v = (raw ?? '').trim();
  const n = Number.parseInt(v, 10);
  if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
  if (v !== '') console.warn(`[Config] PORT=${v} 非法，已回退到 3100`);
  return 3100;
}

function parseRegistrationMode(raw: string | undefined): RegistrationMode {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'open' || v === 'invite' || v === 'closed') return v;
  return 'invite';
}

export function validateStartupConfig(cfg: Pick<AppConfig, 'jwtSecret' | 'nodeEnv'>): void {
  const secret = cfg.jwtSecret.trim();
  const isPlaceholder = PLACEHOLDER_JWT_SECRETS.includes(secret);
  if (cfg.nodeEnv === 'production' && (secret.length < 32 || isPlaceholder)) {
    throw new Error('[Config] 生产环境 JWT_SECRET 必须显式配置为非占位且至少 32 个字符的密钥');
  }
  if (cfg.nodeEnv === 'production' && (secret.length < 32 || isPlaceholder)) {
    throw new Error('[Config] JWT_SECRET 过短或为占位值');
  }
  if (isPlaceholder && cfg.nodeEnv !== 'test') {
    console.warn('[Security] JWT_SECRET 使用开发默认值，生产环境请务必设置自定义密钥！');
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = path.resolve(env.DATA_DIR || './data');
  const cfg: AppConfig = {
    port: parsePort(env.PORT),
    dataDir,
    dbPath: env.DB_PATH ? path.resolve(env.DB_PATH) : path.join(dataDir, 'union.db'),
    uploadsDir: path.join(dataDir, 'uploads'),
    backupDir: path.join(dataDir, 'backups'),
    jwtSecret: env.JWT_SECRET || PLACEHOLDER_JWT_SECRETS[0]!,
    accessTokenTtlSec: 2 * 60 * 60,
    refreshTokenTtlSec: 60 * 24 * 60 * 60,
    tz: env.TZ || 'Asia/Shanghai',
    maxUploadMb: Number.parseInt(env.MAX_UPLOAD_MB || '30', 10) || 30,
    allowRegistration: parseRegistrationMode(env.ALLOW_REGISTRATION),
    siteName: env.SITE_NAME || '并集 Union',
    siteUrl: (env.SITE_URL || '').replace(/\/+$/, ''),
    // 默认同源（空数组）；跨域部署时用 CORS_ORIGINS=https://a.example,https://b.example 显式白名单
    corsOrigins: (env.CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    nodeEnv: env.NODE_ENV || 'development',
    ntfyUrl: (env.NTFY_URL || '').replace(/\/+$/, ''),
    ntfyToken: env.NTFY_TOKEN || '',
    rateLimitEnabled: env.RATE_LIMIT ? env.RATE_LIMIT !== 'off' : (env.NODE_ENV || 'development') !== 'test',
    rateLimitMax: Math.max(1, Number(env.RATE_LIMIT_MAX) || 300),
  };
  validateStartupConfig(cfg);
  return cfg;
}

let cached: AppConfig | null = null;
export function config(): AppConfig {
  if (!cached) cached = loadConfig();
  return cached;
}
export function setConfig(cfg: AppConfig): void {
  cached = cfg;
}
