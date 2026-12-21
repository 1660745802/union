// 早晚安打卡（P-C15）：POST /api/v1/greetings 幂等；GET /api/v1/today 带 greetings 回执。
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, parse, requireUserId } from '../../kernel/http.js';
import { recordGreeting } from './service.js';

const bodySchema = z.object({ kind: z.enum(['morning', 'night']) });

export async function greetingRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/greetings', async (req, reply) => {
    const userId = requireUserId(req);
    const { kind } = parse(bodySchema, req.body);
    return ok(reply, recordGreeting(userId, kind));
  });
}
