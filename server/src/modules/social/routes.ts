import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireUserId, viewerOf } from '../../kernel/http.js';
import { AppError } from '../../kernel/errors.js';
import { toPublicUser } from '../../kernel/users.js';
import * as svc from './service.js';
import { listUserEntries } from '../entries/service.js';
import { viewerRank } from '../../kernel/access/index.js';
import { entryScope } from '../../kernel/access/scope.js';
import { nowSec } from '../../kernel/clock.js';
import { getDb } from '../../kernel/db/index.js';

const targetSchema = z.object({ username: z.string().min(1).max(64) });
const uidSchema = z.object({ uid: z.string().min(1).max(32) });
const acceptSchema = z.object({ start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
const startDateSchema = z.object({ start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD') });

export async function socialRoutes(app: FastifyInstance): Promise<void> {
  // ── 情侣绑定 ─────────────────────────────────────
  app.get('/api/v1/couple', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.getCoupleState(userId));
  });

  app.post('/api/v1/couple/requests', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(targetSchema, req.body);
    return ok(reply, svc.requestCouple(userId, body.username), 201);
  });

  app.post('/api/v1/couple/requests/:uid/accept', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(acceptSchema, req.body ?? {});
    return ok(reply, svc.acceptCouple(userId, (req.params as { uid: string }).uid, body.start_date));
  });

  app.post('/api/v1/couple/requests/:uid/decline', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.declineCouple(userId, (req.params as { uid: string }).uid));
  });

  app.post('/api/v1/couple/:uid/unbind-request', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.requestUnbind(userId, (req.params as { uid: string }).uid));
  });

  app.post('/api/v1/couple/:uid/unbind-confirm', async (req, reply) => {
    const userId = requireUserId(req);
    const body = (req.body ?? {}) as { downgrade_mine?: unknown };
    return ok(reply, svc.confirmUnbind(userId, (req.params as { uid: string }).uid, body.downgrade_mine === true));
  });

  app.post('/api/v1/couple/:uid/downgrade', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.downgradePastCouple(userId, (req.params as { uid: string }).uid));
  });

  app.post('/api/v1/couple/:uid/unbind-withdraw', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.withdrawUnbind(userId, (req.params as { uid: string }).uid));
  });

  app.patch('/api/v1/couple/start-date', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(startDateSchema, req.body);
    return ok(reply, svc.updateCoupleStartDate(userId, body.start_date));
  });

  // ── 屏蔽 ────────────────────────────────────────
  app.get('/api/v1/blocks', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.listBlocks(userId));
  });

  app.post('/api/v1/blocks', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(uidSchema, req.body);
    return ok(reply, svc.blockUser(userId, body.uid), 201);
  });

  app.delete('/api/v1/blocks/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.unblockUser(userId, (req.params as { uid: string }).uid));
  });

  // ── 用户搜索与主页 ───────────────────────────────
  app.get('/api/v1/users/search', async (req, reply) => {
    const viewerId = requireUserId(req); // 不对匿名开放，防用户枚举
    const q = String((req.query as { q?: string }).q ?? '').trim();
    if (q.length < 1) return ok(reply, []);
    return ok(reply, svc.searchUsers(viewerId, q.slice(0, 40)));
  });

  app.get('/api/v1/users/:username', async (req, reply) => {
    const viewerId = requireUserId(req);
    const username = (req.params as { username: string }).username;
    const db = getDb();
    const target = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as
      | Parameters<typeof toPublicUser>[0]
      | undefined;
    if (!target || target.status !== 'active') throw new AppError('NOT_FOUND', '用户不存在');
    const ctx = svc.userProfileContext(viewerId, target.uid);
    if (ctx.blocked) {
      // 被屏蔽（无论方向）：只给最小信息，不给关系细节
      return ok(reply, {
        user: toPublicUser(ctx.target, false),
        relation: 'blocked',
        rank: -1,
        couple_start_date: null,
        stats: { entries: 0 },
        entries: [],
        next_cursor: null,
      });
    }
    const params = req.query as { cursor?: string; limit?: number };
    const list = listUserEntries(viewerId, ctx.target.id, { cursor: params.cursor ?? null, limit: params.limit });
    const couple = db
      .prepare(`SELECT start_date FROM couples WHERE status='active' AND ((user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?))`)
      .get(ctx.target.id, viewerId ?? -1, viewerId ?? -1, ctx.target.id) as { start_date: string | null } | undefined;
    // 对外只计 viewer 可全文读的（经 kernel/access 的 entryScope）
    const scope = entryScope(db, viewerId, nowSec());
    const full = scope.fullWhere('e');
    const count = db
      .prepare(
        `SELECT COUNT(*) AS n FROM entries e
          WHERE e.author_id = ? AND e.kind != 'comment' AND e.state = 'normal' AND ${full.sql}`,
      )
      .get(ctx.target.id, ...full.params) as { n: number };
    return ok(reply, {
      user: toPublicUser(ctx.target, ctx.isSelf),
      relation: ctx.relation,
      rank: viewerRank(db, viewerId, ctx.target.id),
      couple_start_date: ctx.relation === 'couple' ? couple?.start_date ?? null : null,
      stats: { entries: count.n },
      entries: list.items,
      next_cursor: list.next_cursor,
    });
  });
}
