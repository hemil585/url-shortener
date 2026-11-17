import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Session, SessionStore } from '@repo/database';
import { sessionAuth, hashSessionToken } from './session.js';
import { configureHttp } from './http.js';
function setupStore() {
  const rows = new Map<string, Session>();
  const store: SessionStore = {
    find: vi.fn(async hash => rows.get(hash) ?? null),
    create: vi.fn(async (hash, expiresAt) => { const row = { id: '0123456789abcdef01234567', expiresAt };rows.set(hash, row);return row; }),
    revoke: vi.fn(async hash => { rows.delete(hash); }),
    owns: vi.fn(async (id, code) => !!id && code === 'OwnedAlias'),
  };
  return { store, rows };
}
function server(store: SessionStore, origin = 'http://localhost:3000') {
  const app = Fastify();configureHttp(app);const auth = sessionAuth(app, { SESSION_ORIGIN: origin, SESSION_TTL_DAYS: 30 }, store);
  app.post('/session', async (request, reply) => { await auth.establish(request, reply);return { sessionActive: true }; });
  app.get('/session', async request => ({ sessionActive: !!await auth.lookup(request) }));
  app.delete('/session', async (request, reply) => { await auth.revoke(request, reply);return { sessionActive: false }; });
  app.get('/owned/:code', async request => { await auth.authorize(request, (request.params as { code: string }).code);return { ok: true }; });
  return app;
}
const headers = { origin: 'http://localhost:3000', 'content-type': 'application/json' };
describe('anonymous session security', () => {
  it('issues a random HTTP-only cookie, stores only its hash, and shares validation across replicas', async () => {
    const { store, rows } = setupStore();const app = server(store);const replica = server(store);
    try {
      const response = await app.inject({ method: 'POST', url: '/session', headers, payload: '{}' });expect(response.statusCode).toBe(200);
      const cookie = String(response.headers['set-cookie']);expect(cookie).toContain('HttpOnly');expect(cookie).toContain('SameSite=Lax');expect(cookie).toContain('Path=/');expect(cookie).not.toContain('Domain=');
      const secret = cookie.split(';')[0]!.split('=')[1]!;expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);expect(rows.has(hashSessionToken(secret))).toBe(true);
      expect(response.body).not.toContain(secret);expect(response.body).not.toContain(hashSessionToken(secret));
      expect((await replica.inject({ url: '/session', headers: { cookie: cookie.split(';')[0]! } })).json().sessionActive).toBe(true);
      const reused = await app.inject({ method: 'POST', url: '/session', headers: { ...headers, cookie: cookie.split(';')[0]! }, payload: '{}' });expect(reused.headers['set-cookie']).toBeUndefined();expect(store.create).toHaveBeenCalledTimes(1);
    } finally { await app.close();await replica.close(); }
  });
  it('uses the __Host prefix and Secure flag for HTTPS deployments', async () => {
    const { store } = setupStore();const app = server(store, 'https://short.example');
    try { const response = await app.inject({ method: 'POST', url: '/session', headers: { ...headers, origin: 'https://short.example' }, payload: '{}' });const cookie = String(response.headers['set-cookie']);expect(cookie).toMatch(/^__Host-session=/);expect(cookie).toContain('Secure');expect(cookie).not.toContain('Domain='); }
    finally { await app.close(); }
  });
  it('rejects missing, malformed, forged and expired cookies, and never renews expired ownership', async () => {
    const { store, rows } = setupStore();rows.set(hashSessionToken('a'.repeat(43)), { id: 'old', expiresAt: new Date(0) });const app = server(store);
    try {
      for (const cookie of ['', 'session=bad', 'session=' + 'b'.repeat(43), 'session=' + 'a'.repeat(43)]) {
        expect((await app.inject({ url: '/owned/OwnedAlias', headers: { cookie } })).statusCode).toBe(401);
      }
      const response = await app.inject({ method: 'POST', url: '/session', headers: { ...headers, cookie: 'session=' + 'a'.repeat(43) }, payload: '{}' });expect(response.statusCode).toBe(200);expect(String(response.headers['set-cookie'])).not.toContain('session=' + 'a'.repeat(43));
    } finally { await app.close(); }
  });
  it('enforces ownership and revokes the stored session idempotently', async () => {
    const { store } = setupStore();const app = server(store);
    try {
      const response = await app.inject({ method: 'POST', url: '/session', headers, payload: '{}' });const cookie = String(response.headers['set-cookie']).split(';')[0]!;
      expect((await app.inject({ url: '/owned/OwnedAlias', headers: { cookie } })).statusCode).toBe(200);expect((await app.inject({ url: '/owned/OtherAlias', headers: { cookie } })).statusCode).toBe(404);
      for (let i = 0; i < 2; i++) expect((await app.inject({ method: 'DELETE', url: '/session', headers: { origin: headers.origin, cookie } })).statusCode).toBe(200);
      expect((await app.inject({ url: '/owned/OwnedAlias', headers: { cookie } })).statusCode).toBe(401);
    } finally { await app.close(); }
  });
  it('blocks missing/wrong Origin and non-JSON creation before issuing any secret', async () => {
    const { store } = setupStore();const app = server(store);
    try {
      for (const origin of [undefined, 'https://attacker.example']) {
        expect((await app.inject({ method: 'POST', url: '/session', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, payload: '{}' })).statusCode).toBe(403);
      }
      expect((await app.inject({ method: 'POST', url: '/session', headers: { origin: headers.origin, 'content-type': 'text/plain' }, payload: '{}' })).statusCode).toBe(403);
      expect((await app.inject({ method: 'DELETE', url: '/session', headers: { origin: 'https://attacker.example' } })).statusCode).toBe(403);expect(store.create).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('sanitizes MongoDB failures and fails closed', async () => {
    const { store } = setupStore();vi.mocked(store.find).mockRejectedValue(new Error('private database secret'));const app = server(store);
    try { const response = await app.inject({ url: '/owned/OwnedAlias', headers: { cookie: 'session=' + 'a'.repeat(43) } });expect(response.statusCode).toBe(503);expect(response.body).not.toContain('private'); }
    finally { await app.close(); }
  });
});
