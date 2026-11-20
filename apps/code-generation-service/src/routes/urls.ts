import { z } from '@repo/config/env';
import type { SessionAuth } from '@repo/utils/session';
import type { getUrlModel } from '@repo/database';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '@repo/utils/http';
import { createUrlSchema, aliasAvailabilitySchema } from '../schemas/urls.js';
import type { CreateUrlInput } from '../schemas/urls.js';
import type { CreateUrlResponse } from '@repo/types';

export function urlRoutes(app: FastifyInstance, create: (input: CreateUrlInput, sessionId: string) => Promise<CreateUrlResponse>, exists: (alias: string) => Promise<boolean>, auth: SessionAuth, model: () => ReturnType<typeof getUrlModel>, shortUrlBase: string): void {
  app.get('/api/v1/urls/alias-availability', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const parsed = aliasAvailabilitySchema.safeParse(request.query);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid custom alias');
    const alias = parsed.data.alias;
    const taken = await exists(alias);
    request.metricsAliasAvailable = !taken;
    return taken ? { alias, available: false, reason: 'ALREADY_EXISTS' } : { alias, available: true };
  });
  app.get('/api/v1/urls', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const session = await auth.requireSession(request);
    const parsed = z.strictObject({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().max(256).optional() }).safeParse(request.query);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid pagination');
    let cursor: { date: string; id: string } | undefined;
    if (parsed.data.cursor) {
      try { cursor = z.object({ date: z.iso.datetime(), id: z.string().regex(/^[a-f0-9]{24}$/) }).parse(JSON.parse(Buffer.from(parsed.data.cursor, 'base64url').toString('utf8'))); }
      catch { throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid pagination cursor'); }
    }
    try {
      const rows = await model().find({ sessionId: session.id, ...(cursor ? { $or: [{ createdAt: { $lt: new Date(cursor.date) } }, { createdAt: new Date(cursor.date), _id: { $lt: cursor.id } }] } : {}) })
        .select({ shortCode: 1, longUrl: 1, createdAt: 1, expiresAt: 1, isCustomAlias: 1 })
        .sort({ createdAt: -1, _id: -1 }).limit(parsed.data.limit + 1).maxTimeMS(2000).lean().exec();
      const page = rows.slice(0, parsed.data.limit);const last = page.at(-1);
      return { items: page.map(row => ({ shortCode: row.shortCode, shortUrl: `${shortUrlBase}/${row.shortCode}`, longUrl: row.longUrl, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt?.toISOString() ?? null, isCustomAlias: row.isCustomAlias })),
        nextCursor: rows.length > parsed.data.limit && last ? Buffer.from(JSON.stringify({ date: last.createdAt.toISOString(), id: last._id.toString() })).toString('base64url') : null };
    } catch { throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'URL storage is temporarily unavailable'); }
  });
  app.post('/api/v1/urls', async (request, reply) => {
    auth.protectMutation(request);
    const session = await auth.requireSession(request);
    reply.header('Cache-Control', 'no-store');
    const parsed = createUrlSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed');
    const result = await create(parsed.data, session.id);
    return reply.code(201).send(result);
  });
}
