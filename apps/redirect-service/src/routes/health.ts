import type { FastifyInstance } from 'fastify';
import { createHealthResponse } from '@repo/utils';

export function healthRoutes(app: FastifyInstance, isReady: () => boolean): void {
  app.get('/health', () => createHealthResponse('redirect-service'));
  app.get('/ready', (_request, reply) => {
    const ready = isReady();
    return reply.code(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'not_ready',
      service: 'redirect-service',
    });
  });
}
