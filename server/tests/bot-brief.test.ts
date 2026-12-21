// author brief 的 is_bot 字段（role='bot' 的站务小助手账号），Web 靠它识别小助手帖。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/kernel/db/index.js';
import { ensureHelperUser } from '../src/modules/ai/helper.js';
import { makeApp, req, setupAdmin, inviteAndRegister, type TestCtx, type TestUser } from './helpers.js';

describe('author.is_bot', () => {
  let ctx: TestCtx;
  let admin: TestUser;
  beforeEach(async () => {
    ctx = await makeApp();
    admin = await setupAdmin(ctx.app);
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('bot 作者的条目 is_bot=true，普通用户 false', async () => {
    const human = await inviteAndRegister(ctx.app, admin.token, 'human1');
    // 直接造一个 bot 账号（与 ai 模块 ensureHelperUser 同类）
    getDb()
      .prepare(
        `INSERT INTO users (uid, username, password_hash, nickname, role, default_visibility, created_at, updated_at)
         VALUES ('u_bot1', 'helper_bot', '!locked!bot', '站里的小助手', 'bot', 'public', 0, 0)`,
      )
      .run();
    const botId = (getDb().prepare(`SELECT id FROM users WHERE username = 'helper_bot'`).get() as { id: number }).id;

    const mine = await req(ctx.app, 'POST', '/api/v1/entries', { token: human.token, body: { kind: 'memo', content: '人写的', visibility: 'public' } });
    expect(mine.status).toBe(201);
    const bots = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: human.token,
      body: { kind: 'memo', content: 'bot 写的', visibility: 'public' },
    });
    expect(bots.status).toBe(201);
    getDb().prepare('UPDATE entries SET author_id = ? WHERE uid = ?').run(botId, bots.body.data.uid);

    const feed = await req(ctx.app, 'GET', '/api/v1/feed', { token: human.token });
    expect(feed.status).toBe(200);
    const items = feed.body.data.items as Array<{ author: { is_bot: boolean; username: string } }>;
    const by = (u: string) => items.find((e) => e.author.username === u);
    expect(by('human1')?.author.is_bot).toBe(false);
    expect(by('helper_bot')?.author.is_bot).toBe(true);
  });

  it('新建的小助手账号 role=bot，帖子 is_bot=true', async () => {
    const human = await inviteAndRegister(ctx.app, admin.token, 'human2');
    const id = ensureHelperUser();
    const row = getDb().prepare('SELECT role, username FROM users WHERE id = ?').get(id) as { role: string; username: string };
    expect(row.role).toBe('bot');
    const e = await req(ctx.app, 'POST', '/api/v1/entries', { token: human.token, body: { kind: 'memo', content: '待改作者', visibility: 'public' } });
    getDb().prepare('UPDATE entries SET author_id = ? WHERE uid = ?').run(id, e.body.data.uid);
    const feed = await req(ctx.app, 'GET', '/api/v1/feed', { token: human.token });
    const hit = (feed.body.data.items as Array<{ author: { username: string; is_bot: boolean } }>).find((x) => x.author.username === row.username);
    expect(hit?.author.is_bot).toBe(true);
  });

  it('站里已有 username=bot 的管理员时，小助手直接复用它：不新建、仍是 admin、帖子 is_bot=true', async () => {
    // 模拟 3100：唯一管理员改名 bot，没有其他 admin 账号
    getDb().prepare(`UPDATE users SET username = 'bot', nickname = '站务' WHERE role = 'admin'`).run();
    const before = (getDb().prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    const botId = (getDb().prepare(`SELECT id FROM users WHERE username = 'bot'`).get() as { id: number }).id;
    expect(ensureHelperUser()).toBe(botId);
    expect((getDb().prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBe(before);
    const row = getDb().prepare('SELECT role FROM users WHERE id = ?').get(botId) as { role: string };
    expect(row.role).toBe('admin');

    const human = await inviteAndRegister(ctx.app, admin.token, 'human3');
    const post = await req(ctx.app, 'POST', '/api/v1/entries', { token: human.token, body: { kind: 'memo', content: 'bot 管理员发的', visibility: 'public' } });
    getDb().prepare('UPDATE entries SET author_id = ? WHERE uid = ?').run(botId, post.body.data.uid);
    const feed = await req(ctx.app, 'GET', '/api/v1/feed', { token: human.token });
    const items = feed.body.data.items as Array<{ author: { username: string; is_bot: boolean } }>;
    expect(items.find((x) => x.author.username === 'bot')?.author.is_bot).toBe(true);
    expect(items.find((x) => x.author.username === 'human3') ?? { author: { is_bot: false } }).toMatchObject({ author: { is_bot: false } });
  });

  it('小助手还没发过帖（helper_user_id 未设置）时，username=bot 的管理员的帖也是 is_bot', async () => {
    getDb().prepare(`UPDATE users SET username = 'bot' WHERE role = 'admin'`).run();
    expect(getDb().prepare(`SELECT 1 FROM ai_settings WHERE key = 'helper_user_id'`).get()).toBeUndefined();
    const post = await req(ctx.app, 'POST', '/api/v1/entries', { token: admin.token, body: { kind: 'memo', content: '管理员 bot 的帖', visibility: 'public' } });
    expect(post.status).toBe(201);
    const feed = await req(ctx.app, 'GET', '/api/v1/feed', { token: admin.token });
    const mine = (feed.body.data.items as Array<{ uid: string; author: { is_bot: boolean } }>).find((x) => x.uid === post.body.data.uid);
    expect(mine?.author.is_bot).toBe(true);
  });
});
