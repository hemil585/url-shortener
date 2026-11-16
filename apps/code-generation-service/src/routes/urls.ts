import type { FastifyInstance } from 'fastify';
import { HttpError } from '@repo/utils/http';
import { createUrlSchema, aliasAvailabilitySchema } from '../schemas/urls.js';
import type { CreateUrlInput } from '../schemas/urls.js';
import type { CreateUrlResponse } from '@repo/types';

export function urlRoutes(app: FastifyInstance, create: (input: CreateUrlInput) => Promise<CreateUrlResponse>, exists: (alias: string) => Promise<boolean>): void {
  app.get('/api/v1/urls/alias-availability', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const parsed = aliasAvailabilitySchema.safeParse(request.query);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid custom alias');
    const alias = parsed.data.alias;
    return await exists(alias) ? { alias, available: false, reason: 'ALREADY_EXISTS' } : { alias, available: true };
  });
  app.post('/api/v1/urls', async (request, reply) => {
    const parsed = createUrlSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed');
    const result = await create(parsed.data);
    return reply.code(201).send(result);
  });
}
