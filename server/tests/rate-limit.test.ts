import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, type TestCtx } from './helpers.js';
import { isLimitedRequest } from '../src/app.js';

describe('限流范围（S3）', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await makeApp({ RATE_LIMIT: 'on', RATE_LIMIT_MAX: '3' });
  });
  afterAll(async () => ctx.close());

  it('静态资源、小应用页面与 /api 读请求不限流', async () => {
    for (let i = 0; i < 10; i++) {
      const sdk = await ctx.app.inject({ method: 'GET', url: '/sdk/union.js' });
      expect(sdk.statusCode).toBe(200);
      const miniapp = await ctx.app.inject({ method: 'GET', url: '/miniapps/none/index.html' });
      expect(miniapp.statusCode).not.toBe(429);
      const icon = await ctx.app.inject({ method: 'GET', url: '/icon.svg' });
      expect(icon.statusCode).not.toBe(429);
      const health = await ctx.app.inject({ method: 'GET', url: '/health' });
      expect(health.statusCode).toBe(200);
      const status = await ctx.app.inject({ method: 'GET', url: '/api/v1/setup/status' });
      expect(status.statusCode).toBe(200);
    }
  });

  it('/api 写接口超过上限返回 429', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await ctx.app.inject({ method: 'POST', url: '/api/v1/entries', payload: { content: 'x' } });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 3)).not.toContain(429);
    expect(codes.slice(3)).toEqual([429, 429]);
  });

  it('判定函数', () => {
    expect(isLimitedRequest('GET', '/assets/index.js')).toBe(false);
    expect(isLimitedRequest('GET', '/play/couple-toolbox')).toBe(false);
    expect(isLimitedRequest('POST', '/miniapps/x/index.html')).toBe(false);
    expect(isLimitedRequest('GET', '/api/v1/timeline')).toBe(false);
    expect(isLimitedRequest('POST', '/api/v1/auth/login')).toBe(true);
    expect(isLimitedRequest('PATCH', '/api/v1/entries/abc')).toBe(true);
  });
});
