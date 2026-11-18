import { createHmac, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Env } from '../config/env.js';

export function createVisitorTracking(env: Pick<Env, 'VISITOR_TRACKING_ENABLED' | 'VISITOR_ID_HMAC_SECRET' | 'VISITOR_COOKIE_SECURE' | 'VISITOR_COOKIE_MAX_AGE_DAYS'>) {
  return (request: FastifyRequest, reply: FastifyReply): string | null => {
    try {
      if (!env.VISITOR_ID_HMAC_SECRET || !env.VISITOR_TRACKING_ENABLED || request.headers.dnt === '1' || request.headers['sec-gpc'] === '1') return null;
      let token = request.cookies.vid;
      if (!token || !/^[a-f0-9]{64}$/.test(token)) {
        token = randomBytes(32).toString('hex');
        reply.setCookie('vid', token, { path: '/', httpOnly: true, secure: env.VISITOR_COOKIE_SECURE,
          sameSite: 'lax', maxAge: env.VISITOR_COOKIE_MAX_AGE_DAYS * 86400 });
      }
      return createHmac('sha256', Buffer.from(env.VISITOR_ID_HMAC_SECRET, 'hex')).update(token).digest('hex');
    } catch { return null; }
  };
}
