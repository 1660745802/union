import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  makeApp,
  req,
  setupAdmin,
  registerDirect,
  makeCouple,
  userIdByUsername,
  type TestCtx,
  type TestUser,
} from './helpers.js';
import { getDb } from '../src/kernel/db/index.js';
import { entryScope } from '../src/kernel/access/scope.js';
import { entryViewMode, type AccessEntry, type EntryViewMode } from '../src/kernel/access/index.js';
import { nowSec, resetClock, setClock } from '../src/kernel/clock.js';
import { dayKey } from '../src/kernel/calendar.js';
import { setNotifySender, type PushMessage } from '../src/modules/notify/service.js';

/**
 * entryScope（集合式 SQL 谓词）是 entryViewMode（逐行权威实现）的 SQL 形态。
 * 第一部分把两者在所有「谁看谁」矩阵上交叉验证，钉死等价。
 * 第二部分把各读接口按合法路径真的走一遍，防止调用点绕过 seam。
 */

function coupleIdOf(uid: string): number {
  return (getDb().prepare('SELECT id FROM couples WHERE uid = ?').get(uid) as { id: number }).id;
}

function insertEntry(f: {
  uid: string;
  author: number;
  coupleId?: number | null;
  parentUid?: string | null;
  kind?: string;
  visibility?: string;
  state?: string;
  lockedUntil?: number | null;
  deletedAt?: number | null;
}): void {
  const ts = 1_700_000_000;
  getDb()
    .prepare(
      `INSERT INTO entries (uid, author_id, couple_id, parent_uid, kind, title, content,
         occurred_at, created_at, updated_at, updated_at_ms, visibility, state, locked_until, deleted_at, source)
       VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'web')`,
    )
    .run(
      f.uid,
      f.author,
      f.coupleId ?? null,
      f.parentUid ?? null,
      f.kind ?? 'memo',
      `content-${f.uid}`,
      ts,
      ts,
      ts,
      ts * 1000,
      f.visibility ?? 'public',
      f.state ?? 'normal',
      f.lockedUntil ?? null,
      f.deletedAt ?? null,
    );
}

describe('entryScope SQL 谓词 ≡ entryViewMode 逐行判定', () => {
  let ctx: TestCtx;
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let erin: TestUser;
  let frank: TestUser;
  let grace: TestUser;
  let dave: TestUser;
  let couple1: number;
  let couple2: number;

  beforeAll(async () => {
    ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
    alice = await setupAdmin(ctx.app, 'alice');
    bob = await registerDirect(ctx.app, 'bob');
    carol = await registerDirect(ctx.app, 'carol');
    erin = await registerDirect(ctx.app, 'erin');
    frank = await registerDirect(ctx.app, 'frank');
    grace = await registerDirect(ctx.app, 'grace');
    dave = await registerDirect(ctx.app, 'dave');
    couple1 = coupleIdOf(await makeCouple(ctx.app, alice, bob));
    couple2 = coupleIdOf(await makeCouple(ctx.app, carol, erin));
    await makeCouple(ctx.app, frank, grace);
    // 双向任一方向屏蔽：frank 屏蔽 grace
    const r = await req(ctx.app, 'POST', '/api/v1/blocks', { token: frank.token, body: { uid: grace.uid } });
    expect(r.status).toBe(201);

    const now = 1_700_000_100;
    const future = now + 3600;
    const past = now - 3600;
    const authors: Array<{ key: string; id: number; coupleId: number | null; wrongCouple: number; otherCouple: number }> = [
      { key: 'alice', id: userIdByUsername('alice'), coupleId: couple1, wrongCouple: couple2, otherCouple: couple2 },
      { key: 'bob', id: userIdByUsername('bob'), coupleId: couple1, wrongCouple: couple2, otherCouple: couple2 },
      { key: 'dave', id: userIdByUsername('dave'), coupleId: null, wrongCouple: couple1, otherCouple: couple1 },
      { key: 'carol', id: userIdByUsername('carol'), coupleId: couple2, wrongCouple: couple1, otherCouple: couple1 },
      { key: 'frank', id: userIdByUsername('frank'), coupleId: null, wrongCouple: couple1, otherCouple: couple1 },
      { key: 'grace', id: userIdByUsername('grace'), coupleId: null, wrongCouple: couple1, otherCouple: couple1 },
    ];
    for (const a of authors) {
      const k = (s: string) => `${a.key}-${s}`;
      insertEntry({ uid: k('pub'), author: a.id, visibility: 'public' });
      insertEntry({ uid: k('capPubLocked'), author: a.id, kind: 'capsule', visibility: 'public', lockedUntil: future });
      insertEntry({ uid: k('capPubOpen'), author: a.id, kind: 'capsule', visibility: 'public', lockedUntil: past });
      insertEntry({ uid: k('couple'), author: a.id, visibility: 'couple', coupleId: a.coupleId });
      insertEntry({ uid: k('coupleWrong'), author: a.id, visibility: 'couple', coupleId: a.wrongCouple });
      insertEntry({ uid: k('capCoupleLocked'), author: a.id, kind: 'capsule', visibility: 'couple', coupleId: a.coupleId, lockedUntil: future });
      insertEntry({ uid: k('capCoupleOpen'), author: a.id, kind: 'capsule', visibility: 'couple', coupleId: a.coupleId, lockedUntil: past });
      insertEntry({ uid: k('private'), author: a.id, visibility: 'private' });
      insertEntry({ uid: k('deleted'), author: a.id, visibility: 'public', deletedAt: now });
      insertEntry({ uid: k('archived'), author: a.id, visibility: 'public', state: 'archived' });
      insertEntry({ uid: k('registered'), author: a.id, visibility: 'registered' });
      insertEntry({ uid: k('friends'), author: a.id, visibility: 'friends' });
    }
    // 评论继承根条目
    insertEntry({ uid: 'c-on-couple', author: userIdByUsername('alice'), parentUid: 'alice-couple', kind: 'comment', visibility: 'private' });
    insertEntry({ uid: 'c-on-locked', author: userIdByUsername('alice'), parentUid: 'alice-capCoupleLocked', kind: 'comment', visibility: 'couple', coupleId: couple1 });
    insertEntry({ uid: 'c-on-deleted', author: userIdByUsername('alice'), parentUid: 'alice-deleted', kind: 'comment', visibility: 'public' });
    insertEntry({ uid: 'c-dangling', author: userIdByUsername('alice'), parentUid: 'nope', kind: 'comment', visibility: 'public' });
    insertEntry({ uid: 'c-deleted-self', author: userIdByUsername('bob'), parentUid: 'alice-couple', kind: 'comment', visibility: 'couple', coupleId: couple1, deletedAt: now });
    insertEntry({ uid: 'c-stranger-on-pub', author: userIdByUsername('dave'), parentUid: 'alice-pub', kind: 'comment', visibility: 'public' });
    // 根存在但字段为 NULL：必须取根的值（回退到评论自己的值会与 entryViewMode 分歧）
    insertEntry({ uid: 'alice-coupleNoId', author: userIdByUsername('alice'), visibility: 'couple', coupleId: null });
    insertEntry({ uid: 'c-on-coupleNoId', author: userIdByUsername('alice'), parentUid: 'alice-coupleNoId', kind: 'comment', visibility: 'couple', coupleId: couple1 });
    insertEntry({ uid: 'c-on-open-with-lock', author: userIdByUsername('alice'), parentUid: 'alice-capCoupleOpen', kind: 'comment', visibility: 'couple', coupleId: couple1, lockedUntil: future });
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('对 8 个查看者（含匿名）逐一比对 visible/full 集合，且覆盖三种 mode', async () => {
    const db = getDb();
    const all = db.prepare('SELECT * FROM entries ORDER BY id').all() as AccessEntry[];
    expect(all.length).toBeGreaterThan(60);
    const viewerIds = [null, alice, bob, carol, erin, frank, grace, dave].map((u) => (u ? userIdByUsername(u.username) : null));
    const seen = new Set<EntryViewMode>();
    for (const viewerId of viewerIds) {
      const scope = entryScope(db, viewerId, 1_700_000_100);
      const expectedMode = new Map<number, EntryViewMode>();
      for (const e of all) {
        const m = entryViewMode(db, viewerId, e, 1_700_000_100);
        expectedMode.set(e.id, m);
        seen.add(m);
      }
      const expectVisible = (wanted: 'visible' | 'full') =>
        all
          .filter((e) => {
            const m = expectedMode.get(e.id)!;
            return wanted === 'full' ? m === 'full' : m !== 'none';
          })
          .map((e) => e.uid);
      for (const [wanted, frag] of [
        ['visible', scope.visibleWhere('e')],
        ['full', scope.fullWhere('e')],
      ] as const) {
        const sqlRows = db.prepare(`SELECT e.* FROM entries e WHERE ${frag.sql} ORDER BY e.id`).all(...frag.params) as AccessEntry[];
        expect(sqlRows.map((r) => r.uid), `viewer=${viewerId} ${wanted}`).toEqual(expectVisible(wanted));
        expect(scope.filter(all, wanted).map((r) => r.uid), `filter viewer=${viewerId} ${wanted}`).toEqual(expectVisible(wanted));
      }
    }
    expect(seen.has('full')).toBe(true);
    expect(seen.has('envelope')).toBe(true);
    expect(seen.has('none')).toBe(true);
  });

  it('每条规则各有一个反例：屏蔽 / couple_id 归属 / 胶囊锁 / state 不在边界内', () => {
    const db = getDb();
    const graceId = userIdByUsername('grace');
    const frankId = userIdByUsername('frank');
    const scopeGrace = entryScope(db, graceId, 1_700_000_100);
    const row = (uid: string) => db.prepare('SELECT * FROM entries WHERE uid = ?').get(uid) as AccessEntry;
    // 屏蔽：被屏蔽的伴侣（frank）的公开条目不可见
    expect(scopeGrace.mode(row('frank-pub'))).toBe('none');
    // 自己仍可见
    expect(scopeGrace.mode(row('grace-pub'))).toBe('full');
    // couple_id 归属：alice 看不到 bob 标成另一对的 couple 条目
    const aliceId = userIdByUsername('alice');
    const scopeAlice = entryScope(db, aliceId, 1_700_000_100);
    expect(scopeAlice.mode(row('bob-couple'))).toBe('full');
    expect(scopeAlice.mode(row('bob-coupleWrong'))).toBe('none');
    // 锁定的情侣胶囊：伴侣拿到信封，陌生人 none，作者 full
    const scopeBob = entryScope(db, userIdByUsername('bob'), 1_700_000_100);
    expect(scopeBob.mode(row('alice-capCoupleLocked'))).toBe('envelope');
    expect(scopeGrace.mode(row('alice-capCoupleLocked'))).toBe('none');
    expect(scopeAlice.mode(row('alice-capCoupleLocked'))).toBe('full');
    // state 是生命周期，不归 seam：archived 的公开条目仍然 visible/full
    expect(scopeAlice.mode(row('bob-archived'))).toBe('full');
    // 评论解析根：挂在锁定胶囊下的评论对伴侣也是信封
    expect(scopeBob.mode(row('c-on-locked'))).toBe('envelope');
    // 删除根下的评论：none
    expect(scopeAlice.mode(row('c-on-deleted'))).toBe('none');
  });
});

describe('读接口不再绕过 entryScope', () => {
  let ctx: TestCtx;
  let a: TestUser;
  let b: TestUser;

  beforeAll(async () => {
    ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
    a = await setupAdmin(ctx.app, 'alice');
    b = await registerDirect(ctx.app, 'bob');
    await makeCouple(ctx.app, a, b);
  });
  afterEach(() => {
    resetClock();
  });
  afterAll(async () => {
    await ctx.close();
  });

  /** 今天往前某年同月同日的时间戳（拿来打 on-this-day）。 */
  function sameDayLastYear(): number {
    const today = dayKey(nowSec());
    let t = nowSec() - 365 * 86400;
    if (dayKey(t).slice(5) !== today.slice(5)) t = nowSec() - 366 * 86400;
    return t;
  }

  async function block(u: TestUser, target: TestUser): Promise<void> {
    expect((await req(ctx.app, 'POST', '/api/v1/blocks', { token: u.token, body: { uid: target.uid } })).status).toBe(201);
  }
  async function unblock(u: TestUser, target: TestUser): Promise<void> {
    expect((await req(ctx.app, 'DELETE', `/api/v1/blocks/${target.uid}`, { token: u.token })).status).toBe(200);
  }

  it('on-this-day：屏蔽期间不含对方的情侣条目（含胶囊），解除后恢复', async () => {
    const old = sameDayLastYear();
    const memo = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { content: 'B 的那年今日情侣', visibility: 'couple' },
    });
    expect(memo.status).toBe(201);
    const capsule = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { kind: 'capsule', content: 'B 的胶囊正文', visibility: 'couple', locked_until: nowSec() + 3600 },
    });
    expect(capsule.status).toBe(201);
    const own = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { content: 'A 自己的那年今日', visibility: 'couple' },
    });
    const db = getDb();
    for (const uid of [memo.body.data.uid as string, capsule.body.data.uid as string, own.body.data.uid as string]) {
      db.prepare('UPDATE entries SET occurred_at = ? WHERE uid = ?').run(old, uid);
    }

    await block(a, b);
    const blockedBody = (await req(ctx.app, 'GET', '/api/v1/on-this-day', { token: a.token })).body;
    const blockedJson = JSON.stringify(blockedBody);
    expect(blockedJson).toContain('A 自己的那年今日');
    expect(blockedJson).not.toContain('B 的那年今日情侣');
    expect(blockedJson).not.toContain('B 的胶囊正文');

    await unblock(a, b);
    const openJson = JSON.stringify((await req(ctx.app, 'GET', '/api/v1/on-this-day', { token: a.token })).body);
    expect(openJson).toContain('A 自己的那年今日');
    expect(openJson).toContain('B 的那年今日情侣');
    expect(openJson).not.toContain('B 的胶囊正文');
  });

  it('today.partner_latest：锁定胶囊不算，屏蔽期整个为 null', async () => {
    const memo = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { content: '伴侣最新可解锁的 memo', visibility: 'couple' },
    });
    expect(memo.status).toBe(201);
    const t0 = nowSec();
    getDb().prepare('UPDATE entries SET occurred_at = ? WHERE uid = ?').run(t0, memo.body.data.uid);
    const capsule = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { kind: 'capsule', content: '不该成为 partner_latest 的胶囊', visibility: 'couple', locked_until: t0 + 86400 },
    });
    expect(capsule.status).toBe(201);
    getDb().prepare('UPDATE entries SET occurred_at = ? WHERE uid = ?').run(t0 + 100, capsule.body.data.uid);

    await block(a, b);
    const blocked = (await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data;
    expect(blocked.partner_latest).toBeNull();

    await unblock(a, b);
    const open = (await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data;
    expect(open.partner_latest.content).toBe('伴侣最新可解锁的 memo');
  });

  it('random：屏蔽期间只会抽到自己的内容', async () => {
    await block(a, b);
    const ownContents = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const r = await req(ctx.app, 'POST', '/api/v1/entries', {
        token: a.token,
        body: { content: `A 自己的随机池 ${i}`, visibility: 'couple' },
      });
      ownContents.add(r.body.data.content as string);
    }
    for (let i = 0; i < 30; i++) {
      await req(ctx.app, 'POST', '/api/v1/entries', {
        token: b.token,
        body: { content: `B 不该抽到的 ${i}`, visibility: 'couple' },
      });
    }
    for (let i = 0; i < 15; i++) {
      const r = await req(ctx.app, 'GET', '/api/v1/entries/random', { token: a.token });
      const entry = r.body.data.entry as { content?: string } | null;
      expect(entry).not.toBeNull();
      expect(entry!.author_uid).toBe(a.uid);
      expect(entry!.content!.startsWith('B 不该抽到的')).toBe(false);
    }
    await unblock(a, b);
  });

  it('search：不返回评论与归档条目，也不返回被屏蔽伴侣的条目', async () => {
    const key = '跨越搜索关键字';
    const root = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { content: `A 的 ${key}`, visibility: 'couple' },
    });
    expect(root.status).toBe(201);
    const c = await req(ctx.app, 'POST', `/api/v1/entries/${root.body.data.uid}/comments`, {
      token: b.token,
      body: { content: `评论里也有 ${key}` },
    });
    expect(c.status).toBe(201);
    const archived = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { content: `归档但含 ${key}`, visibility: 'private' },
    });
    getDb().prepare("UPDATE entries SET state = 'archived' WHERE uid = ?").run(archived.body.data.uid);

    const mine = (await req(ctx.app, 'GET', `/api/v1/search?q=${encodeURIComponent(key)}`, { token: a.token })).body.data
      .items as Array<{ uid: string; kind: string; content: string }>;
    expect(mine.some((e) => e.uid === root.body.data.uid)).toBe(true);
    expect(mine.some((e) => e.uid === archived.body.data.uid)).toBe(false);
    expect(mine.every((e) => e.kind !== 'comment')).toBe(true);
    expect(mine.some((e) => e.content.includes('评论里也有'))).toBe(false);

    // 匿名看不到情侣级；陌生人看不到；伴侣被屏蔽后也看不到
    const dave = await registerDirect(ctx.app, 'dave');
    const anon = (await req(ctx.app, 'GET', `/api/v1/search?q=${encodeURIComponent(key)}`)).body.data.items as unknown[];
    expect(anon).toHaveLength(0);
    const stranger = (await req(ctx.app, 'GET', `/api/v1/search?q=${encodeURIComponent(key)}`, { token: dave.token })).body.data
      .items as Array<{ uid: string }>;
    expect(stranger.some((e) => e.uid === root.body.data.uid)).toBe(false);
    await block(a, b);
    const partnerBlocked = (await req(ctx.app, 'GET', `/api/v1/search?q=${encodeURIComponent(key)}`, { token: b.token })).body.data
      .items as Array<{ uid: string }>;
    expect(partnerBlocked.some((e) => e.uid === root.body.data.uid)).toBe(false);
    await unblock(a, b);
    const partnerOpen = (await req(ctx.app, 'GET', `/api/v1/search?q=${encodeURIComponent(key)}`, { token: b.token })).body.data
      .items as Array<{ uid: string }>;
    expect(partnerOpen.some((e) => e.uid === root.body.data.uid)).toBe(true);
  });

  it('today.recorded_days 不计入归档条目', async () => {
    const before = (await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data.recorded_days as number;
    const r = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { content: '归档日', visibility: 'private' },
    });
    // 把它挪到一个历史上没记录过的日子，避免今天已经被别的用例计入
    getDb().prepare('UPDATE entries SET occurred_at = ? WHERE uid = ?').run(Date.UTC(2001, 1, 3, 4, 0, 0) / 1000, r.body.data.uid);
    expect((await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data.recorded_days).toBe(before + 1);
    getDb().prepare("UPDATE entries SET state = 'archived' WHERE uid = ?").run(r.body.data.uid);
    expect((await req(ctx.app, 'GET', '/api/v1/today', { token: a.token })).body.data.recorded_days).toBe(before);
  });

  it('主页 stats.entries：陌生人/匿名不把锁定胶囊算进去，作者自己算', async () => {
    const r = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: a.token,
      body: { content: '公开但锁定的胶囊', visibility: 'public' },
    });
    getDb().prepare("UPDATE entries SET kind = 'capsule', locked_until = ? WHERE uid = ?").run(nowSec() + 3600, r.body.data.uid);

    const erin = await registerDirect(ctx.app, 'erin');
    const strangerStats = (await req(ctx.app, 'GET', '/api/v1/users/alice', { token: erin.token })).body.data.stats.entries as number;
    expect(strangerStats).toBe(0);
    const selfStats = (await req(ctx.app, 'GET', '/api/v1/users/alice', { token: a.token })).body.data.stats.entries as number;
    expect(selfStats).toBeGreaterThan(0);
    // 解锁后陌生人可见
    getDb().prepare('UPDATE entries SET locked_until = ? WHERE uid = ?').run(nowSec() - 1, r.body.data.uid);
    expect((await req(ctx.app, 'GET', '/api/v1/users/alice', { token: erin.token })).body.data.stats.entries).toBe(1);
  });

  it('sync/changes：被屏蔽的伴侣不再下发变更，解除后恢复', async () => {
    const db = getDb();
    const state = (await req(ctx.app, 'GET', '/api/v1/sync/state', { token: a.token })).body.data as { rev: number };
    const sinceNow = (db.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM change_log').get() as { m: number }).m;
    void state;

    const created = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { content: 'sync 的情侣内容', visibility: 'couple' },
    });
    expect(created.status).toBe(201);

    const fetchChanges = async (since: number) => {
      const s = (await req(ctx.app, 'GET', '/api/v1/sync/state', { token: a.token })).body.data as { rev: number };
      const r = await req(ctx.app, 'GET', `/api/v1/sync/changes?since=${since}&rev=${s.rev}`, { token: a.token });
      return r.body.data as { reset: boolean; changes: Array<{ entity_uid: string; author_id: number | null }> };
    };

    const before = await fetchChanges(sinceNow);
    expect(before.reset).toBe(false);
    expect(before.changes.some((c) => c.entity_uid === created.body.data.uid)).toBe(true);

    await block(a, b);
    const sinceBlocked = (db.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM change_log').get() as { m: number }).m;
    const next = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { content: '屏蔽后不该同步', visibility: 'couple' },
    });
    expect(next.status).toBe(201);
    const blocked = await fetchChanges(sinceBlocked);
    expect(blocked.changes.some((c) => c.entity_uid === next.body.data.uid)).toBe(false);

    await unblock(a, b);
    const sinceOpen = (db.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM change_log').get() as { m: number }).m;
    const after = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { content: '解除后应该同步', visibility: 'couple' },
    });
    expect(after.status).toBe(201);
    const open = await fetchChanges(sinceOpen);
    expect(open.changes.some((c) => c.entity_uid === after.body.data.uid)).toBe(true);
  });
});

describe('通知不再绕过 entryScope', () => {
  let ctx: TestCtx;
  let a: TestUser;
  let b: TestUser;
  const sent: PushMessage[] = [];
  const flush = () => new Promise((r) => setTimeout(r, 20));

  beforeAll(async () => {
    setNotifySender(async (m) => {
      sent.push(m);
    });
    ctx = await makeApp({ ALLOW_REGISTRATION: 'open' });
    a = await setupAdmin(ctx.app, 'alice');
    b = await registerDirect(ctx.app, 'bob');
    await makeCouple(ctx.app, a, b);
  });
  afterEach(() => {
    sent.length = 0;
  });
  afterAll(async () => {
    setNotifySender(null);
    await ctx.close();
  });

  it('被屏蔽后，伴侣发情侣内容不推给屏蔽方', async () => {
    const blocked = await req(ctx.app, 'POST', '/api/v1/blocks', { token: a.token, body: { uid: b.uid } });
    expect(blocked.status).toBe(201);
    const r = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { content: '屏蔽期写的情侣内容', visibility: 'couple' },
    });
    expect(r.status).toBe(201);
    await flush();
    expect(sent).toHaveLength(0);

    await req(ctx.app, 'DELETE', `/api/v1/blocks/${b.uid}`, { token: a.token });
    const r2 = await req(ctx.app, 'POST', '/api/v1/entries', {
      token: b.token,
      body: { content: '解除屏蔽后的情侣内容', visibility: 'couple' },
    });
    expect(r2.status).toBe(201);
    await flush();
    expect(sent).toHaveLength(1);
  });
});
