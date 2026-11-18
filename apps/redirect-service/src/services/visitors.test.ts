import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { createHmac, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVisitorTracking } from './visitors.js';

vi.mock('node:crypto', async importOriginal => {
  const original = await importOriginal<typeof import('node:crypto')>();
  return { ...original, randomBytes: vi.fn(original.randomBytes) };
});
afterEach(() => { vi.clearAllMocks(); });
async function setup(enabled = true, secure = true, secret: string | null = 'ab'.repeat(32)) {
  const app = Fastify();app.register(cookie);
  const track = createVisitorTracking({ VISITOR_TRACKING_ENABLED: enabled, VISITOR_COOKIE_SECURE: secure, VISITOR_ID_HMAC_SECRET: secret ?? undefined, VISITOR_COOKIE_MAX_AGE_DAYS: 90 });
  let id: string | null = null;
  app.get('/test', (request, reply) => { id = track(request, reply);return reply.code(302).header('Location', 'https://example.com').send(); });
  await app.ready();return { app, id: () => id };
}
describe('anonymous visitor identifiers', () => {
  it('uses cryptographic 256-bit tokens, separate cookies and deterministic HMAC IDs without sliding expiry', async () => {
    const { app, id } = await setup();
    try {
      const first = await app.inject({ url: '/test', headers: { cookie: 'session=creator-secret' } });
      const setCookie = String(first.headers['set-cookie']);const token = setCookie.match(/^vid=([a-f0-9]{64});/)?.[1];
      expect(token).toBeDefined();expect(randomBytes).toHaveBeenCalledWith(32);
      expect(setCookie).toContain('Max-Age=7776000');expect(setCookie).toContain('Path=/');expect(setCookie).toContain('HttpOnly');expect(setCookie).toContain('Secure');expect(setCookie).toContain('SameSite=Lax');expect(setCookie).not.toContain('Domain=');expect(setCookie).not.toContain('session=');
      const expected = createHmac('sha256', Buffer.from('ab'.repeat(32), 'hex')).update(token!).digest('hex');expect(id()).toBe(expected);expect(id()).not.toBe(token);
      const repeat = await app.inject({ url: '/test', headers: { cookie: `vid=${token}` } });expect(id()).toBe(expected);expect(repeat.headers['set-cookie']).toBeUndefined();expect(randomBytes).toHaveBeenCalledTimes(1);
      await app.inject('/test');expect(id()).not.toBe(expected);expect(randomBytes).toHaveBeenCalledTimes(2);
    } finally { await app.close(); }
  });
  it.each(['bad', 'x'.repeat(64), 'a'.repeat(65), '%00'])('replaces invalid tokens safely (%s)', async token => {
    const { app, id } = await setup(true, false);
    try { const response = await app.inject({ url: '/test', headers: { cookie: `vid=${token}` } });expect(id()).toMatch(/^[a-f0-9]{64}$/);expect(response.headers['set-cookie']).toBeDefined();expect(String(response.headers['set-cookie'])).not.toContain('Secure'); }
    finally { await app.close(); }
  });
  it('does not create identifiers or cookies when disabled, missing its secret, or privacy headers opt out', async () => {
    for (const [enabled, secret, headers] of [[false, 'ab'.repeat(32), {}], [true, null, {}], [true, 'ab'.repeat(32), { dnt: '1' }], [true, 'ab'.repeat(32), { 'sec-gpc': '1' }]] as const) {
      const { app, id } = await setup(enabled, true, secret);
      try { const response = await app.inject({ url: '/test', headers });expect(response.statusCode).toBe(302);expect(response.headers['set-cookie']).toBeUndefined();expect(id()).toBeNull(); }
      finally { await app.close(); }
    }
    expect(randomBytes).not.toHaveBeenCalled();
  });
});
