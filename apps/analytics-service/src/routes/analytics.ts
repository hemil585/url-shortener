import type { FastifyRequest } from 'fastify';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '@repo/utils/http';
import { codeSchema, querySchema, groupSchema, exportSchema } from '../schemas/analytics.js';
import type { Analytics } from '../services/analytics.js';
const columns = ['timestamp', 'country', 'referrer', 'device', 'browser', 'os', 'source'] as const;
export function csv(value: unknown): string {
  let text = String(value ?? '');
  const significant = [...text].filter(char => char.charCodeAt(0) > 31).join('').trimStart();
  if (/^[=+@-]/.test(significant) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export function analyticsRoutes(app: FastifyInstance, analytics: Analytics, authorize: (request: FastifyRequest, code: string) => Promise<unknown>): void {
  for (const kind of ['overview', 'timeseries', 'countries', 'referrers', 'devices', 'browsers', 'operating-systems', 'sources', 'export']) {
    app.get(`/api/v1/analytics/:code/${kind}`, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const code = codeSchema.safeParse((request.params as { code: string }).code);
      const schema = kind === 'export' ? exportSchema : ['countries', 'referrers', 'browsers', 'operating-systems'].includes(kind) ? groupSchema : querySchema;
      const parsed = schema.safeParse(request.query);
      if (!code.success || !parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed');
      await authorize(request, code.data);
      const result = await analytics(kind, code.data, parsed.data.range, 'limit' in parsed.data ? Number(parsed.data.limit) : 10);
      if (kind !== 'export') return result;
      const format = 'format' in parsed.data ? parsed.data.format : 'csv';
      reply.header('Content-Disposition', `attachment; filename="analytics-${code.data}-${parsed.data.range}.${format}"`);
      if (format === 'json') return reply.type('application/json').send(result);
      const rows = result as Record<string, unknown>[];
      return reply.type('text/csv; charset=utf-8').send([columns.join(','), ...rows.map(row => columns.map(column => csv(row[column])).join(','))].join('\r\n') + '\r\n');
    });
  }
}
