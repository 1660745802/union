import Fastify, { type FastifyInstance } from 'fastify';
import { installAuthHook, installErrorHandling } from '../src/kernel/http.js';
import { aiRoutes } from '../src/modules/ai/routes.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../src/kernel/db/index.js';
import { resetClock, setClock } from '../src/kernel/clock.js';
import { dayKey } from '../src/modules/rituals/service.js';
import { aiEnabled, chat, envConfig, extractJson, resolveSettings, setAiConfig, usedToday } from '../src/modules/ai/client.js';
import { filterNewQuestions, generateQuestionsIfNeeded, similarity, unusedQuestionCount } from '../src/modules/ai/questions.js';
import { cleanPost, occasionOn, runHelperPost, ensureHelperUser } from '../src/modules/ai/helper.js';
import { cleanComment, pickCommentCandidate, runHelperComment, DAILY_CAP } from '../src/modules/ai/helper-comments.js';
import { runWeeklyReport, weekStats } from '../src/modules/ai/report.js';
import { runModeration } from '../src/modules/ai/moderation.js';
import { runAiTick } from '../src/modules/ai/index.js';
import { weekStartOf, dayStartSec } from '../src/modules/ai/util.js';
import { inviteAndRegister, makeApp, makeCouple, req, setupAdmin, type TestCtx, type TestUser } from './helpers.js';

// ── 假模型：打桩全局 fetch，不连真网关 ──

type Reply = { status?: number; content?: string; tokens?: number; throws?: Error; raw?: unknown };
interface Call {
  url: string;
  headers: Record<string, string>;
  body: { model: string; messages: Array<{ role: string; content: string }> };
  signal: unknown;
}

function stubModel(handler: (call: Call, n: number) => Reply) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: { headers: Record<string, string>; body: string; signal: unknown }) => {
    const call: Call = { url, headers: init.headers, body: JSON.parse(init.body), signal: init.signal };
    calls.push(call);
    const r = handler(call, calls.length);
    if (r.throws) throw r.throws;
    const status = r.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => r.raw ?? { choices: [{ message: { content: r.content ?? '' } }], usage: { total_tokens: r.tokens ?? 42 } },
    };
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

const CFG = { baseUrl: 'http://gateway.test/v1', apiKey: 'test-key', model: 'group/default', dailyLimit: 50 };

let ctx: TestCtx;
let admin: TestUser;
/** 只挂 AI 管理路由的轻量实例（与主应用共用同一个数据库与鉴权）。 */
let routes: FastifyInstance;

beforeEach(async () => {
  ctx = await makeApp();
  admin = await setupAdmin(ctx.app);
  setAiConfig(CFG);
  routes = Fastify();
  installErrorHandling(routes);
  installAuthHook(routes);
  await routes.register(aiRoutes);
  await routes.ready();
});

afterEach(async () => {
  setAiConfig(undefined);
  vi.unstubAllGlobals();
  resetClock();
  await routes.close();
  await ctx.close();
});

const rows = (sql: string, ...a: unknown[]) => getDb().prepare(sql).all(...a) as any[];
/** 只看环境变量（DB 里没有配置时）是否算已启用 */
function enabledFromEnv(env: NodeJS.ProcessEnv): boolean {
  const r = resolveSettings(env);
  return !!(r.baseUrl && r.model);
}

// ── A. 客户端 ──

describe('A. ai client', () => {
  it('成功调用：带 key 与 model，记账只存数字不存正文', async () => {
    const m = stubModel(() => ({ content: '你好', tokens: 77 }));
    const r = await chat([{ role: 'user', content: '绝密提示词' }], { purpose: 'unit' });
    expect(r).toEqual({ text: '你好', tokens: 77 });
    expect(m.calls[0]!.url).toBe('http://gateway.test/v1/chat/completions');
    expect(m.calls[0]!.headers.authorization).toBe('Bearer test-key');
    expect(m.calls[0]!.body.model).toBe('group/default');
    expect(m.calls[0]!.signal).toBeInstanceOf(AbortSignal);
    const runs = rows('SELECT * FROM ai_runs');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ purpose: 'unit', status: 'ok', tokens: 77, day: dayKey() });
    expect(JSON.stringify(runs)).not.toContain('绝密提示词');
    expect(JSON.stringify(runs)).not.toContain('你好');
  });

  it('API key 为空时不带 authorization', async () => {
    setAiConfig({ ...CFG, apiKey: '' });
    const m = stubModel(() => ({ content: 'x' }));
    await chat([{ role: 'user', content: 'hi' }], { purpose: 'unit' });
    expect(m.calls[0]!.headers.authorization).toBeUndefined();
  });

  it('未配置：返回 null，不发请求，不记账', async () => {
    setAiConfig(undefined);
    const m = stubModel(() => ({ content: 'x' }));
    expect(enabledFromEnv({})).toBe(false);
    expect(enabledFromEnv({ AI_BASE_URL: 'http://x/v1' })).toBe(false); // 缺 model
    expect(await chat([{ role: 'user', content: 'hi' }], { purpose: 'unit' })).toBeNull();
    expect(m.fn).not.toHaveBeenCalled();
    expect(rows('SELECT * FROM ai_runs')).toHaveLength(0);
  });

  it('环境变量解析：默认 50 次/天，末尾斜杠去掉', () => {
    setAiConfig(undefined);
    expect(envConfig({ AI_BASE_URL: 'http://a/v1/', AI_MODEL: 'm' })).toEqual({ baseUrl: 'http://a/v1', apiKey: '', model: 'm', dailyLimit: 50 });
    expect(envConfig({ AI_BASE_URL: 'http://a/v1', AI_MODEL: 'm', AI_DAILY_LIMIT: '7', AI_API_KEY: 'k' })!.dailyLimit).toBe(7);
    expect(envConfig({ AI_BASE_URL: 'http://a/v1', AI_MODEL: 'm', AI_DAILY_LIMIT: 'abc' })!.dailyLimit).toBe(50);
    expect(resolveSettings({ AI_BASE_URL: 'http://a/v1', AI_MODEL: 'm' }).source).toEqual({ base_url: 'env', model: 'env', api_key: 'none', daily_limit: 'default' });
  });

  it('HTTP 错误、超时、网络错误、空回复、格式错误：全部降级为 null 并记失败码', async () => {
    const cases: Array<[Reply, string]> = [
      [{ status: 500 }, 'http_500'],
      [{ throws: Object.assign(new Error('t'), { name: 'TimeoutError' }) }, 'timeout'],
      [{ throws: new Error('ECONNREFUSED') }, 'network'],
      [{ content: '   ' }, 'empty'],
      [{ raw: { nope: true } }, 'empty'],
    ];
    for (const [reply, code] of cases) {
      stubModel(() => reply);
      expect(await chat([{ role: 'user', content: 'hi' }], { purpose: 'unit' })).toBeNull();
      expect(rows('SELECT error FROM ai_runs ORDER BY id DESC LIMIT 1')[0].error).toBe(code);
    }
    expect(rows(`SELECT * FROM ai_runs WHERE status <> 'fail'`)).toHaveLength(0);
  });

  it('每日限额：到上限后不再发请求；失败也占额度；换一天重新计数', async () => {
    setAiConfig({ ...CFG, dailyLimit: 3 });
    const m = stubModel((_c, n) => (n === 2 ? { status: 503 } : { content: 'ok' }));
    const p = [{ role: 'user' as const, content: 'hi' }];
    expect(await chat(p, { purpose: 'unit' })).not.toBeNull();
    expect(await chat(p, { purpose: 'unit' })).toBeNull();
    expect(await chat(p, { purpose: 'unit' })).not.toBeNull();
    expect(usedToday()).toBe(3);
    expect(await chat(p, { purpose: 'unit' })).toBeNull();
    expect(m.fn).toHaveBeenCalledTimes(3);
    setClock(() => Date.now() + 2 * 86400_000);
    expect(usedToday()).toBe(0);
    expect(await chat(p, { purpose: 'unit' })).not.toBeNull();
  });

  it('quotaShare：后台批处理最多占一部分额度', async () => {
    setAiConfig({ ...CFG, dailyLimit: 10 });
    const m = stubModel(() => ({ content: 'ok' }));
    const p = [{ role: 'user' as const, content: 'hi' }];
    for (let i = 0; i < 8; i++) await chat(p, { purpose: 'unit', quotaShare: 0.5 });
    expect(m.fn).toHaveBeenCalledTimes(5);
  });

  it('并发调用不会超出限额', async () => {
    setAiConfig({ ...CFG, dailyLimit: 2 });
    const m = stubModel(() => ({ content: 'ok' }));
    const p = [{ role: 'user' as const, content: 'hi' }];
    await Promise.all([1, 2, 3, 4].map(() => chat(p, { purpose: 'unit' })));
    expect(m.fn).toHaveBeenCalledTimes(2);
  });

  it('extractJson 容忍围栏与前后文字', () => {
    expect(extractJson('```json\n["a","b"]\n```')).toEqual(['a', 'b']);
    expect(extractJson('好的：[1,2]，完成')).toEqual([1, 2]);
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('没有 json')).toBeNull();
  });
});

// ── B. 题库扩充 ──

const NEW_QUESTIONS = [
  '最近有哪一顿饭让你觉得特别幸福？',
  '如果周末突然多出半天，你想拿来做什么？',
  '你小时候最怕的一件小事，现在还怕吗？',
  '哪首歌一响起就会想到我们的某一天？',
  '你觉得我们家最适合放一张什么样的沙发？',
  '有没有一家小店是你一直想带我去的？',
  '今天有什么小事让你偷偷开心了一下？',
  '下雨天你更想窝在家里还是出门走走？',
  '你最近学会了什么小技能，想教给我吗？',
  '如果我们养一只宠物，你想给它起什么名字？',
  '你觉得我们一起看过最好看的一部电影是哪部？',
  '清晨和深夜，你更喜欢和我聊哪一个时段？',
  '出门旅行时，你最期待的是路上还是到达？',
  '你有没有一个从来没告诉过我的小习惯？',
  '要给明年的我们写一张便签，你会写什么？',
  '你觉得哪种天气最适合牵着手散步？',
  '我做的哪道菜你想多吃几次？',
  '让你瞬间放松下来的一件小事是什么？',
  '如果可以重新布置房间，你最想先换掉哪件东西？',
  '你理想中的周日晚上是怎么度过的？',
  '最近有哪个瞬间让你觉得被好好照顾了？',
  '你最想和我一起尝试的一项新运动是什么？',
  '关于夏天，你最想留住的一个画面是什么？',
  '哪件旧物你一直舍不得扔，它的故事是什么？',
];

/** 把题库压到只剩 keep 道未用题，模拟库存告急。 */
function drainStock(keep: number) {
  getDb().prepare(`UPDATE questions SET disabled = 1 WHERE id NOT IN (SELECT id FROM questions ORDER BY id LIMIT ?)`).run(keep);
}

describe('B. 题库扩充', () => {
  it('库存充足：本周不调用模型', async () => {
    const m = stubModel(() => ({ content: '[]' }));
    const ins = getDb().prepare(`INSERT INTO questions (uid, text, builtin, source, created_at) VALUES (?, ?, 1, 'ai', 1)`);
    for (let i = 0; i < 15; i++) ins.run(`q_fill_${i}`, `填充题 ${i}`);
    expect(unusedQuestionCount()).toBeGreaterThanOrEqual(60);
    expect((await generateQuestionsIfNeeded()).status).toBe('enough');
    expect(m.fn).not.toHaveBeenCalled();
    expect((await generateQuestionsIfNeeded()).status).toBe('skipped');
  });

  it('库存不足：生成 20 道，去重，过滤敏感与格式不对的', async () => {
    drainStock(10);
    const existing = rows('SELECT text FROM questions WHERE disabled = 0 LIMIT 2').map((r) => r.text as string);
    const reply = [
      existing[0], // 与已有重复
      `${existing[1]}`.replace('？', ' ？'), // 近似重复
      '你的银行卡密码是多少？', // 敏感
      '你有没有和前任联系过？', // 敏感
      '这句没有问号',
      '短？',
      NEW_QUESTIONS[0], // 同批重复
      NEW_QUESTIONS[0],
      ...NEW_QUESTIONS,
    ];
    const m = stubModel(() => ({ content: '```json\n' + JSON.stringify(reply) + '\n```' }));
    const out = await generateQuestionsIfNeeded();
    expect(out).toEqual({ status: 'generated', added: 20 });
    expect(m.calls[0]!.body.messages.map((x) => x.content).join('\n')).not.toMatch(/admin|password/i);
    const added = rows(`SELECT text, builtin, source, disabled FROM questions WHERE source = 'ai'`);
    expect(added).toHaveLength(20);
    expect(added.every((q) => q.builtin === 1 && q.disabled === 0)).toBe(true);
    expect(added.map((q) => q.text)).not.toContain('你的银行卡密码是多少？');
    expect(new Set(added.map((q) => q.text)).size).toBe(20);
    expect(unusedQuestionCount()).toBe(30);
    // 同一周再跑：不再调用
    expect((await generateQuestionsIfNeeded()).status).toBe('skipped');
    expect(m.fn).toHaveBeenCalledTimes(1);
  });

  it('模型失败：不写库，不抛错，当天不重试，次日重试', async () => {
    drainStock(10);
    const m = stubModel(() => ({ status: 500 }));
    expect((await generateQuestionsIfNeeded()).status).toBe('failed');
    expect((await generateQuestionsIfNeeded()).status).toBe('skipped');
    expect(m.fn).toHaveBeenCalledTimes(1);
    expect(rows(`SELECT 1 FROM questions WHERE source = 'ai'`)).toHaveLength(0);
    const start = Date.now();
    setClock(() => start + 86400_000);
    // 次日仍在同一周内时才算「同周重试」；跨周则是新的一周，同样会再试
    stubModel(() => ({ content: JSON.stringify(NEW_QUESTIONS) }));
    expect((await generateQuestionsIfNeeded()).status).toBe('generated');
  });

  it('回复不是 JSON：记失败，不写库', async () => {
    drainStock(10);
    stubModel(() => ({ content: '抱歉，我写不出来' }));
    expect((await generateQuestionsIfNeeded()).status).toBe('failed');
    expect(rows(`SELECT 1 FROM questions WHERE source = 'ai'`)).toHaveLength(0);
  });

  it('similarity / filter 单元', () => {
    expect(similarity('你最喜欢我哪种笑？', '你最喜欢我哪种笑？')).toBe(1);
    expect(similarity('今天吃什么好呢？', '明年想去哪里旅行？')).toBeLessThan(0.2);
    expect(filterNewQuestions(['1. 你最近一次大笑是因为什么事情？', 42, null], [])).toEqual(['你最近一次大笑是因为什么事情？']);
  });

  it('管理员查看与停用；非管理员 403；停用后不计入库存', async () => {
    drainStock(10);
    stubModel(() => ({ content: JSON.stringify(NEW_QUESTIONS) }));
    await generateQuestionsIfNeeded();
    const user = await inviteAndRegister(ctx.app, admin.token, 'bob');
    expect((await req(routes, 'GET', '/api/v1/admin/ai/questions', { token: user.token })).status).toBe(403);
    expect((await req(routes, 'GET', '/api/v1/admin/ai/questions')).status).toBe(401);

    const list = await req(routes, 'GET', '/api/v1/admin/ai/questions', { token: admin.token });
    expect(list.status).toBe(200);
    expect(list.body.data.enabled).toBe(true);
    expect(list.body.data.items).toHaveLength(20);
    expect(list.body.data.unused).toBe(30);
    const q = list.body.data.items[0];
    const off = await req(routes, 'POST', `/api/v1/admin/ai/questions/${q.uid}/status`, { token: admin.token, body: { disabled: true } });
    expect(off.status).toBe(200);
    expect(off.body.data.question.disabled).toBe(true);
    expect(unusedQuestionCount()).toBe(29);
    expect((await req(routes, 'POST', '/api/v1/admin/ai/questions/nope/status', { token: admin.token, body: { disabled: true } })).status).toBe(404);
    // 不能通过这个接口停用非 AI 题
    const builtin = rows(`SELECT uid FROM questions WHERE source = 'builtin' LIMIT 1`)[0];
    expect((await req(routes, 'POST', `/api/v1/admin/ai/questions/${builtin.uid}/status`, { token: admin.token, body: { disabled: true } })).status).toBe(404);
  });
});

// ── C. 站务小助手 ──

/** 站点时区（Asia/Shanghai）某天某时 */
const at = (day: string, hhmm = '12:00') => Date.parse(`${day}T${hhmm}:00+08:00`);

describe('C. 站务小助手', () => {
  it('日历：节日、节气、父亲节、站点纪念日；普通日子没有', () => {
    expect(occasionOn('2026-02-17', null)).toBe('春节');
    expect(occasionOn('2026-02-14', null)).toBe('情人节');
    expect(occasionOn('2026-09-25', null)).toBe('中秋节');
    expect(occasionOn('2026-12-22', null)).toContain('冬至');
    expect(occasionOn('2026-06-21', null)).toBeTruthy();
    expect(occasionOn('2026-05-20', null)).toBe('520');
    expect(occasionOn('2026-03-11', null)).toBeNull();
    expect(occasionOn('2026-03-11', '2025-03-11')).toBe('小站 1 周年');
    expect(occasionOn('2026-04-10', '2026-01-01')).toBeNull();
    expect(occasionOn('2026-04-11', '2026-01-01')).toBe('小站开张第 100 天');
  });

  it('清理文案：去引号、限长、不能出现 AI 字样与链接', () => {
    expect(cleanPost('“明天中秋，记得给家里打个电话。”')).toBe('明天中秋，记得给家里打个电话。');
    expect(cleanPost('我是 AI 小助手，祝大家中秋快乐')).toBeNull();
    expect(cleanPost('看这里 https://x.cn 中秋快乐呀')).toBeNull();
    expect(cleanPost('好')).toBeNull();
    expect(cleanPost('很长'.repeat(80))).toBeNull();
  });

  it('节日前一天发一条公开短帖；当天不再重复；账号 role=bot 且无法登录', async () => {
    setClock(() => at('2026-09-24'));
    const m = stubModel(() => ({ content: '“明天中秋啦，今晚和 ta 一起抬头看看月亮吧。”' }));
    const out = await runHelperPost();
    expect(out).toMatchObject({ status: 'posted', occasion: '中秋节' });
    expect(m.calls[0]!.body.messages[1]!.content).toContain('中秋节');
    const e = rows('SELECT e.*, u.nickname, u.role, u.username FROM entries e JOIN users u ON u.id = e.author_id WHERE e.uid = ?', out.entryUid)[0];
    expect(e).toMatchObject({ visibility: 'public', kind: 'memo', nickname: '站里的小助手', role: 'bot', source: 'system' });
    expect(e.content).toBe('明天中秋啦，今晚和 ta 一起抬头看看月亮吧。');
    expect(e.content).not.toMatch(/AI|模型|机器人/i);

    expect((await runHelperPost()).status).toBe('skipped');
    expect(m.fn).toHaveBeenCalledTimes(1);

    const login = await req(ctx.app, 'POST', '/api/v1/auth/login', { body: { username: e.username, password: '' } });
    expect(login.status).toBeGreaterThanOrEqual(400);
    const login2 = await req(ctx.app, 'POST', '/api/v1/auth/login', { body: { username: e.username, password: '!locked!' } });
    expect(login2.status).toBeGreaterThanOrEqual(400);
    expect(ensureHelperUser()).toBe(e.author_id); // 复用同一个账号
  });

  it('清晨不发；没有节日不调用模型；管理员关闭后不发', async () => {
    const m = stubModel(() => ({ content: '明天中秋，记得吃块月饼。' }));
    setClock(() => at('2026-09-24', '06:00'));
    expect((await runHelperPost()).status).toBe('skipped');
    setClock(() => at('2026-03-10'));
    expect((await runHelperPost()).status).toBe('skipped');
    expect(m.fn).not.toHaveBeenCalled();

    setClock(() => at('2026-09-24'));
    const off = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { helper_posts: false } });
    expect(off.body.data.helper_posts).toBe(false);
    expect((await runHelperPost()).status).toBe('skipped');
    expect(m.fn).not.toHaveBeenCalled();
    await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { helper_posts: true } });
    expect((await runHelperPost()).status).toBe('posted');
  });

  it('回帖：给在等回复的公开帖写一条评论，不再重复，也不碰私密帖', async () => {
    const author = await inviteAndRegister(ctx.app, admin.token, 'lili');
    const other = await inviteAndRegister(ctx.app, admin.token, 'hank');
    await makeCouple(ctx.app, other, await inviteAndRegister(ctx.app, admin.token, 'ming'), '2026-01-01');
    setClock(() => at('2026-12-21', '10:00'));
    const asked = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: author.token,
      body: { kind: 'memo', content: '周末想带 ta 去看海，有推荐的城市吗？', visibility: 'public' },
    });
    // 太新的帖（不到 5 分钟）不接话
    expect(pickCommentCandidate(0)).toBeNull();

    setClock(() => at('2026-12-21', '12:00'));
    const m = stubModel(() => ({ content: '“去海边吧，海边见！”' }));
    const out = await runHelperComment();
    expect(out.status).toBe('posted');
    expect(m.calls[0]!.body.messages[1]!.content).toContain('推荐的城市');
    expect(m.calls[0]!.body.messages[1]!.content).not.toContain('TOPSECRET');

    const c = rows('SELECT e.*, u.nickname, u.role FROM entries e JOIN users u ON u.id = e.author_id WHERE e.uid = ?', out.entryUid)[0];
    expect(c).toMatchObject({ kind: 'comment', parent_uid: asked.body.data.uid, visibility: 'public', source: 'system', nickname: '站里的小助手', role: 'bot' });
    expect(c.content).toBe('去海边吧，海边见！');
    // 同一帖不再回第二次
    expect((await runHelperComment()).status).toBe('skipped');
    expect(m.fn).toHaveBeenCalledTimes(1);
    // 评论不计入公开帖统计，也不会被审核再次扫到
    expect(rows("SELECT 1 FROM entries WHERE kind = 'comment' AND source = 'system' AND visibility = 'public'")).toHaveLength(1);
  });

  it('回帖：不发亲密/私密内容，不接涉及钱和联系方式的帖，每天最多 DAILY_CAP 条', async () => {
    const author = await inviteAndRegister(ctx.app, admin.token, 'nana');
    setClock(() => at('2026-12-21', '10:00'));
    await req(ctx.app, 'POST', '/api/v1/entries', { token: author.token, body: { kind: 'memo', content: '私密内容 TOPSECRET-PRIVATE', visibility: 'private' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: author.token, body: { kind: 'memo', content: '加我微信 xhs-clubs，一起冲业绩？', visibility: 'public' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: author.token, body: { kind: 'memo', content: '普通的一天，没什么事', visibility: 'public' } });
    const m = stubModel(() => ({ content: '加油呀，普通的一天也值得记下来。' }));

    // 45 分钟内的普通帖不接话
    expect(pickCommentCandidate(0, at('2026-12-21', '10:20') / 1000)).toBeNull();
    setClock(() => at('2026-12-21', '12:00'));
    expect(pickCommentCandidate(0)).toMatchObject({ text: expect.stringContaining('普通的一天') });

    for (let i = 0; i < DAILY_CAP + 2; i++) {
      await req(ctx.app, 'POST', '/api/v1/entries', { token: author.token, body: { kind: 'memo', content: `今天也想问你一句 ${i}？`, visibility: 'public' } });
    }
    // 新帖满 5 分钟后才接话，往后拨一点时钟
    setClock(() => at('2026-12-21', '12:10'));
    for (let i = 0; i < DAILY_CAP + 1; i++) await runHelperComment();
    expect(m.fn).toHaveBeenCalledTimes(DAILY_CAP);
    expect(rows("SELECT 1 FROM entries WHERE kind = 'comment' AND source = 'system'")).toHaveLength(DAILY_CAP);
    // 私密与 couple 内容从未进过模型
    for (const call of m.calls) expect(JSON.stringify(call.body.messages)).not.toContain('TOPSECRET-PRIVATE');
  });

  it('回帖：清晨不回、管理员可单独关、模型失败不写库也不抛错', async () => {
    const author = await inviteAndRegister(ctx.app, admin.token, 'coco');
    setClock(() => at('2026-12-21', '10:00'));
    await req(ctx.app, 'POST', '/api/v1/entries', { token: author.token, body: { kind: 'memo', content: '周末去哪玩好呢？', visibility: 'public' } });

    const m = stubModel(() => ({ content: '去公园走走就很舒服。' }));
    setClock(() => at('2026-12-21', '07:30'));
    expect((await runHelperComment()).status).toBe('skipped');

    setClock(() => at('2026-12-21', '12:00'));
    const off = await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { helper_comments: false } });
    expect(off.body.data.helper_comments).toBe(false);
    expect((await runHelperComment()).status).toBe('skipped');
    expect(m.fn).not.toHaveBeenCalled();

    await req(routes, 'PUT', '/api/v1/admin/ai/settings', { token: admin.token, body: { helper_comments: true } });
    vi.unstubAllGlobals();
    stubModel(() => ({ status: 502 }));
    expect((await runHelperComment()).status).toBe('failed');
    expect(rows("SELECT 1 FROM entries WHERE kind = 'comment' AND source = 'system'")).toHaveLength(0);
  });

  it('清理评论：去引号、限长、拒绝链接与自曝身份', () => {
    expect(cleanComment('“好呀，去看看海吧。”')).toBe('好呀，去看看海吧。');
    expect(cleanComment('可以呀 https://x.cn')).toBeNull();
    expect(cleanComment('我是 AI 小助手，觉得你很棒')).toBeNull();
    expect(cleanComment('作为一个小助手，我建议你去海边')).toBeNull();
    expect(cleanComment('长'.repeat(200))!.length).toBeLessThanOrEqual(60);
    expect(cleanComment('   ')).toBeNull();
  });

  it('模型失败或文案不合格：跳过，不发帖，不建账号', async () => {
    setClock(() => at('2026-09-24'));
    stubModel(() => ({ status: 502 }));
    expect((await runHelperPost()).status).toBe('failed');
    expect(rows(`SELECT 1 FROM users WHERE nickname = '站里的小助手'`)).toHaveLength(0);
    expect(rows(`SELECT 1 FROM entries WHERE source = 'system'`)).toHaveLength(0);
    // 次日（仍有节日？换一个节日日）模型回复了不合格文案
    setClock(() => at('2026-12-21'));
    stubModel(() => ({ content: '我是人工智能，祝你冬至快乐' }));
    expect((await runHelperPost()).status).toBe('failed');
    expect(rows(`SELECT 1 FROM entries WHERE source = 'system'`)).toHaveLength(0);
  });
});

// ── D. 运营周报 ──

describe('D. 运营周报', () => {
  async function seedWeek() {
    // 上周（2026-12-14 ~ 12-20）有活动
    setClock(() => at('2026-12-16', '10:00'));
    const a = await inviteAndRegister(ctx.app, admin.token, 'alice');
    const b = await inviteAndRegister(ctx.app, admin.token, 'bobby');
    await makeCouple(ctx.app, a, b);
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'memo', content: '公开的一条', visibility: 'public' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'memo', content: '绝对不能给模型看的私密内容 SECRET-123', visibility: 'private' } });
    const q = await req(ctx.app, 'GET', '/api/v1/questions/today', { token: a.token });
    expect(q.status).toBe(200);
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: '答案 SECRET-ANSWER-A' } });
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: b.token, body: { answer: '答案 SECRET-ANSWER-B' } });
    getDb().prepare(`INSERT INTO ops_counters (day, key, n) VALUES ('2026-12-17', 'http_5xx', 3)`).run();
    return { a, b };
  }

  it('聚合数字正确：活跃对数、发帖、一问一答完成率、新注册、报错数', async () => {
    await seedWeek();
    const s = weekStats('2026-12-14');
    expect(s).toMatchObject({
      week_start: '2026-12-14',
      week_end: '2026-12-20',
      active_couples: 1,
      total_couples: 1,
      new_posts: 2,
      new_public_posts: 1,
      qa_assigned: 1,
      qa_completed: 1,
      qa_completion_rate: 1,
      new_users: 2,
      errors_5xx: 3,
    });
    expect(weekStats('2026-12-07')).toMatchObject({ active_couples: 0, new_posts: 0, qa_completion_rate: null, new_users: 0, errors_5xx: 0 });
  });

  it('周一生成上周周报：只喂聚合数字，不含任何正文；存库；管理员可读', async () => {
    await seedWeek();
    const m = stubModel(() => ({ content: JSON.stringify(['发起一次晚安接龙', '给未答题的情侣推送提醒', '观察新注册的留存']) }));
    setClock(() => at('2026-12-21', '09:30')); // 周一
    expect(await runWeeklyReport()).toEqual({ status: 'generated', week_start: '2026-12-14' });
    const prompt = m.calls[0]!.body.messages.map((x) => x.content).join('\n');
    expect(prompt).toContain('"active_couples":1');
    expect(prompt).not.toMatch(/SECRET|公开的一条|alice|bobby/);

    // 每周只生成一次
    expect((await runWeeklyReport()).status).toBe('skipped');
    expect(m.fn).toHaveBeenCalledTimes(1);

    const r = await req(routes, 'GET', '/api/v1/admin/ai/weekly', { token: admin.token });
    expect(r.status).toBe(200);
    expect(r.body.data.latest.week_start).toBe('2026-12-14');
    expect(r.body.data.latest.suggestions).toHaveLength(3);
    expect(r.body.data.latest.stats.new_posts).toBe(2);
    expect(r.body.data.items).toHaveLength(1);

    const member = await inviteAndRegister(ctx.app, admin.token, 'carol');
    expect((await req(routes, 'GET', '/api/v1/admin/ai/weekly', { token: member.token })).status).toBe(403);
  });

  it('建议不足 3 条或模型失败：不存库，不抛错', async () => {
    setClock(() => at('2026-12-21', '09:30'));
    stubModel(() => ({ content: '["只有一条"]' }));
    expect((await runWeeklyReport()).status).toBe('failed');
    expect(rows('SELECT 1 FROM ai_weekly')).toHaveLength(0);
    const r = await req(routes, 'GET', '/api/v1/admin/ai/weekly', { token: admin.token });
    expect(r.body.data.latest).toBeNull();
  });

  it('周起始与站点时区日界线', () => {
    expect(weekStartOf('2026-12-21')).toBe('2026-12-21');
    expect(weekStartOf('2026-12-20')).toBe('2026-12-14');
    expect(weekStartOf('2027-01-03')).toBe('2026-12-28');
    expect(dayStartSec('2026-12-14', 'Asia/Shanghai')).toBe(Date.parse('2026-12-14T00:00:00+08:00') / 1000);
    expect(dayStartSec('2026-12-14', 'UTC')).toBe(Date.parse('2026-12-14T00:00:00Z') / 1000);
  });
});

// ── E. 公开内容温和审核 ──

describe('E. 公开内容审核', () => {
  async function post(u: TestUser, content: string, visibility: string) {
    const r = await req(ctx.app, 'POST', '/api/v1/entries', { token: u.token, body: { kind: 'memo', content, visibility } });
    expect(r.status).toBe(201);
    return r.body.data.entry?.uid ?? r.body.data.uid;
  }

  it('只送审公开条目；疑似广告/辱骂只标记，不删除、不通知作者', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'dave');
    const spamUid = await post(u, '加微信 abc123 免费领优惠券', 'public');
    await post(u, '私密日记 SECRET-PRIVATE', 'private');
    await post(u, '纯情侣内容 SECRET-COUPLE', 'private');
    await post(u, '今天天气真好', 'public');
    const notifyBefore = rows('SELECT COUNT(*) AS n FROM notify_log')[0].n;

    const m = stubModel((call) => {
      const text = call.body.messages[1]!.content;
      const idx = text.split('\n').findIndex((l) => l.includes('免费领优惠券'));
      return { content: JSON.stringify([{ i: idx, flag: 'ad', reason: '引流广告' }, { i: idx === 0 ? 1 : 0, flag: 'ok' }, { i: 99, flag: 'abuse' }]) };
    });
    const out = await runModeration();
    expect(out).toEqual({ status: 'checked', checked: 2, flagged: 1 });
    const sent = m.calls[0]!.body.messages.map((x) => x.content).join('\n');
    expect(sent).toContain('今天天气真好');
    expect(sent).not.toMatch(/SECRET/);

    const flags = rows('SELECT * FROM ai_flags');
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ entry_uid: spamUid, category: 'ad', status: 'open', reason: '引流广告' });
    const entry = rows('SELECT deleted_at, visibility, state FROM entries WHERE uid = ?', spamUid)[0];
    expect(entry).toMatchObject({ deleted_at: null, visibility: 'public', state: 'normal' });
    expect(rows('SELECT COUNT(*) AS n FROM notify_log')[0].n).toBe(notifyBefore);

    // 同一批不会重复送审
    expect((await runModeration()).status).toBe('skipped');
    expect(m.fn).toHaveBeenCalledTimes(1);

    const list = await req(routes, 'GET', '/api/v1/admin/ai/flags', { token: admin.token });
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0]).toMatchObject({ category: 'ad', entry_uid: spamUid, author: { nickname: 'dave' } });
    expect(list.body.data.items[0].excerpt).toContain('免费领');

    // 作者之后改成私密：管理员列表不再露出摘录
    getDb().prepare(`UPDATE entries SET visibility = 'private' WHERE uid = ?`).run(spamUid);
    const hidden = await req(routes, 'GET', '/api/v1/admin/ai/flags', { token: admin.token });
    expect(hidden.body.data.items[0].excerpt).toBeNull();

    const id = list.body.data.items[0].id;
    const done = await req(routes, 'POST', `/api/v1/admin/ai/flags/${id}/status`, { token: admin.token, body: { status: 'dismissed' } });
    expect(done.body.data.flag.status).toBe('dismissed');
    expect((await req(routes, 'GET', '/api/v1/admin/ai/flags', { token: admin.token })).body.data.items).toHaveLength(0);
    expect((await req(routes, 'GET', '/api/v1/admin/ai/flags', { token: u.token })).status).toBe(403);
  });

  it('评论按公开处理；小助手自己的帖子不送审；模型失败退避且游标不前进', async () => {
    const u = await inviteAndRegister(ctx.app, admin.token, 'erin');
    const root = await post(u, '一条公开帖', 'public');
    const c = await req(ctx.app, 'POST', `/api/v1/entries/${root}/comments`, { token: u.token, body: { content: '公开评论 hello' } });
    expect(c.status).toBe(201);
    stubModel(() => ({ status: 500 }));
    expect((await runModeration()).status).toBe('failed');
    expect((await runModeration()).status).toBe('skipped'); // 退避中
    expect(rows('SELECT 1 FROM ai_flags')).toHaveLength(0);

    setClock(() => Date.now() + 3600_000);
    const m = stubModel(() => ({ content: '[]' }));
    expect(await runModeration()).toEqual({ status: 'checked', checked: 2, flagged: 0 });
    expect(m.calls[0]!.body.messages[1]!.content).toContain('公开评论 hello');
  });

  it('审核最多占用 60% 额度', async () => {
    setAiConfig({ ...CFG, dailyLimit: 5 });
    const u = await inviteAndRegister(ctx.app, admin.token, 'finn');
    stubModel(() => ({ content: '[]' }));
    for (let i = 0; i < 6; i++) {
      await post(u, `公开帖 ${i}`, 'public');
      getDb().prepare(`DELETE FROM ai_settings WHERE key = 'mod_backoff_until'`).run();
      await runModeration();
    }
    expect(rows(`SELECT 1 FROM ai_runs WHERE purpose = 'moderation'`)).toHaveLength(3);
  });
});

// ── 总开关与隐私 ──

describe('未配置时安静关闭', () => {
  it('定时入口什么都不做；管理接口返回 enabled:false', async () => {
    setAiConfig(undefined);
    const m = stubModel(() => ({ content: 'x' }));
    setClock(() => at('2026-09-24'));
    await runAiTick();
    expect(m.fn).not.toHaveBeenCalled();
    expect(rows('SELECT 1 FROM ai_runs')).toHaveLength(0);
    expect(rows('SELECT 1 FROM ai_jobs')).toHaveLength(0);
    expect(rows(`SELECT 1 FROM users WHERE nickname = '站里的小助手'`)).toHaveLength(0);
    for (const url of ['status', 'questions', 'weekly', 'flags']) {
      const r = await req(routes, 'GET', `/api/v1/admin/ai/${url}`, { token: admin.token });
      expect(r.status).toBe(200);
      expect(r.body.data.enabled).toBe(false);
    }
  });
});

describe('隐私：整条流水线里模型看不到私密/情侣内容和用户名', () => {
  it('runAiTick 全流程的所有请求体都不含私密内容', async () => {
    const a = await inviteAndRegister(ctx.app, admin.token, 'gina');
    const b = await inviteAndRegister(ctx.app, admin.token, 'hank');
    await makeCouple(ctx.app, a, b, '2026-01-01');
    setClock(() => at('2026-12-16', '10:00'));
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'memo', content: 'TOPSECRET-PRIVATE', visibility: 'private' } });
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'memo', content: 'TOPSECRET-COUPLE', visibility: 'couple' } });
    await req(ctx.app, 'POST', '/api/v1/questions/today/answer', { token: a.token, body: { answer: 'TOPSECRET-ANSWER' } });
    drainStock(10);
    setClock(() => at('2026-12-21', '10:00'));
    await req(ctx.app, 'POST', '/api/v1/entries', { token: a.token, body: { kind: 'memo', content: '公开的普通帖子', visibility: 'public' } });
    const m = stubModel((call) => {
      const sys = call.body.messages[0]!.content;
      if (sys.includes('题库编辑')) return { content: JSON.stringify(NEW_QUESTIONS) };
      if (sys.includes('运营顾问')) return { content: '["一","二","三"]' };
      if (sys.includes('巡查员')) return { content: '[]' };
      return { content: '明天是冬至前的好日子，记得吃点热乎的。' };
    });
    await runAiTick();
    expect(m.fn.mock.calls.length).toBeGreaterThanOrEqual(3);
    const all = m.calls.map((c) => JSON.stringify(c.body)).join('\n');
    expect(all).not.toMatch(/TOPSECRET|gina|hank/);
    expect(all).toContain('公开的普通帖子'); // 只有审核会看到公开正文
  });
});
