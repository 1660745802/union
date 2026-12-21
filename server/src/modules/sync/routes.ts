import type { FastifyInstance } from 'fastify';
import { ok, requireUserId } from '../../kernel/http.js';
import { getDb } from '../../kernel/db/index.js';
import { currentRev } from '../../kernel/sync.js';
import { activeCoupleOf, isBlockedEitherWay } from '../../kernel/access/index.js';

interface ChangeRow {
  seq: number;
  entity: string;
  entity_uid: string;
  op: string;
  author_id: number | null;
  couple_id: number | null;
  visibility: string | null;
  actor_id: number | null;
  changed_at_ms: number;
}

/**
 * 同步接口：
 *  - GET /sync/changes?since=<seq>&rev=<rev>：返回 change_log 增量；rev 不一致时要求客户端走快照。
 *  - GET /sync/snapshot：返回我自己（及伴侣/好友关系）的当前数据快照首页。
 * 撤销对齐（可见性/关系变化）与客户端 pending_ops 幂等在客户端侧配合完成。
 */
export async function syncRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/sync/state', async (req, reply) => {
    requireUserId(req);
    const db = getDb();
    const maxSeq = (db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM change_log').get() as { m: number }).m;
    return ok(reply, { rev: currentRev(db), latest_seq: maxSeq });
  });

  app.get('/api/v1/sync/changes', async (req, reply) => {
    const userId = requireUserId(req);
    const db = getDb();
    const q = req.query as { since?: string; rev?: string; limit?: string };
    const sinceRaw = Number(q.since ?? 0);
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
    const clientRev = q.rev !== undefined && q.rev !== '' ? Number(q.rev) : null;
    const serverRev = currentRev(db);
    if (clientRev !== null && clientRev !== serverRev) {
      return ok(reply, { reset: true, rev: serverRev, snapshot_url: '/api/v1/sync/snapshot' });
    }
    const limit = Math.min(Math.max(Number(q.limit ?? 200) || 200, 1), 500);
    const rawCouple = activeCoupleOf(db, userId);
    // 被屏蔽的伴侣不再算情侣：否则 rev 对齐后重置的快照仍会继续下发对方的变更
    const couple = rawCouple && !isBlockedEitherWay(db, userId, rawCouple.partner_id) ? rawCouple : null;
    // 只取 limit 行"原始"变更；游标按扫描到的最后一行推进（否则整页被过滤时会停滞）
    const rows = db
      .prepare(
        `SELECT seq, entity, entity_uid, op, author_id, couple_id, visibility, actor_id, changed_at_ms
           FROM change_log WHERE seq > ? ORDER BY seq ASC LIMIT ?`,
      )
      .all(since, limit) as ChangeRow[];
    const relevant = (r: ChangeRow): boolean => {
      if (r.author_id === userId || r.actor_id === userId) return true;
      if (r.visibility === 'couple') return couple !== null && r.couple_id !== null && r.couple_id === couple.id;
      if (r.author_id !== null && couple !== null && r.author_id === couple.partner_id) {
        // 伴侣的公开内容（private 不会走到这里，作者本人已在上一条命中）
        return r.visibility === 'public' || r.visibility === null;
      }
      return false; // 陌生人的 public 不进同步流，由广场在线拉取
    };
    const filtered = rows.filter(relevant);
    const lastScanned = rows[rows.length - 1];
    return ok(reply, {
      reset: false,
      rev: serverRev,
      changes: filtered,
      next_since: lastScanned ? lastScanned.seq : since,
      has_more: rows.length === limit,
      scanned: rows.length,
    });
  });

  app.get('/api/v1/sync/snapshot', async (req, reply) => {
    const userId = requireUserId(req);
    const db = getDb();
    const user = db.prepare('SELECT uid, username, nickname, avatar_attachment_uid, bio, default_visibility, role FROM users WHERE id = ?').get(userId);
    const myEntries = db
      .prepare(
        `SELECT uid, kind, visibility, state, occurred_at, updated_at_ms FROM entries
          WHERE author_id = ? AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 500`,
      )
      .all(userId);
    const rawCouple = activeCoupleOf(db, userId);
    // 与 /sync/changes 一致：被屏蔽的伴侣不算情侣
    const couple = rawCouple && !isBlockedEitherWay(db, userId, rawCouple.partner_id) ? rawCouple : null;
    return ok(reply, {
      rev: currentRev(db),
      user,
      couple: couple ? { id: couple.id, partner_id: couple.partner_id } : null,
      entries: myEntries,
      full_resync_required: true,
    });
  });
}
