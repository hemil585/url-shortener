import { randomBytes, createHash } from 'node:crypto';
import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { Session, SessionStore } from '@repo/database';
import { HttpError } from './http.js';

const validToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const hashSessionToken = (token: string): string => createHash('sha256').update(token).digest('hex');
export function sessionAuth(app: FastifyInstance, config: { SESSION_ORIGIN: string; SESSION_TTL_DAYS: number }, store: SessionStore) {
  app.register(cookie);
  async function access<T>(operation: 'lookup' | 'create' | 'revoke' | 'ownership', run: () => Promise<T>): Promise<T> {
    const start = performance.now(); let success = false;
    try { const result = await run(); success = true; return result; }
    finally { if (app.hasDecorator('metrics')) app.metrics.sessionStorage(operation, success ? 'success' : 'failure', (performance.now() - start) / 1000); }
  }
  const secure = new URL(config.SESSION_ORIGIN).protocol === 'https:';
  const name = secure ? '__Host-session' : 'session';
  const attributes = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' };
  const token = (request: FastifyRequest) => {
    const value = request.cookies[name];return validToken(value) ? value : null;
  };
  async function lookup(request: FastifyRequest): Promise<Session | null> {
    const secret = token(request);if (!secret) return null;
    try {
      const now = new Date();const session = await access('lookup', () => store.find(hashSessionToken(secret), now));
      return session && session.expiresAt.getTime() > now.getTime() ? session : null;
    } catch { throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'Session storage is temporarily unavailable'); }
  }
  async function requireSession(request: FastifyRequest): Promise<Session> {
    const session = await lookup(request);
    if (!session) throw new HttpError(401, 'UNAUTHORIZED', 'A valid anonymous session is required');
    return session;
  }
  function protectMutation(request: FastifyRequest): void {
    if (request.headers.origin !== config.SESSION_ORIGIN || request.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'FORBIDDEN', 'Request origin is not allowed');
    if (['POST', 'PUT', 'PATCH'].includes(request.method) && request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') throw new HttpError(403, 'FORBIDDEN', 'JSON content type is required');
  }
  return {
    lookup, requireSession, protectMutation,
    async establish(request: FastifyRequest, reply: FastifyReply): Promise<'create' | 'reuse'> {
      protectMutation(request);
      if (await lookup(request)) return 'reuse';
      const secret = randomBytes(32).toString('base64url');const now = new Date();
      const seconds = config.SESSION_TTL_DAYS * 86400;const expiresAt = new Date(now.getTime() + seconds * 1000);
      try { await access('create', () => store.create(hashSessionToken(secret), expiresAt, now)); }
      catch { throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'Session storage is temporarily unavailable'); }
      reply.setCookie(name, secret, { ...attributes, maxAge: seconds, expires: expiresAt });
      return 'create';
    },
    async revoke(request: FastifyRequest, reply: FastifyReply): Promise<void> {
      protectMutation(request);const secret = token(request);
      if (secret) {
        try { await access('revoke', () => store.revoke(hashSessionToken(secret))); }
        catch { throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'Session storage is temporarily unavailable'); }
      }
      reply.clearCookie(name, attributes);
    },
    async authorize(request: FastifyRequest, code: string): Promise<string> {
      const session = await requireSession(request);
      let owns: boolean;
      try { owns = await access('ownership', () => store.owns(session.id, code)); }
      catch { throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'Ownership storage is temporarily unavailable'); }
      if (!owns) throw new HttpError(404, 'NOT_FOUND', 'URL not found');
      return session.id;
    },
  };
}
export type SessionAuth = ReturnType<typeof sessionAuth>;
