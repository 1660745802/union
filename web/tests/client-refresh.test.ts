import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, setOnSessionInvalid, tokenStore } from '../src/api/client.js';

function createMemoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => {
      m.set(k, String(v));
    },
    removeItem: (k: string) => {
      m.delete(k);
    },
    clear: () => m.clear(),
  };
}

describe('api client 401 refresh', () => {
  const origFetch = globalThis.fetch;
  const origLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true });
    tokenStore.set({ access_token: 'old_access', refresh_token: 'old_refresh', expires_in: 7200 });
    setOnSessionInvalid(null);
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    Object.defineProperty(globalThis, 'localStorage', { value: origLocalStorage, configurable: true });
    setOnSessionInvalid(null);
  });

  it('兼容服务端 /auth/refresh 返回的扁平 token 对象并重放请求', async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      const authHeader = new Headers(init?.headers).get('authorization');
      if (url === '/api/v1/me' && authHeader === 'Bearer old_access') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '过期' } }), { status: 401 });
      }
      if (url === '/api/v1/auth/refresh') {
        return new Response(
          JSON.stringify({ data: { access_token: 'new_access', refresh_token: 'new_refresh', expires_in: 7200 } }),
          { status: 200 },
        );
      }
      if (url === '/api/v1/me' && authHeader === 'Bearer new_access') {
        return new Response(JSON.stringify({ data: { uid: 'u1', username: 'alice' } }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    const me = await api<{ uid: string }>('/me');
    expect(me.uid).toBe('u1');
    expect(tokenStore.access).toBe('new_access');
    expect(tokenStore.refresh).toBe('new_refresh');
    expect(calls).toEqual(['/api/v1/me', '/api/v1/auth/refresh', '/api/v1/me']);
  });

  it('refresh 返回 401 时清空令牌并触发 onSessionInvalid 回调', async () => {
    const onInvalid = vi.fn();
    setOnSessionInvalid(onInvalid);
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/v1/auth/refresh') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '失效' } }), { status: 401 });
      }
      return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '过期' } }), { status: 401 });
    }) as typeof fetch;

    await expect(api('/me')).rejects.toThrow();
    expect(tokenStore.access).toBeNull();
    expect(tokenStore.refresh).toBeNull();
    expect(onInvalid).toHaveBeenCalledTimes(1);
  });
});
