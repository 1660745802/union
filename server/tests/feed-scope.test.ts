// GET /api/v1/feed 的 scope：me 只属于我、couple 我们、其余缺省 = 广场。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getDb } from '../src/kernel/db/index.js';
import { ensureHelperUser } from '../src/modules/ai/helper.js';
import { createEntry } from '../src/modules/entries/service.js';
import { makeApp, req, setupAdmin, inviteAndRegister, makeCouple, type TestCtx, type TestUser } from './helpers.js';

type Item = { uid: string; author: { username: string; is_bot: boolean } };
const uids = (body: { data: { items: Item[] } }) => body.data.items.map((e) => e.uid).sort();

describe('GET /api/v1/feed scope', () => {
  let ctx: TestCtx;
  let app: FastifyInstance;
  let admin: TestUser;
  let me: TestUser;
  let partner: TestUser;
  let minePublic: string;
  let minePrivate: string;
  let partnerPublic: string;
  let botPost: string;

  beforeEach(async () => {
    ctx = await makeApp();
    app = ctx.app;
    admin = await setupAdmin(app);
    me = await inviteAndRegister(app, admin.token, 'feedme');
    partner = await inviteAndRegister(app, admin.token, 'feedpartner');
    await makeCouple(app, me, partner);
    const post = async (u: TestUser, content: string, visibility: string) => {
      const r = await req(app, 'POST', '/api/v1/entries', { token: u.token, body: { kind: 'memo', content, visibility } });
      expect(r.status).toBe(201);
      return r.body.data.uid as string;
    };
    minePublic = await post(me, '我公开的', 'public');
    minePrivate = await post(me, '我私密的', 'private');
    partnerPublic = await post(partner, '伴侣公开的', 'public');
    botPost = createEntry(ensureHelperUser(), { kind: 'memo', content: '小助手的问候', visibility: 'public', source: 'system' } as never).uid;
    expect(botPost).toBeTruthy();
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM entries').get()).toEqual({ n: 4 });
  });
  afterEach(async () => {
    await ctx.close();
  });

  it('scope=me 只含本人作者的条目，不含伴侣公开帖与小助手帖', async () => {
    const r = await req(app, 'GET', '/api/v1/feed?scope=me', { token: me.token });
    expect(r.status).toBe(200);
    expect(uids(r.body)).toEqual([minePublic, minePrivate].sort());
    for (const e of r.body.data.items as Item[]) {
      expect(e.author.username).toBe('feedme');
      expect(e.author.is_bot).toBe(false);
    }
    expect(uids(r.body)).not.toContain(partnerPublic);
    expect(uids(r.body)).not.toContain(botPost);
  });

  it('scope=me 与 GET /entries?scope=me 结果一致', async () => {
    const a = await req(app, 'GET', '/api/v1/feed?scope=me', { token: me.token });
    const b = await req(app, 'GET', '/api/v1/entries?scope=me', { token: me.token });
    expect(uids(a.body)).toEqual(uids(b.body));
  });

  it('scope=couple 含本人与伴侣作者的条目', async () => {
    const r = await req(app, 'GET', '/api/v1/feed?scope=couple', { token: me.token });
    expect(uids(r.body)).toContain(partnerPublic);
    expect(uids(r.body)).toContain(minePublic);
    expect(uids(r.body)).not.toContain(botPost);
  });

  it('scope=public、缺省与其他未知值都是广场，内容不变', async () => {
    const base = await req(app, 'GET', '/api/v1/feed', { token: me.token });
    expect(uids(base.body)).toEqual([minePublic, partnerPublic, botPost].sort());
    for (const s of ['public', 'friends', '']) {
      const r = await req(app, 'GET', `/api/v1/feed?scope=${s}`, { token: me.token });
      expect(uids(r.body)).toEqual(uids(base.body));
    }
  });

  it('匿名访问任何 scope 都是 401', async () => {
    for (const s of ['me', 'couple', 'public']) {
      const r = await req(app, 'GET', `/api/v1/feed?scope=${s}`);
      expect(r.status).toBe(401);
    }
  });
});
