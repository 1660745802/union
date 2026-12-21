import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireUserId, viewerOf } from '../../kernel/http.js';
import { VISIBILITIES, normalizeVisibility } from '../../kernel/access/index.js';
import * as svc from './service.js';
import { importOldPhotos } from './photo-import.js';
import { onPartnerContent } from '../notify/service.js';

// 旧客户端可能还在发 registered / friends，一律按 public 收下
const vis = z.preprocess(normalizeVisibility, z.enum(VISIBILITIES));
const kind = z.enum(['memo', 'capsule', 'plan']); // question/wish_done/milestone 只允许服务端内部创建
const location = z
  .object({ name: z.string().max(120).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() })
  .nullable();

const createSchema = z.object({
  kind: kind.default('memo'),
  title: z.string().max(200).optional(),
  // 允许"纯图"：content 可为空，但必须有附件（service 校验）
  content: z.string().max(50000).default(''),
  occurred_at: z.number().int().positive().optional(),
  visibility: vis.optional(),
  state: z.enum(['normal', 'archived']).optional(),
  pinned: z.boolean().optional(),
  locked_until: z.number().int().positive().nullable().optional(),
  location: location.optional(),
  mood: z.string().max(24).nullable().optional(),
  refs: z.record(z.unknown()).nullable().optional(),
  parent_uid: z.string().max(32).nullable().optional(),
  client_id: z.string().max(64).nullable().optional(),
  attachment_uids: z.array(z.string().max(32)).max(20).optional(),
  is_plan: z.boolean().optional(),
});

const patchSchema = z.object({
  title: z.string().max(200).optional(),
  content: z.string().min(1).max(50000).optional(),
  occurred_at: z.number().int().positive().optional(),
  visibility: vis.optional(),
  state: z.enum(['normal', 'archived']).optional(),
  pinned: z.boolean().optional(),
  locked_until: z.number().int().positive().nullable().optional(),
  location: location.optional(),
  mood: z.string().max(24).nullable().optional(),
  refs: z.record(z.unknown()).nullable().optional(),
});

const photoImportSchema = z.object({
  items: z
    .array(z.object({ attachment_uid: z.string().min(1).max(64), captured_at: z.number().int().positive().nullable().optional() }))
    .min(1)
    .max(200),
  visibility: z.enum(['couple', 'private']).optional(),
  tz_offset_minutes: z.number().int().min(-840).max(840).optional(),
});

const commentSchema = z.object({
  content: z.string().min(1).max(5000),
  parent_uid: z.string().max(32).optional(),
  client_id: z.string().max(64).nullable().optional(),
});

const reactionSchema = z.object({ stamp: z.string().min(1).max(24) });
const pinSchema = z.object({ pinned: z.boolean() });

function listParams(q: Record<string, unknown>) {
  const num = (v: unknown) => (v === undefined || v === '' ? null : Number(v));
  return {
    cursor: typeof q.cursor === 'string' ? q.cursor : null,
    limit: q.limit ? Number(q.limit) : undefined,
    kind: typeof q.kind === 'string' && q.kind ? q.kind : null,
    tag: typeof q.tag === 'string' && q.tag ? q.tag : null,
    from: num(q.from),
    to: num(q.to),
    q: typeof q.q === 'string' && q.q ? q.q : null,
  };
}

export async function entriesRoutes(app: FastifyInstance): Promise<void> {
  // 并集时间轴（需登录）
  app.get('/api/v1/timeline', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.listTimeline(userId, listParams(req.query as Record<string, unknown>)));
  });

  // 我的 / 我们的（含归档）
  app.get('/api/v1/entries', async (req, reply) => {
    const userId = requireUserId(req);
    const q = req.query as Record<string, unknown>;
    const scope = q.scope === 'couple' ? 'couple' : 'me';
    return ok(reply, svc.listEntries(userId, scope, listParams(q)));
  });

  // 首页信息流：scope=me 只属于我，scope=couple 我们，其余（含缺省）= 广场。
  // 与 GET /entries 的 me/couple 口径相同。
  app.get('/api/v1/feed', async (req, reply) => {
    const userId = requireUserId(req);
    const q = req.query as Record<string, unknown>;
    const params = listParams(q);
    const scope = typeof q.scope === 'string' ? q.scope : '';
    if (scope === 'me' || scope === 'couple') return ok(reply, svc.listEntries(userId, scope, params));
    return ok(reply, svc.listSquare(userId, params));
  });

  // 回收站（我的软删除条目）
  app.get('/api/v1/trash', async (req, reply) => {
    const userId = requireUserId(req);
    const q = req.query as Record<string, unknown>;
    const params = listParams(q);
    return ok(reply, svc.listTrash(userId, { ...params, from: params.from ?? (q.before ? Number(q.before) : null) }));
  });

  app.post('/api/v1/entries/:uid/restore', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.restoreEntry(userId, (req.params as { uid: string }).uid));
  });

  app.delete('/api/v1/trash/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.purgeEntry(userId, (req.params as { uid: string }).uid));
  });

  app.get('/api/v1/search', async (req, reply) => {
    const viewerId = viewerOf(req);
    const q = String((req.query as { q?: string }).q ?? '').trim();
    return ok(reply, svc.searchEntries(viewerId, q.slice(0, 80), { ...listParams(req.query as Record<string, unknown>), limit: 30 }));
  });

  app.get('/api/v1/entries/:uid', async (req, reply) => {
    const viewerId = viewerOf(req);
    return ok(reply, svc.getEntry(viewerId, (req.params as { uid: string }).uid));
  });

  app.post('/api/v1/entries', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(createSchema, req.body);
    const { attachment_uids: attachmentUids, ...input } = body;
    const replay = svc.clientIdUsed(userId, (input as svc.CreateInput).client_id);
    const entry = svc.createEntry(userId, { ...(input as svc.CreateInput), attachment_uids: attachmentUids ?? [] });
    let result = entry;
    if (attachmentUids?.length) {
      const { attachToEntry } = await import('../media/service.js');
      attachToEntry(userId, entry.uid, attachmentUids);
      result = svc.getEntry(userId, entry.uid);
    }
    // client_id 重放返回的是已有条目，不重复通知
    if (!replay) onPartnerContent(userId, result, 'created');
    return ok(reply, result, 201);
  });

  // 旧照片批量导入：按拍摄日期归档（A1）
  app.post('/api/v1/photos/import', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(photoImportSchema, req.body);
    const result = importOldPhotos(userId, body);
    for (const e of result.entries) onPartnerContent(userId, e, 'created');
    return ok(reply, result, 201);
  });

  app.patch('/api/v1/entries/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(patchSchema, req.body);
    const updated = svc.patchEntry(userId, (req.params as { uid: string }).uid, body as svc.PatchInput);
    onPartnerContent(userId, updated, 'updated');
    return ok(reply, updated);
  });

  app.delete('/api/v1/entries/:uid', async (req, reply) => {
    const userId = requireUserId(req);
    return ok(reply, svc.deleteEntry(userId, (req.params as { uid: string }).uid));
  });

  app.post('/api/v1/entries/:uid/pin', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(pinSchema, req.body);
    return ok(reply, svc.togglePin(userId, (req.params as { uid: string }).uid, body.pinned));
  });

  // 回应（印章）
  app.post('/api/v1/entries/:uid/reactions', async (req, reply) => {
    const userId = requireUserId(req);
    const body = parse(reactionSchema, req.body);
    return ok(reply, svc.addReaction(userId, (req.params as { uid: string }).uid, body.stamp));
  });

  app.delete('/api/v1/entries/:uid/reactions/:stamp', async (req, reply) => {
    const userId = requireUserId(req);
    const p = req.params as { uid: string; stamp: string };
    return ok(reply, svc.removeReaction(userId, p.uid, p.stamp));
  });

  // 评论
  app.get('/api/v1/entries/:uid/comments', async (req, reply) => {
    const viewerId = viewerOf(req);
    const q = req.query as { cursor?: string; limit?: number; order?: string };
    const order = q.order === 'desc' ? 'desc' : 'asc';
    return ok(reply, svc.listComments(viewerId, (req.params as { uid: string }).uid, { ...q, order }));
  });

  app.post('/api/v1/entries/:uid/comments', async (req, reply) => {
    const userId = requireUserId(req);
    const uid = (req.params as { uid: string }).uid;
    const body = parse(commentSchema, req.body);
    const entry = svc.createEntry(userId, {
      kind: 'comment',
      content: body.content,
      parent_uid: body.parent_uid ?? uid,
      client_id: body.client_id ?? null,
    });
    return ok(reply, entry, 201);
  });
}
