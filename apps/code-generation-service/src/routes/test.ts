import type { FastifyInstance } from 'fastify';

export function testRoutes(app: FastifyInstance): void {
  app.post('/test/short-code', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { shortCode: await app.generateShortCode() };
  });
}
