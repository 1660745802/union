import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { makeApp, type TestCtx } from './helpers.js';
import { BRIDGE_SPEC, CAPABILITIES, SENSITIVE_CAPABILITIES, bridgeSpecJson } from '../src/modules/miniapps/bridge.js';
import { SDK_JS } from '../src/modules/miniapps/sdk.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ANDROID_HOST = path.join(ROOT, 'android/feature/play/src/main/java/com/union/feature/play/MiniappActivity.kt');
const ANDROID_SPEC_ASSET = path.join(ROOT, 'android/feature/play/src/main/assets/miniapp-bridge.json');
const WEB_HOST = path.join(ROOT, 'web/src/views/PlayView.vue');

/**
 * 桥协议契约：方法→能力、敏感标记、规范回复只定义一次（bridge.ts），
 * 宿主只是解释这张表的薄适配器。本测试用 fixture + 源文件漂移检查覆盖两端。
 */
describe('小应用桥协议（单表）', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await makeApp();
  });
  afterAll(async () => ctx.close());

  it('/sdk/bridge.json 是协议的唯一 JSON 出口，支持 ETag 协商', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/sdk/bridge.json' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('application/json');
    expect(r.json()).toEqual(BRIDGE_SPEC);
    expect(r.body).toBe(bridgeSpecJson());
    const etag = String(r.headers.etag);
    const again = await ctx.app.inject({ method: 'GET', url: '/sdk/bridge.json', headers: { 'if-none-match': etag } });
    expect(again.statusCode).toBe(304);
  });

  it('SDK 暴露的每个 call() 方法都在表里，且表不有多余方法', () => {
    const called = [...SDK_JS.matchAll(/call\('([^']+)'/g)].map((m) => m[1]!);
    const specMethods = BRIDGE_SPEC.methods.map((m) => m.method);
    expect([...new Set(called)].sort()).toEqual([...specMethods].sort());
  });

  it('每个方法的能力都在能力表里；敏感能力集合来自表', () => {
    for (const m of BRIDGE_SPEC.methods) {
      if (m.capability !== null) expect(CAPABILITIES.has(m.capability), `${m.method} → ${m.capability}`).toBe(true);
    }
    expect([...CAPABILITIES].sort()).toEqual(['haptic', 'notify', 'photos', 'realtime', 'scores', 'storage', 'timeline']);
    expect([...SENSITIVE_CAPABILITIES].sort()).toEqual(['notify', 'photos', 'timeline']);
  });

  it('Android 端内 asset 与服务端导出的 JSON 一致（防双份漂移）', () => {
    const asset = JSON.parse(fs.readFileSync(ANDROID_SPEC_ASSET, 'utf8')) as unknown;
    expect(asset).toEqual(BRIDGE_SPEC);
  });

  it('Web / Android 宿主不再手写能力表，且都从桥协议表读取', () => {
    const web = fs.readFileSync(WEB_HOST, 'utf8');
    const android = fs.readFileSync(ANDROID_HOST, 'utf8');
    for (const [name, src] of [
      ['web', web],
      ['android', android],
    ] as const) {
      expect(src, `${name} 仍有 SENSITIVE_CAPS 拷贝`).not.toMatch(/SENSITIVE_CAPS/);
      expect(src, `${name} 仍有 METHOD_CAP 拷贝`).not.toMatch(/METHOD_CAP\s*[:=]/);
    }
    expect(web).toContain('/sdk/bridge.json');
    expect(android).toContain('miniapp-bridge.json');
  });

  it('规范回复 fixture：ready 与 state.clear 两端返回同一形状', () => {
    // ready: { app: { slug, name, mode, capabilities }, me, couple }；state.clear: { cleared: true }
    const web = fs.readFileSync(WEB_HOST, 'utf8');
    const android = fs.readFileSync(ANDROID_HOST, 'utf8');
    expect(web).toContain("slug: current.value.app.slug");
    expect(web).toContain("reply({ cleared: true })");
    expect(android).toContain('put("slug", app?.slug ?: slug)');
    expect(android).toContain('reply(mapOf("cleared" to true))');
    // 服务端 state.clear 返回条数，宿主统一规范成 { cleared: true }，不把内部计数泄漏给应用
    expect(web).not.toContain('miniappsApi.stateClear(slug).then((r) => reply(r))');
  });
});
