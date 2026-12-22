import type { AuthResult } from './types.js';

const ACCESS_KEY = 'union.access_token';
const REFRESH_KEY = 'union.refresh_token';
const USER_KEY = 'union.user';

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const tokenStore = {
  get access(): string | null {
    return localStorage.getItem(ACCESS_KEY);
  },
  get refresh(): string | null {
    return localStorage.getItem(REFRESH_KEY);
  },
  set(tokens: { access_token: string; refresh_token: string }): void {
    localStorage.setItem(ACCESS_KEY, tokens.access_token);
    localStorage.setItem(REFRESH_KEY, tokens.refresh_token);
  },
  clear(): void {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
  },
  rememberUser(user: unknown): void {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  cachedUser<T>(): T | null {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  },
};

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  body?: unknown;
  form?: FormData;
  query?: Record<string, string | number | boolean | null | undefined>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  auth?: boolean;
  retry?: boolean;
}

function buildUrl(path: string, query?: ApiOptions['query']): string {
  const url = path.startsWith('http') ? path : `/api/v1${path}`;
  if (!query) return url;
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    usp.set(k, String(v));
  }
  const qs = usp.toString();
  return qs ? `${url}?${qs}` : url;
}

async function rawRequest(path: string, opts: ApiOptions): Promise<Response> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.auth !== false && tokenStore.access) headers.authorization = `Bearer ${tokenStore.access}`;
  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form;
  } else if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  return fetch(buildUrl(path, opts.query), { method: opts.method ?? 'GET', headers, body, signal: opts.signal });
}

let refreshing: Promise<RefreshResult> | null = null;
let onSessionInvalid: (() => void) | null = null;

export function setOnSessionInvalid(fn: (() => void) | null): void {
  onSessionInvalid = fn;
}

export type RefreshResult = 'ok' | 'invalid' | 'transient';

type TokenPair = { access_token: string; refresh_token: string; expires_in: number };

async function refreshTokens(): Promise<RefreshResult> {
  const refresh = tokenStore.refresh;
  if (!refresh) return 'invalid';
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch('/api/v1/auth/refresh', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refresh_token: refresh }),
        });
        if (!res.ok) return res.status === 401 || res.status === 403 || res.status === 400 ? 'invalid' : 'transient';
        const json = (await res.json()) as { data?: Partial<AuthResult> & Partial<TokenPair> };
        const d = json.data;
        const tokens: TokenPair | null =
          d?.tokens?.access_token && d?.tokens?.refresh_token
            ? d.tokens
            : d?.access_token && d?.refresh_token
              ? { access_token: d.access_token, refresh_token: d.refresh_token, expires_in: d.expires_in ?? 7200 }
              : null;
        if (!tokens) return 'transient';
        tokenStore.set(tokens);
        if (d?.user) tokenStore.rememberUser(d.user);
        return 'ok';
      } catch {
        // 断网：临时失败，不清登录态
        return 'transient';
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  let res = await rawRequest(path, opts);
  if (res.status === 401 && opts.retry !== false && tokenStore.refresh) {
    const r = await refreshTokens();
    if (r === 'ok') {
      res = await rawRequest(path, { ...opts, retry: false });
    } else if (r === 'invalid') {
      // 只有 refresh 令牌本身失效才登出
      tokenStore.clear();
      onSessionInvalid?.();
    } else {
      // 5xx / 429 / 断网导致 refresh 没成功：保留 token，且不抛 401（避免上层据此清登录态）
      throw new ApiError('TRANSIENT', '暂时没连上，联网后再试', 0);
    }
  }
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(err?.code ?? 'UNKNOWN', err?.message ?? '没成功，再试一次', res.status);
  }
  return ((json as { data: T } | null)?.data ?? (json as T)) as T;
}

export const apiGet = <T>(path: string, query?: ApiOptions['query'], opts: ApiOptions = {}): Promise<T> =>
  api<T>(path, { ...opts, method: 'GET', query });
export const apiPost = <T>(path: string, body?: unknown, opts: ApiOptions = {}): Promise<T> =>
  api<T>(path, { ...opts, method: 'POST', body });
export const apiPut = <T>(path: string, body?: unknown, opts: ApiOptions = {}): Promise<T> =>
  api<T>(path, { ...opts, method: 'PUT', body });
export const apiPatch = <T>(path: string, body?: unknown, opts: ApiOptions = {}): Promise<T> =>
  api<T>(path, { ...opts, method: 'PATCH', body });
export const apiDelete = <T>(path: string, body?: unknown, opts: ApiOptions = {}): Promise<T> =>
  api<T>(path, { ...opts, method: 'DELETE', body });

/** 带令牌获取原始 Response（供流式 SSE / 导出下载等使用），401 自动走统一刷新逻辑。 */
export async function apiRaw(path: string, opts: ApiOptions = {}): Promise<Response> {
  let res = await rawRequest(path, opts);
  if (res.status === 401 && opts.retry !== false && tokenStore.refresh) {
    const r = await refreshTokens();
    if (r === 'ok') res = await rawRequest(path, { ...opts, retry: false });
    else if (r === 'invalid') {
      tokenStore.clear();
      onSessionInvalid?.();
    } else {
      throw new ApiError('TRANSIENT', '暂时没连上，联网后再试', 0);
    }
  }
  return res;
}

/** 带令牌取二进制（附件）。401 时走与 api() 相同的刷新逻辑。 */
export async function apiBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const res = await apiRaw(path, { signal });
  if (!res.ok) throw new ApiError('UNKNOWN', `附件读取失败（${res.status}）`, res.status);
  return res.blob();
}
export const mediaUrl = (uid: string): string => `/api/v1/attachments/${uid}`;
export const avatarUrl = (uid: string | null | undefined): string | null =>
  uid ? `/api/v1/avatars/${uid}` : null;
