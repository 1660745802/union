import Fastify, { type FastifyInstance } from 'fastify';
import { installAuthHook, installErrorHandling } from '../src/kernel/http.js';
import { aiRoutes } from '../src/modules/ai/routes.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../src/kernel/db/index.js';
import { resetClock, setClock } from '../src/kernel/clock.js';
import { dayKey } from '../src/modules/rituals/service.js';
import { aiEnabled, decryptSecret, encryptSecret, resolveSettings, setAiConfig, usedToday } from '../src/modules/ai/client.js';
import { adminSettingsView } from '../src/modules/ai/settings.js';
import { inviteAndRegister, makeApp, makeCouple, req, setupAdmin, userIdByUsername, type TestCtx, type TestUser } from './helpers.js';

// ── 假模型（与 ai.test.ts 同款，不连真网关） ──

type Reply = { status?: number; content?: string; tokens?: number; throws?: Error };
interface Call {
  url: string;
  headers: Record<string, string>;
  body: { model: string; messages: Array<{ role: string; content: string }> };
}

function stubModel(handler: (call: Call, n: number) => Reply) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: { headers: Record<string, string>; body: string }) => {
    const call: Call = { url, headers: init.headers, body: JSON.parse(init.body) };
    calls.push(call);
    const r = handler(call, calls.length);
    if (r.throws) throw r.throws;
    const status = r.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ choices: [{ message: { content: r.content ?? '' } }], usage: { total_tokens: r.tokens ?? 42 } }),
    };
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

const FRESH_QUESTIONS = Array.from({ length: 24 }, (_, i) => [
  '最近一次让你开怀大笑的小事是什么？', '你最想和我一起重游的地方是哪里？', '周末早晨你最期待的一件小事是什么？', '哪首歌总会让你想起我们的某一天？',
  '你觉得我们最默契的一次是什么时候？', '如果下周多出一天假期，你想怎么过？', '你最喜欢我做的哪道家常菜？', '小时候最难忘的一个夏天是怎样的？',
  '最近有什么小愿望想和我分享吗？', '你觉得哪个季节最适合散步聊天？', '你最想一起学会的一项新技能是什么？', '哪件旧物你一直舍不得丢掉？',
  '一起窝在家里的话你想看哪部电影？', '你最喜欢我们之间的哪个小习惯？', '下一次小旅行你想去山里还是海边？', '今天有什么小事值得被记住吗？',
  '你理想中的周日下午是什么样的？', '最近学到的最有趣的一件事是什么？', '你最想送给我的一份小礼物是什么？', '有哪句话你一直想当面对我说？',
  '你觉得我们第一次约会像一部什么电影？', '深夜饿了你最想吃点什么？', '你心里最温暖的一个节日回忆是什么？', '如果能重来一天，你会选哪一天？',
][i]!);

let ctx: TestCtx;
let admin: TestUser;
let routes: FastifyInstance;
let savedEnv: Record<string, string | undefined>;

const rows = (sql: string, ...a: unknown[]) => getDb().prepare(sql).all(...a) as any[];
/** 站点时区（Asia/Shanghai）某天某时 */
const at = (day: string, hhmm = '12:00') => Date.parse(`${day}T${hhmm}:00+08:00`);

const ADMIN_CFG = {
  enabled: true,
  base_url: 'http://gateway.test/v1/',
  model: 'group/default',
  daily_limit: 12,
  api_key: 'sk-test-secret-1234',
};

async function configureViaDb(over: Record<string, unknown> = {}) {
  const r = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { ...ADMIN_CFG, ...over } });
  expect(r.status).toBe(200);
  return r;
}

beforeEach(async () => {
  savedEnv = {};
  for (const k of ['AI_BASE_URL', 'AI_MODEL', 'AI_API_KEY', 'AI_DAILY_LIMIT']) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  ctx = await makeApp();
  admin = await setupAdmin(ctx.app);
  setAiConfig(undefined);
  routes = Fastify();
  installErrorHandling(routes);
  installAuthHook(routes);
  await routes.register(aiRoutes);
  await routes.ready();
});

afterEach(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  setAiConfig(undefined);
  vi.unstubAllGlobals();
  resetClock();
  await routes.close();
  await ctx.close();
});

// ── 管理员配置 ──

describe('管理员配置（/api/v1/admin/ai/settings）', () => {
  it('什么都没配：各来源为 none/default，aiEnabled=false；提交后立即生效', async () => {
    expect(aiEnabled()).toBe(false);
    const g0 = await req(routes, 'GET', '/api/v1/admin/ai/settings', { token: admin.token });
    expect(g0.status).toBe(200);
    expect(g0.body.data).toMatchObject({
      enabled: false,
      switch_on: true,
      base_url: '',
      model: '',
      daily_limit: 50,
      api_key_set: false,
      api_key_masked: '',
      source: { base_url: 'none', model: 'none', api_key: 'none', daily_limit: 'default' },
    });

    const r = await configureViaDb();
    expect(r.body.data).toMatchObject({
      enabled: true,
      switch_on: true,
      base_url: 'http://gateway.test/v1', // 末尾斜杠去掉
      model: 'group/default',
      daily_limit: 12,
      api_key_set: true,
      api_key_masked: '••••1234',
      api_key_unreadable: false,
      source: { base_url: 'db', model: 'db', api_key: 'db', daily_limit: 'db' },
    });
    expect(aiEnabled()).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain('sk-test-secret-1234');
  });

  it('API Key 只存密文；读接口只回后 4 位；不传不改、传空清空', async () => {
    await configureViaDb();
    const enc = rows(`SELECT value FROM ai_settings WHERE key = 'cfg_api_key_enc'`)[0].value as string;
    expect(enc).not.toContain('sk-test-secret-1234');
    expect(decryptSecret(enc)).toBe('sk-test-secret-1234');
    // 密文是随机 IV：两次加密结果不同
    expect(encryptSecret('sk-test-secret-1234')).not.toBe(enc);

    const g = await req(routes, 'GET', '/api/v1/admin/ai/settings', { token: admin.token });
    expect(g.body.data.api_key_masked).toBe('••••1234');
    expect(JSON.stringify(g.body)).not.toContain('sk-test-secret-1234');

    // 不传 api_key：保持不变
    const keep = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { daily_limit: 30 } });
    expect(keep.body.data.api_key_set).toBe(true);
    expect(keep.body.data.daily_limit).toBe(30);
    expect(resolveSettings({}).apiKey).toBe('sk-test-secret-1234');

    // 传空串：清空
    const clear = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { api_key: '' } });
    expect(clear.body.data.api_key_set).toBe(false);
    expect(resolveSettings({}).apiKey).toBe('');
  });

  it('库里密文解不开（换了 JWT_SECRET）：标记 unreadable，不抛错', async () => {
    await configureViaDb();
    getDb().prepare(`UPDATE ai_settings SET value = ? WHERE key = 'cfg_api_key_enc'`).run('not-a-valid-ciphertext');
    const v = adminSettingsView();
    expect(v.api_key_set).toBe(true);
    expect(v.api_key_unreadable).toBe(true);
    expect(v.api_key_masked).toBe('');
    expect(aiEnabled()).toBe(true);
  });

  it('数据库优先于环境变量；总开关关闭时即使配置齐全也不启用', async () => {
    const env = { AI_BASE_URL: 'http://env.test/v1', AI_MODEL: 'env-model', AI_API_KEY: 'env-key', AI_DAILY_LIMIT: '7' };
    expect(resolveSettings(env).source).toEqual({ base_url: 'env', model: 'env', api_key: 'env', daily_limit: 'env' });
    expect(resolveSettings(env).dailyLimit).toBe(7);

    await configureViaDb();
    const r = resolveSettings(env);
    expect(r.source).toEqual({ base_url: 'db', model: 'db', api_key: 'db', daily_limit: 'db' });
    expect(r.baseUrl).toBe('http://gateway.test/v1');
    expect(r.apiKey).toBe('sk-test-secret-1234');
    expect(r.dailyLimit).toBe(12);

    const off = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { enabled: false } });
    expect(off.body.data.switch_on).toBe(false);
    expect(off.body.data.enabled).toBe(false);
    expect(aiEnabled()).toBe(false);
  });

  it('校验：地址必须是 http/https，限额有范围；非管理员 403，未登录 401', async () => {
    const user = await inviteAndRegister(ctx.app, admin.token, 'bob');
    expect((await req(routes, 'GET', '/api/v1/admin/ai/settings', { token: user.token })).status).toBe(403);
    expect((await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: user.token, body: ADMIN_CFG })).status).toBe(403);
    expect((await req(routes, 'GET', '/api/v1/admin/ai/settings')).status).toBe(401);

    for (const base_url of ['ftp://x/v1', '不是地址']) {
      const r = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { base_url } });
      expect(r.status).toBe(400);
    }
    const neg = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { daily_limit: -1 } });
    expect(neg.status).toBe(400);
    const huge = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { daily_limit: 999999 } });
    expect(huge.status).toBe(400);
    // 校验失败不留下任何配置
    expect(aiEnabled()).toBe(false);
  });

  it('测试连接：用已保存配置发最短请求，不占每日额度；开关关着也能测；未配置返回 not_configured', async () => {
    const user = await inviteAndRegister(ctx.app, admin.token, 'carol');
    expect((await req(routes, 'POST', '/api/v1/admin/ai/test', { token: user.token, body: {} })).status).toBe(403);

    // 未配置
    const m0 = stubModel(() => ({ content: 'pong' }));
    const none = await req(routes, 'POST', '/api/v1/admin/ai/test', { token: admin.token, body: {} });
    expect(none.status).toBe(200);
    expect(none.body.data).toMatchObject({ ok: false, error: 'not_configured', latency_ms: 0 });
    expect(m0.fn).not.toHaveBeenCalled();

    await configureViaDb({ daily_limit: 0 }); // 限额 0 也不影响测试连接
    const m = stubModel(() => ({ content: 'pong' }));
    const good = await req(routes, 'POST', '/api/v1/admin/ai/test', { token: admin.token, body: {} });
    expect(good.status).toBe(200);
    expect(good.body.data).toMatchObject({ ok: true, model: 'group/default' });
    expect(good.body.data.latency_ms).toBeGreaterThanOrEqual(0);
    expect(m.calls[0]!.url).toBe('http://gateway.test/v1/chat/completions');
    expect(m.calls[0]!.headers.authorization).toBe('Bearer sk-test-secret-1234');
    expect(m.calls[0]!.body.messages).toHaveLength(1);
    expect(usedToday()).toBe(0); // 不占额度、不写 ai_runs

    // 失败：回错误码与耗时
    stubModel(() => ({ status: 502 }));
    const bad = await req(routes, 'POST', '/api/v1/admin/ai/test', { token: admin.token, body: {} });
    expect(bad.body.data.ok).toBe(false);
    expect(bad.body.data.error).toBe('http_502');

    // 开关关着也能测
    await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { enabled: false } });
    stubModel(() => ({ content: 'pong' }));
    const sw = await req(routes, 'POST', '/api/v1/admin/ai/test', { token: admin.token, body: {} });
    expect(sw.body.data.ok).toBe(true);
  });

  it('状态概览：已配置返回用量与库存；小助手开关可保存', async () => {
    await configureViaDb({ helper_posts: false });
    const s = await req(routes, 'GET', '/api/v1/admin/ai/status', { token: admin.token });
    expect(s.status).toBe(200);
    expect(s.body.data).toMatchObject({ enabled: true, used_today: 0, failed_today: 0, daily_limit: 12, helper_posts: false });
    expect(typeof s.body.data.unused_questions).toBe('number');
    const g = await req(routes, 'GET', '/api/v1/admin/ai/settings', { token: admin.token });
    expect(g.body.data.helper_posts).toBe(false);
  });
});

describe('题库「现在生成 20 道」', () => {
  it('不看库存直接生成一批并入库；未启用 404；非管理员 403', async () => {
    const user = await inviteAndRegister(ctx.app, admin.token, 'jack');
    expect((await req(routes, 'POST', '/api/v1/admin/ai/questions/generate', { token: user.token, body: {} })).status).toBe(403);
    // 未启用
    stubModel(() => ({ content: '[]' }));
    expect((await req(routes, 'POST', '/api/v1/admin/ai/questions/generate', { token: admin.token, body: {} })).status).toBe(404);

    await configureViaDb();
    const before = rows(`SELECT COUNT(*) AS n FROM questions WHERE source = 'ai'`)[0].n as number;
    const m = stubModel(() => ({ content: '```json\n' + JSON.stringify(FRESH_QUESTIONS) + '\n```' }));
    const r = await req(routes, 'POST', '/api/v1/admin/ai/questions/generate', { token: admin.token, body: {} });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'generated', added: 20 });
    expect(r.body.data.unused).toBeGreaterThanOrEqual(20);
    const added = rows(`SELECT uid, text, builtin, source, disabled FROM questions WHERE source = 'ai' ORDER BY id`);
    expect(added).toHaveLength(before + 20);
    expect(new Set(added.map((q) => q.text)).size).toBe(added.length);
    // 管理员立即可见，并可停用
    const list = await req(routes, 'GET', '/api/v1/admin/ai/questions', { token: admin.token });
    expect(list.body.data.items.length).toBe(before + 20);
    const q = list.body.data.items.find((x: any) => x.text === FRESH_QUESTIONS[0]);
    expect(q).toBeTruthy();
    const off = await req(routes, 'POST', `/api/v1/admin/ai/questions/${q.uid}/status`, { token: admin.token, body: { disabled: true } });
    expect(off.body.data.question.disabled).toBe(true);
    expect(m.calls[0]!.body.messages[0]!.content).toContain('JSON');
  });

  it('模型失败：返回 failed、不加题、不抛错', async () => {
    await configureViaDb();
    const before = rows(`SELECT COUNT(*) AS n FROM questions`)[0].n as number;
    stubModel(() => ({ status: 503 }));
    const r = await req(routes, 'POST', '/api/v1/admin/ai/questions/generate', { token: admin.token, body: {} });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'failed', added: 0 });
    expect(rows(`SELECT COUNT(*) AS n FROM questions`)[0].n).toBe(before);
  });
});
