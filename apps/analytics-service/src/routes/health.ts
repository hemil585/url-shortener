import type { FastifyInstance } from 'fastify';
import { getHealth } from '../services/health.js';

export function healthRoutes(app: FastifyInstance, isReady: () => boolean): void {
  app.get('/health', () => getHealth());
  app.get('/ready', (_request, reply) => {
    const ready = isReady();
    return reply.code(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'not_ready',
      service: 'analytics-service',
    });
  });
}
