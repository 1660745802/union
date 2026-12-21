import { getDb, type Db } from './db/index.js';
import { nowMs } from './clock.js';

export type ChangeEntity =
  | 'entry'
  | 'reaction'
  | 'event'
  | 'wish'
  | 'question'
  | 'attachment'
  | 'miniapp'
  | 'profile'
  | 'couple';

export interface ChangeInput {
  entity: ChangeEntity;
  entityUid: string;
  op: 'upsert' | 'delete';
  authorId?: number | null;
  coupleId?: number | null;
  visibility?: string | null;
  actorId?: number | null;
}

/** 追加一行同步变更流（必须在业务写入的同一事务内调用）。 */
export function recordChange(input: ChangeInput, conn: Db = getDb()): number {
  const res = conn
    .prepare(
      `INSERT INTO change_log (entity, entity_uid, op, author_id, couple_id, visibility, actor_id, changed_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.entity,
      input.entityUid,
      input.op,
      input.authorId ?? null,
      input.coupleId ?? null,
      input.visibility ?? null,
      input.actorId ?? null,
      nowMs(),
    );
  return Number(res.lastInsertRowid);
}

/** 可见性图版本 +1（绑定/解绑/好友/屏蔽/可见性变化/停用启用）。返回新 rev。 */
export function bumpRev(conn: Db = getDb()): number {
  conn.prepare('UPDATE sync_meta SET rev = rev + 1 WHERE id = 1').run();
  const row = conn.prepare('SELECT rev FROM sync_meta WHERE id = 1').get() as { rev: number } | undefined;
  return row?.rev ?? 1;
}

export function currentRev(conn: Db = getDb()): number {
  const row = conn.prepare('SELECT rev FROM sync_meta WHERE id = 1').get() as { rev: number } | undefined;
  return row?.rev ?? 1;
}
