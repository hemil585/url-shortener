import type { FastifyInstance } from 'fastify';
import type { SessionAuth } from '@repo/utils/session';
import { HttpError } from '@repo/utils/http';
import { z } from '@repo/config/env';
export function sessionRoutes(app: FastifyInstance, auth: SessionAuth): void {
  const empty = z.strictObject({});
  app.addHook('onSend', async (_request, reply, payload) => { reply.header('Cache-Control', 'no-store'); return payload; });
  app.post('/api/v1/session', async (request, reply) => {
    if (!empty.safeParse(request.body).success || !empty.safeParse(request.query).success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed');
    request.metricsSessionOperation = await auth.establish(request, reply); return { authenticated: false, sessionActive: true };
  });
  app.get('/api/v1/session', async request => {
    if (!empty.safeParse(request.query).success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed');
    return { authenticated: false, sessionActive: !!await auth.lookup(request) };
  });
  app.delete('/api/v1/session', async (request, reply) => {
    await auth.revoke(request, reply); return { authenticated: false, sessionActive: false };
  });
}
