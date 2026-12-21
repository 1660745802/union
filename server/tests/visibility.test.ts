import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, userIdByUsername, type TestCtx, type TestUser } from './helpers.js';
import { getDb } from '../src/kernel/db/index.js';

let ctx: TestCtx;
let admin: TestUser; // 作者 A
let partner: TestUser; // 情侣 B（admin 的伴侣）
let stranger: TestUser; // 已注册的其他用户 S
let carol: TestUser; // 另一对情侣中的成员
let erin: TestUser; // 另一对情侣中的成员

const entries: Record<string, string> = {};

beforeAll(async () => {
  ctx = await makeApp();
  const { app } = ctx;
  admin = await setupAdmin(app, 'alice');
  partner = await inviteAndRegister(app, admin.token, 'bob', '伴侣');
  stranger = await inviteAndRegister(app, admin.token, 'dave', '其他人');
  carol = await inviteAndRegister(app, admin.token, 'carol', '另一对 1');
  erin = await inviteAndRegister(app, admin.token, 'erin', '另一对 2');
  await makeCouple(app, admin, partner, '2024-02-14');
  await makeCouple(app, carol, erin); // 检验"情侣关系不跨对泄露"

  for (const v of ['public', 'couple', 'private']) {
    const r = await req(app, 'POST', '/api/v1/entries', {
      token: admin.token,
      body: { kind: 'memo', content: `内容-${v} #测试`, visibility: v },
    });
    expect(r.status).toBe(201);
    entries[v] = r.body.data.uid;
  }
});

afterAll(async () => {
  await ctx.close();
});

async function view(token: string | undefined, uid: string) {
  return req(ctx.app, 'GET', `/api/v1/entries/${uid}`, { token });
}

describe('三档可见性矩阵', () => {
  it('public：已登录用户可见，匿名访客看不到', async () => {
    expect((await view(undefined, entries.public)).status).toBe(404);
    for (const t of [admin.token, partner.token, stranger.token, carol.token, erin.token]) {
      expect((await view(t, entries.public)).status).toBe(200);
    }
  });

  it('couple：只有作者和当前情侣可见，其他注册用户与另一对情侣都不行', async () => {
    expect((await view(admin.token, entries.couple)).status).toBe(200);
    expect((await view(partner.token, entries.couple)).status).toBe(200);
    expect((await view(stranger.token, entries.couple)).status).toBe(404);
    expect((await view(carol.token, entries.couple)).status).toBe(404);
    expect((await view(erin.token, entries.couple)).status).toBe(404);
    expect((await view(undefined, entries.couple)).status).toBe(404);
  });

  it('private：只有作者可见，伴侣也看不到', async () => {
    expect((await view(admin.token, entries.private)).status).toBe(200);
    expect((await view(partner.token, entries.private)).status).toBe(404);
    expect((await view(stranger.token, entries.private)).status).toBe(404);
    expect((await view(undefined, entries.private)).status).toBe(404);
  });

  it('旧客户端写入 registered / friends 时按 public 处理，不报错；响应里只出现三个值', async () => {
    for (const legacy of ['registered', 'friends']) {
      const r = await req(ctx.app, 'POST', '/api/v1/entries', {
        token: admin.token,
        body: { kind: 'memo', content: `旧值-${legacy}`, visibility: legacy },
      });
      expect(r.status).toBe(201);
      expect(r.body.data.visibility).toBe('public');
      expect((await view(stranger.token, r.body.data.uid)).status).toBe(200);
      expect((await view(undefined, r.body.data.uid)).status).toBe(404);
      // 修改可见性同样兜底
      const p = await req(ctx.app, 'PATCH', `/api/v1/entries/${entries.couple}`, { token: admin.token, body: { visibility: legacy } });
      expect(p.status).toBe(200);
      expect(p.body.data.visibility).toBe('public');
      await req(ctx.app, 'PATCH', `/api/v1/entries/${entries.couple}`, { token: admin.token, body: { visibility: 'couple' } });
    }
    // 默认可见性也一样
    const me = await req(ctx.app, 'PATCH', '/api/v1/me', { token: stranger.token, body: { default_visibility: 'friends' } });
    expect(me.status).toBe(200);
    expect(me.body.data.default_visibility).toBe('public');
    const dist = getDb().prepare('SELECT DISTINCT visibility AS v FROM entries').all() as { v: string }[];
    expect(dist.map((d) => d.v).sort()).toEqual(['couple', 'private', 'public']);
  });

  it('时间轴只包含当前身份可见的条目（伴侣看不到 private，作者能看到全部）', async () => {
    const p = await req(ctx.app, 'GET', '/api/v1/timeline', { token: partner.token });
    expect(p.status).toBe(200);
    const pUids = p.body.data.items.map((i: any) => i.uid);
    expect(pUids).toContain(entries.public);
    expect(pUids).toContain(entries.couple);
    expect(pUids).not.toContain(entries.private);

    const a = await req(ctx.app, 'GET', '/api/v1/timeline', { token: admin.token });
    const aUids = a.body.data.items.map((i: any) => i.uid);
    for (const v of Object.keys(entries)) expect(aUids).toContain(entries[v]);
  });

  it('列表里 private 条目不外泄', async () => {
    const couple = await req(ctx.app, 'GET', '/api/v1/entries?scope=couple', { token: partner.token });
    expect(couple.body.data.items.map((i: any) => i.uid)).not.toContain(entries.private);
    const feed = await req(ctx.app, 'GET', '/api/v1/feed', { token: partner.token });
    expect(feed.status).toBe(200);
    expect(feed.body.data.items.map((i: any) => i.uid)).not.toContain(entries.private);
  });

  it('广场需要登录：匿名 401；登录用户只见 public，不含 couple / private', async () => {
    const anon = await req(ctx.app, 'GET', '/api/v1/feed');
    expect(anon.status).toBe(401);
    const anon2 = await req(ctx.app, 'GET', '/api/v1/feed?scope=public');
    expect(anon2.status).toBe(401);

    const logged = await req(ctx.app, 'GET', '/api/v1/feed?scope=public', { token: stranger.token });
    expect(logged.status).toBe(200);
    const ids = logged.body.data.items.map((i: any) => i.uid);
    expect(ids).toContain(entries.public);
    expect(ids).not.toContain(entries.couple);
    expect(ids).not.toContain(entries.private);
  });

  it('搜索：匿名搜不到任何条目；登录用户只搜到自己能看到的', async () => {
    const anon = await req(ctx.app, 'GET', '/api/v1/search?q=内容-');
    expect(anon.status).toBe(200);
    expect(anon.body.data.items).toHaveLength(0);
    const s = await req(ctx.app, 'GET', '/api/v1/search?q=内容-', { token: stranger.token });
    const ids = s.body.data.items.map((i: any) => i.uid);
    expect(ids).toContain(entries.public);
    expect(ids).not.toContain(entries.couple);
    expect(ids).not.toContain(entries.private);
  });

  it('用户主页按查看者关系返回不同内容；匿名什么都看不到', async () => {
    const asPartner = await req(ctx.app, 'GET', '/api/v1/users/alice', { token: partner.token });
    expect(asPartner.status).toBe(200);
    expect(asPartner.body.data.relation).toBe('couple');
    expect(asPartner.body.data.couple_start_date).toBe('2024-02-14');
    const pIds = asPartner.body.data.entries.map((i: any) => i.uid);
    expect(pIds).toContain(entries.couple);
    expect(pIds).toContain(entries.public);
    expect(pIds).not.toContain(entries.private);

    const asStranger = await req(ctx.app, 'GET', '/api/v1/users/alice', { token: stranger.token });
    expect(asStranger.body.data.relation).toBe('none');
    const sIds = asStranger.body.data.entries.map((i: any) => i.uid);
    expect(sIds).toContain(entries.public);
    expect(sIds).not.toContain(entries.couple);

    // 主页与搜索不对匿名开放（防用户枚举）
    const asAnon = await req(ctx.app, 'GET', '/api/v1/users/alice');
    expect(asAnon.status).toBe(401);
  });

  it('评论继承条目可见性：陌生人不能评论 couple 条目，可以评论 public 条目', async () => {
    const no = await req(ctx.app, 'POST', `/api/v1/entries/${entries.couple}/comments`, { token: stranger.token, body: { content: '偷看' } });
    expect(no.status).toBe(404);
    const yes = await req(ctx.app, 'POST', `/api/v1/entries/${entries.public}/comments`, { token: stranger.token, body: { content: '路过' } });
    expect(yes.status).toBe(201);
    expect((await req(ctx.app, 'GET', `/api/v1/entries/${entries.public}/comments`)).status).toBe(404);
  });

  it('好友功能已删除：接口 404；友情表数据保留但不再读取', async () => {
    for (const [method, url] of [
      ['GET', '/api/v1/friends'],
      ['POST', '/api/v1/friends/requests'],
      ['POST', `/api/v1/friends/${stranger.uid}/accept`],
      ['POST', `/api/v1/friends/${stranger.uid}/decline`],
      ['DELETE', `/api/v1/friends/${stranger.uid}`],
    ] as const) {
      const r = await req(ctx.app, method, url, { token: admin.token, body: method === 'POST' ? { uid: stranger.uid } : undefined });
      expect(r.status, `${method} ${url}`).toBe(404);
    }
    // 表还在：旧数据不丢
    const row = getDb().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='friend_relations'").get();
    expect(row).toBeTruthy();
    // 即便表里有一条已接受的好友记录，也不会让 couple 条目变得可见
    const aId = userIdByUsername('alice');
    const sId = userIdByUsername('dave');
    const [low, high] = aId < sId ? [aId, sId] : [sId, aId];
    getDb()
      .prepare("INSERT INTO friend_relations (user_low_id, user_high_id, requested_by, status, created_at, accepted_at) VALUES (?, ?, ?, 'accepted', 1, 1)")
      .run(low, high, aId);
    expect((await view(stranger.token, entries.couple)).status).toBe(404);
  });
});
