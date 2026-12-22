/**
 * 集合式可见性范围（entryScope）—— `entryViewMode` 的 SQL 形态。
 *
 * `entryViewMode` 是逐行权威实现；`visibleWhere` / `fullWhere` 把同一份规则编译成
 * SQL 谓词，让聚合、计数、分页在 LIMIT 之前就完成可见性过滤。两者必须保持等价，
 * 由 `tests/access-scope.test.ts` 的交叉表钉死。
 *
 * 边界 = `entryViewMode` 的边界：只负责可见性（屏蔽、三档可见性、couple_id 归属、
 * 锁定胶囊、评论解析根条目）；`state`、`kind` 等生命周期过滤留在调用点。
 *
 * 一次 `entryScope(conn, viewerId, now)` 预计算查看者的活动情侣与屏蔽列表，
 * 可在一个请求内多次复用。
 */
import type { Db } from '../db/index.js';
import { activeCoupleOf, entryViewMode, isBlockedEitherWay, type AccessEntry, type EntryViewMode } from './index.js';

export type SqlParam = string | number | null;

export interface SqlFragment {
  sql: string;
  params: SqlParam[];
}

export interface EntryScope {
  readonly viewerId: number | null;
  /** 有效活动情侣（被屏蔽的伴侣不算）。 */
  readonly coupleId: number | null;
  visibleWhere(alias?: string): SqlFragment;
  fullWhere(alias?: string): SqlFragment;
  /** 逐行权威判定（评论会解析到根条目）。 */
  mode(entry: AccessEntry): EntryViewMode;
  filter<T extends AccessEntry>(rows: T[], mode?: 'visible' | 'full'): T[];
}

interface Frag {
  sql: string;
  params: SqlParam[];
}

const lit = (sql: string): Frag => ({ sql, params: [] });
const bind = (sql: string, ...params: SqlParam[]): Frag => ({ sql, params });
const cat = (...parts: Frag[]): Frag => ({ sql: parts.map((p) => p.sql).join(''), params: parts.flatMap((p) => p.params) });

export function entryScope(conn: Db, viewerId: number | null, now: number): EntryScope {
  const couple = viewerId !== null ? activeCoupleOf(conn, viewerId) : null;
  const partnerId = couple?.partner_id ?? null;
  // 屏蔽不改变 couples.status：被屏蔽的伴侣不再算情侣等级
  const blockedPartner = viewerId !== null && partnerId !== null && isBlockedEitherWay(conn, viewerId, partnerId);
  const coupleId = couple && !blockedPartner ? couple.id : null;
  const blockedIds: number[] =
    viewerId === null
      ? []
      : (
          conn
            .prepare(
              `SELECT CASE WHEN blocker_id = ? THEN blocked_id ELSE blocker_id END AS id
                 FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?`,
            )
            .all(viewerId, viewerId, viewerId) as Array<{ id: number }>
        ).map((r) => r.id);

  return {
    viewerId,
    coupleId,

    visibleWhere(alias = 'e'): SqlFragment {
      return compile(alias, 'visible');
    },

    fullWhere(alias = 'e'): SqlFragment {
      return compile(alias, 'full');
    },

    mode(entry: AccessEntry): EntryViewMode {
      return entryViewMode(conn, viewerId, entry, now);
    },

    filter<T extends AccessEntry>(rows: T[], mode: 'visible' | 'full' = 'visible'): T[] {
      return rows.filter((r) => {
        const m = entryViewMode(conn, viewerId, r, now);
        return mode === 'full' ? m === 'full' : m !== 'none';
      });
    },
  };

  function compile(alias: string, wanted: 'visible' | 'full'): SqlFragment {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error(`[entryScope] invalid table alias: ${alias}`);
    // 评论继承根条目的可见性 / 胶囊状态；顶层条目走 CASE 的 THEN 分支，不会触发子查询。
    // 根条目存在时一律取根的值（即使为 NULL），只有父级悬空才回退到评论自己——与 entryViewMode 的 resolveRoot 一致。
    const rootExists = `EXISTS (SELECT 1 FROM entries r WHERE r.uid = ${alias}.parent_uid AND r.parent_uid IS NULL)`;
    const rootCol = (name: string): string =>
      `(SELECT r.${name} FROM entries r WHERE r.uid = ${alias}.parent_uid AND r.parent_uid IS NULL)`;
    const field = (name: string): string =>
      `(CASE WHEN ${alias}.parent_uid IS NULL THEN ${alias}.${name}` +
      ` WHEN ${rootExists} THEN ${rootCol(name)}` +
      ` ELSE ${alias}.${name} END)`;

    // 评论自身被删、或根被删都要挡掉；父级悬空时 entryViewMode 的根回退到评论自己
    const rootDeleted =
      `(CASE WHEN ${alias}.parent_uid IS NULL THEN ${alias}.deleted_at` +
      ` WHEN ${rootExists} THEN ${rootCol('deleted_at')}` +
      ` ELSE ${alias}.deleted_at END)`;
    const fDeleted = lit(`${alias}.deleted_at IS NULL AND ${rootDeleted} IS NULL`);
    const selfAuthor: Frag = viewerId === null ? lit('0') : bind(`(${alias}.author_id = ?)`, viewerId);
    const entryAuthorActive = lit(`EXISTS (SELECT 1 FROM users u WHERE u.id = ${alias}.author_id AND u.status = 'active')`);
    const rootAuthorActive = lit(`EXISTS (SELECT 1 FROM users u WHERE u.id = ${field('author_id')} AND u.status = 'active')`);
    const entryAuthorOk: Frag = cat(lit('('), selfAuthor, lit(' OR '), entryAuthorActive, lit(')'));
    const self: Frag = viewerId === null ? lit('0') : cat(bind(`(${field('author_id')} = ?)`, viewerId), lit(' AND '), entryAuthorOk);
    const loggedIn: Frag = viewerId === null ? lit('0') : lit('1');
    const notBlocked: Frag = blockedIds.length
      ? bind(`(${field('author_id')} NOT IN (${blockedIds.map(() => '?').join(',')}))`, ...blockedIds)
      : lit('1');
    const partnerField: Frag =
      coupleId === null || partnerId === null ? lit('0') : bind(`(${field('author_id')} = ?)`, partnerId);
    // 情侣级还必须属于「这段关系」发布时的 couple_id；胶囊锁的「情侣只看信封」只看是不是当前伴侣
    const rank3: Frag =
      coupleId === null || partnerId === null
        ? lit('0')
        : cat(partnerField, bind(` AND (${field('couple_id')} = ?)`, coupleId));
    const visOk = cat(
      lit(`((${field('visibility')} <> 'couple' AND ${field('visibility')} <> 'private') OR (${field('visibility')} = 'couple' AND `),
      rank3,
      lit('))'),
    );
    const capsuleLocked = bind(
      `(${field('kind')} = 'capsule' AND ${field('locked_until')} IS NOT NULL AND ${field('locked_until')} > ?)`,
      now,
    );

    const base = cat(loggedIn, lit(' AND '), rootAuthorActive, lit(' AND '), entryAuthorOk, lit(' AND '), notBlocked, lit(' AND '), visOk);
    const nonAuthor: Frag =
      wanted === 'full'
        ? cat(lit('('), base, lit(' AND NOT '), capsuleLocked, lit(')'))
        : cat(lit('('), base, lit(' AND (NOT '), capsuleLocked, lit(' OR '), partnerField, lit('))'));

    return cat(fDeleted, lit(' AND ('), self, lit(' OR '), nonAuthor, lit(')'));
  }
}
