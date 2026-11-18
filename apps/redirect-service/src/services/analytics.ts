import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { UrlClickEvent } from '@repo/messaging';

export function recordClick(request: FastifyRequest, shortCode: string, enqueue: (event: UrlClickEvent) => unknown, metadata: { visitorId: string | null; country: string } = { visitorId: null, country: 'Unknown' }): void {
  try {
    if (request.method !== 'GET') return;
    const query = request.query as Record<string, unknown>;
    const event: UrlClickEvent = { version: 1, eventId: randomUUID(), shortCode,
      timestamp: new Date().toISOString(), source: query.src === 'qr' ? 'qr' : 'link', visitorId: metadata.visitorId, country: metadata.country };
    const userAgent = request.headers['user-agent'];
    // Malformed optional metadata must not invalidate the entire click event.
    if (typeof userAgent === 'string' && userAgent.length > 0 && /^[\u0020-\u007e]*$/.test(userAgent)) {
      event.userAgent = userAgent.slice(0, 256);
    }
    const referrer = request.headers.referer;
    if (typeof referrer === 'string' && referrer.length <= 2048) {
      try {
        const url = new URL(referrer);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.origin.length <= 256) event.referrer = url.origin;
      } catch { /* Invalid/untrusted metadata is omitted. */ }
    }
    const result = enqueue(event);
    if (result instanceof Promise) void result.catch(() => {});
  } catch { /* Analytics must never change a redirect response. */ }
}
