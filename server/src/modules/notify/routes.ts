import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireUserId } from '../../kernel/http.js';
import * as svc from './service.js';

const patchSchema = z.object({
  partner: z.boolean().optional(),
  event: z.boolean().optional(),
  capsule: z.boolean().optional(),
});

export async function notifyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/me/notifications', async (req, reply) => ok(reply, svc.getSettings(requireUserId(req))));
  app.patch('/api/v1/me/notifications', async (req, reply) =>
    ok(reply, svc.updateSettings(requireUserId(req), parse(patchSchema, req.body))),
  );
  app.post('/api/v1/me/notifications/rotate', async (req, reply) => ok(reply, svc.rotateTopic(requireUserId(req))));
  app.post('/api/v1/me/notifications/test', async (req, reply) => ok(reply, await svc.sendTest(requireUserId(req))));
}
