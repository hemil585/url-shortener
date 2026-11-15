import type { FastifyInstance } from 'fastify';
import { HttpError } from '@repo/utils/http';
import { createUrlSchema } from '../schemas/urls.js';
import type { CreateUrlInput } from '../schemas/urls.js';
import type { CreateUrlResponse } from '@repo/types';

export function urlRoutes(app: FastifyInstance, create: (input: CreateUrlInput) => Promise<CreateUrlResponse>): void {
  app.post('/api/v1/urls', async (request, reply) => {
    const parsed = createUrlSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed');
    const result = await create(parsed.data);
    return reply.code(201).send(result);
  });
}
