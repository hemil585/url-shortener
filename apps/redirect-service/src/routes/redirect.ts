import type { FastifyInstance } from 'fastify';
import { isDatabaseUnavailable } from '@repo/database';
import { parseUrlMapping } from '@repo/cache';
import { HttpError } from '@repo/utils/http';
import { redirectParamsSchema } from '../schemas/redirect.js';
import { recordClick } from '../services/analytics.js';

export function redirectRoutes(app: FastifyInstance, isDatabaseConnected: () => boolean): void {
  app.get('/:code', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = redirectParamsSchema.safeParse(request.params);
    if (!params.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid short code');
    let result;
    try {
      result = await app.getUrlByCode(params.data.code);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (!isDatabaseConnected() || isDatabaseUnavailable(error)) {
        throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'URL storage is temporarily unavailable');
      }
      // Keep raw driver errors and stored destinations out of centralized error logs.
      throw new Error('URL resolution failed');
    }
    if (result === null) throw new HttpError(404, 'NOT_FOUND', 'Short URL not found');
    // Defense against corrupted/legacy data and against expiration while awaiting lookup.
    const mapping = parseUrlMapping(result);
    if (!mapping) throw new Error('Invalid URL mapping');
    if (!mapping.isActive || (mapping.expiresAt !== null && Date.parse(mapping.expiresAt) <= Date.now())) {
      request.metricsRedirectResult = !mapping.isActive ? 'inactive' : 'expired';
      throw new HttpError(410, 'GONE', 'Short URL has expired or is disabled');
    }
    // HTTP headers need an ASCII URI for international hostnames and path text.
    const location = /[^\u0020-\u007e]/u.test(mapping.longUrl) ? new URL(mapping.longUrl).href : mapping.longUrl;
    if (request.method === 'GET') {
      let metadata = { visitorId: null as string | null, country: 'Unknown' };
      try { metadata = { visitorId: app.visitorId(request, reply), country: app.visitorCountry(request) }; }
      catch { /* Optional enrichment must never change a redirect response. */ }
      recordClick(request, params.data.code, event => app.enqueueClick(event), metadata);
    }
    return reply.code(302).header('Location', location).send();
  });
}
