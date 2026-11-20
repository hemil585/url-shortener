import { Writable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as databasePackage from '@repo/database';
import type { UrlMapping } from '@repo/types';
import { buildApp } from '../app.js';
import { parseEnv } from '../config/env.js';
import { loggerOptions } from '@repo/utils/http';
import { clickEventSchema } from '@repo/messaging';

afterEach(() => { vi.restoreAllMocks(); });
const mapping: UrlMapping = { longUrl: 'https://example.com/products/123?q=a%2Fb#details', expiresAt: null, isActive: true };

function setup(options = {}, configuration: Record<string, string> = {}) {
  const env = parseEnv({ NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test', ...configuration });
  const database = {
    initialize: vi.fn(), connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
    isConnected: vi.fn(() => true), getConnection: vi.fn(() => ({} as ReturnType<typeof databasePackage.mongodb.getConnection>)),
  };
  const cache = {
    initialize: vi.fn(), connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
    get: vi.fn<(key: string) => Promise<string | null>>(async () => null),
    set: vi.fn(async () => {}), del: vi.fn(async () => {}),
  };
  const execute = vi.fn<() => Promise<Record<string, unknown> | null>>(async () => ({ longUrl: mapping.longUrl, isActive: true }));
  const lean = vi.fn(() => ({ exec: execute }));
  const select = vi.fn(() => ({ lean }));
  const findOne = vi.fn(() => ({ select }));
  vi.spyOn(databasePackage, 'getUrlModel').mockReturnValue({ findOne } as unknown as ReturnType<typeof databasePackage.getUrlModel>);
  const app = buildApp({ logger: false, ...options }, env, database, cache);
  return { app, database, cache, execute, findOne };
}

describe('GET /:code', () => {
  it('captures explicit Firefox/Linux and Referer headers without losing optional fields in validation', async () => {
    const { app, cache } = setup();
    cache.get.mockResolvedValue(JSON.stringify(mapping));
    const enqueue = vi.spyOn(app, 'enqueueClick');
    const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
    try {
      const response = await app.inject({ url: '/Ab123Z', headers: { 'User-Agent': userAgent, Referer: 'https://www.google.com/search?q=secret', 'x-forwarded-for': '8.8.8.8', 'x-country': 'US', cookie: 'visitorId=untrusted' } });
      expect(response.statusCode).toBe(302);
      const event = clickEventSchema.parse(JSON.parse(JSON.stringify(enqueue.mock.calls[0]?.[0])));
      expect(event).toMatchObject({ userAgent, referrer: 'https://www.google.com' });
      expect(event.visitorId).toBeNull();expect(event.country).toBe('Unknown');expect(event).not.toHaveProperty('ip');
      expect(JSON.stringify(event)).not.toContain('secret');
      await app.inject({ url: '/Ab123Z', headers: { 'user-agent': 'x'.repeat(300), referer: 'https://user:password@example.com/private' } });
      const bounded = clickEventSchema.parse(enqueue.mock.calls[1]?.[0]);
      expect(bounded.userAgent).toHaveLength(256);expect(bounded.referrer).toBeUndefined();
      await app.inject({ url: '/Ab123Z', headers: { 'user-agent': '' } });
      expect(enqueue.mock.calls[2]?.[0].userAgent).toBeUndefined();expect(enqueue.mock.calls[2]?.[0].referrer).toBeUndefined();
    } finally { await app.close(); }
  });
  it('enqueues one server-generated, privacy-minimal event per GET with safe QR/referrer metadata', async () => {
    const { app, cache } = setup();
    cache.get.mockResolvedValue(JSON.stringify(mapping));
    const enqueue = vi.spyOn(app, 'enqueueClick');
    try {
      for (const [query, source] of [['', 'link'], ['?src=qr', 'qr'], ['?src=anything', 'link'], ['?src=qr&src=other', 'link']]) {
        const response = await app.inject({url:'/Ab123Z'+query,headers:{referer:'https://ref.example/private?token=secret',cookie:'private',authorization:'Bearer secret','user-agent':'private UA','x-country':'IN','x-event-id':'spoofed'}});
        expect(response.statusCode).toBe(302);expect(response.headers.location).toBe(mapping.longUrl);
        const event = enqueue.mock.calls.at(-1)?.[0];
        expect(event).toEqual({version:1,eventId:expect.any(String),shortCode:'Ab123Z',timestamp:expect.any(String),source,visitorId:null,country:'Unknown',referrer:'https://ref.example',userAgent:'private UA'});
        expect(JSON.stringify(event)).not.toContain('secret');
      }
      expect(enqueue).toHaveBeenCalledTimes(4);
      expect(new Set(enqueue.mock.calls.map(([event])=>event.eventId)).size).toBe(4);
      enqueue.mockImplementationOnce(()=>{throw new Error('Kafka failure');});
      expect((await app.inject('/Ab123Z')).statusCode).toBe(302);
      await app.inject({method:'HEAD',url:'/Ab123Z'});
      expect(enqueue).toHaveBeenCalledTimes(5);
    }finally{await app.close();}
  });

  it('does not enqueue successful clicks for missing, expired, disabled or invalid links', async () => {
    const {app,execute}=setup();const enqueue=vi.spyOn(app,'enqueueClick');
    try{
      execute.mockResolvedValueOnce(null);expect((await app.inject('/Ab123Z')).statusCode).toBe(404);
      execute.mockResolvedValueOnce({longUrl:mapping.longUrl,isActive:false});expect((await app.inject('/Ab123Z')).statusCode).toBe(410);
      execute.mockResolvedValueOnce({longUrl:mapping.longUrl,isActive:true,expiresAt:new Date('2000-01-01')});expect((await app.inject('/Ab123Z')).statusCode).toBe(410);
      expect((await app.inject('/bad!')).statusCode).toBe(400);
      expect(enqueue).not.toHaveBeenCalled();
    }finally{await app.close();}
  });
  it('encodes international destinations safely without changing existing percent escapes', async () => {
    const { app, cache } = setup();
    const longUrl = 'https://例え.jp/こんにちは?q=a%2Fb';
    cache.get.mockResolvedValue(JSON.stringify({ ...mapping, longUrl }));
    try {
      const response = await app.inject('/Ab123Z');
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(new URL(longUrl).href);
      expect(response.headers.location).toContain('q=a%2Fb');
    } finally { await app.close(); }
  });

  it.each(['Ab123Z', 'My_custom-Link', 'Ab12', 'a'.repeat(32)])('redirects valid codes/aliases with an empty 302 response (%s)', async code => {
    const { app, cache, findOne } = setup();
    cache.get.mockResolvedValue(JSON.stringify(mapping));
    try {
      const response = await app.inject(`/${code}`);
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(mapping.longUrl);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-request-id']).toBeTruthy();
      expect(response.body).toBe('');
      expect(response.headers['content-type']).toBeUndefined();
      expect(cache.get).toHaveBeenCalledExactlyOnceWith(`url:${code}`);
      expect(findOne).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('resolves cache misses through MongoDB and warms Redis without blocking', async () => {
    const { app, findOne, cache } = setup();
    cache.set.mockRejectedValueOnce(new Error('private Redis SET failure'));
    try {
      const response = await app.inject('/Ab123Z');
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(mapping.longUrl);
      expect(findOne).toHaveBeenCalledExactlyOnceWith({ shortCode: 'Ab123Z' });
      expect(cache.set).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });

  it('falls back on Redis failure or malformed payloads', async () => {
    const { app, cache, execute } = setup();
    try {
      cache.get.mockRejectedValueOnce(new Error('redis://private:secret@host'));
      expect((await app.inject('/Ab123Z')).statusCode).toBe(302);
      for (const value of ['{bad json', JSON.stringify({ ...mapping, longUrl: 'javascript:alert(1)' }), JSON.stringify({ ...mapping, userId: 'private' })]) {
        cache.get.mockResolvedValueOnce(value);
        expect((await app.inject('/Ab123Z')).statusCode).toBe(302);
      }
      expect(execute).toHaveBeenCalledTimes(4);
    } finally { await app.close(); }
  });

  it('keeps authoritative missing-link errors as JSON for the client server without recording clicks', async () => {
    const { app, execute } = setup();execute.mockResolvedValue(null);
    const enqueue = vi.spyOn(app, 'enqueueClick');
    try {
      const response = await app.inject({ url: '/MissingAlias', headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
      expect(response.statusCode).toBe(404);expect(response.headers.location).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');expect(response.json().error.code).toBe('NOT_FOUND');expect(enqueue).not.toHaveBeenCalled();
      for (const accept of ['application/json', '*/*', 'text/html;q=0', 'application/json,text/html']) {
        const api = await app.inject({ url: '/MissingAlias', headers: { accept } });
        expect(api.statusCode).toBe(404);expect(api.json().error).toMatchObject({ code: 'NOT_FOUND', message: 'Short URL not found', requestId: expect.any(String) });
        expect(api.headers.location).toBeUndefined();
      }
    } finally { await app.close(); }
  });

  it('returns a consistent non-cacheable 404 for unknown codes', async () => {
    const { app, execute } = setup();
    execute.mockResolvedValue(null);
    try {
      const response = await app.inject('/Unknown');
      expect(response.statusCode).toBe(404);
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Short URL not found', requestId: response.headers['x-request-id'] } });
      expect((await app.inject('/unmatched/path')).headers['cache-control']).toBe('no-store');
    } finally { await app.close(); }
  });

  it.each(['expired', 'equal', 'disabled'])('returns 410 for %s mappings, including stale cache entries', async state => {
    const now = Date.parse('2030-01-01T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const expiresAt = state === 'disabled' ? null : new Date(now - (state === 'expired' ? 1000 : 0)).toISOString();
    const { app, execute, cache } = setup();
    cache.get.mockResolvedValue(JSON.stringify({ ...mapping, expiresAt, isActive: state !== 'disabled' }));
    execute.mockResolvedValue({ longUrl: mapping.longUrl, isActive: state !== 'disabled', ...(expiresAt ? { expiresAt: new Date(expiresAt) } : {}) });
    try {
      const response = await app.inject('/Ab123Z');
      expect(response.statusCode).toBe(410);
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ error: { code: 'GONE', message: 'Short URL has expired or is disabled', requestId: response.headers['x-request-id'] } });
      expect(cache.set).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('checks future expiration and checks again when lookup completes at expiration', async () => {
    const now = Date.parse('2030-01-01T00:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const { app, cache, execute } = setup();
    const expiring = { ...mapping, expiresAt: new Date(now + 1000).toISOString() };
    cache.get.mockResolvedValue(JSON.stringify(expiring));
    try {
      expect((await app.inject('/Ab123Z')).statusCode).toBe(302);
      // Isolate the response-time check after an asynchronous resolver boundary.
      vi.spyOn(app, 'getUrlByCode').mockImplementationOnce(async () => { clock.mockReturnValue(now + 1000); return expiring; });
      expect((await app.inject('/Ab123Z')).statusCode).toBe(410);
      expect(execute).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('rejects malformed matching parameters before any cache or database work', async () => {
    const { app, cache, findOne } = setup();
    try {
      for (const code of ['abc', 'a'.repeat(33), 'abc!', '-abcd', 'abcd_', 'ab%20cd', 'ab%2Fcd', '%C3%A9abc', 'ab%0D%0Acd']) {
        const response = await app.inject(`/${code}`);
        expect(response.statusCode, code).toBe(400);
        expect(response.json().error.code).toBe('VALIDATION_ERROR');
        expect(response.headers.location).toBeUndefined();
      }
      expect(cache.get).not.toHaveBeenCalled();
      expect(findOne).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('preserves case when looking up MongoDB codes', async () => {
    const { app, findOne, execute } = setup();
    execute.mockResolvedValueOnce(null);
    try {
      expect((await app.inject('/mylink')).statusCode).toBe(404);
      expect((await app.inject('/MyLink')).statusCode).toBe(302);
      expect(findOne.mock.calls).toEqual([[{ shortCode: 'mylink' }], [{ shortCode: 'MyLink' }]]);
    } finally { await app.close(); }
  });

  it.each([undefined, '', 'javascript:alert(1)', 'ftp://example.com', 'https://user:secret@example.com', 'https://example.com/\r\nX-Injected: yes', 'https://example.com/\u0000'])('fails safely for corrupted destination %s', async longUrl => {
    const { app, execute } = setup();
    execute.mockResolvedValue({ longUrl, isActive: true });
    try {
      const response = await app.inject('/Ab123Z');
      expect(response.statusCode).toBe(500);
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['x-injected']).toBeUndefined();
      expect(response.json().error.code).toBe('INTERNAL_SERVER_ERROR');
      expect(response.body).not.toContain('secret');
    } finally { await app.close(); }
  });

  it('uses a valid cache hit during a MongoDB outage but returns 503 for misses', async () => {
    const { app, database, findOne, cache } = setup();
    await app.ready();
    database.isConnected.mockReturnValue(false);
    cache.get.mockResolvedValueOnce(JSON.stringify(mapping));
    try {
      expect((await app.inject('/Ab123Z')).statusCode).toBe(302);
      const missing = await app.inject('/OtherLink');
      expect(missing.statusCode).toBe(503);
      expect(missing.json().error.code).toBe('SERVICE_UNAVAILABLE');
      expect(findOne).not.toHaveBeenCalled();
      expect((await app.inject('/health')).statusCode).toBe(200);
      expect((await app.inject('/ready')).statusCode).toBe(503);
    } finally { await app.close(); }
  });

  it('classifies known driver failures as 503 and sanitizes unknown failures in responses and logs', async () => {
    let logs = '';
    const stream = new Writable({ write(chunk, _encoding, done) { logs += String(chunk); done(); } });
    const { app, execute } = setup({ logger: { ...loggerOptions('redirect-service', 'info'), stream } });
    const known = new Error('mongodb://private:password@host');
    vi.spyOn(databasePackage, 'isDatabaseUnavailable').mockImplementation(error => error === known);
    try {
      execute.mockRejectedValueOnce(known);
      expect((await app.inject('/Ab123Z')).statusCode).toBe(503);
      execute.mockRejectedValueOnce(new Error('private destination https://secret.example/password'));
      const unexpected = await app.inject('/Ab123Z');
      expect(unexpected.statusCode).toBe(500);
      expect(unexpected.body).not.toContain('private');
      expect(logs).not.toContain('password');
      expect(logs).not.toContain('secret.example');
    } finally { await app.close(); }
  });

  it('coalesces concurrent HTTP misses and responds once per request', async () => {
    const { app, execute, cache } = setup();
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    execute.mockImplementation(async () => { await barrier; return { longUrl: mapping.longUrl, isActive: true }; });
    try {
      const requests = Promise.all(Array.from({ length: 500 }, () => app.inject('/Ab123Z')));
      await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
      release();
      const responses = await requests;
      expect(responses.every(response => response.statusCode === 302 && response.body === '')).toBe(true);
      expect(new Set(responses.map(response => response.headers['x-request-id'])).size).toBe(500);
      expect(cache.get).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledTimes(1);
    } finally { release(); await app.close(); }
  });
});

describe('visitor and country metadata on public redirects', () => {
  it('tracks cache hits and MongoDB fallbacks, reuses visitors and never publishes raw tokens or IPs', async () => {
    const { app, cache, execute } = setup({}, { VISITOR_TRACKING_ENABLED: 'true', VISITOR_ID_HMAC_SECRET: 'ab'.repeat(32), VISITOR_COOKIE_SECURE: 'false' });
    const enqueue = vi.spyOn(app, 'enqueueClick');cache.get.mockResolvedValueOnce(JSON.stringify(mapping));
    try {
      const first = await app.inject({ url: '/Ab123Z?src=qr', headers: { cookie: 'session=does-not-authenticate-visitors', 'x-forwarded-for': '8.8.8.8', 'x-visitor-country': 'IN' } });
      expect(first.statusCode).toBe(302);const token = String(first.headers['set-cookie']).match(/^vid=([a-f0-9]{64});/)?.[1];expect(token).toBeDefined();
      const event = enqueue.mock.calls[0]?.[0];expect(event).toMatchObject({ country: 'Unknown', visitorId: expect.stringMatching(/^[a-f0-9]{64}$/), source: 'qr' });expect(JSON.stringify(event)).not.toContain(token!);expect(JSON.stringify(event)).not.toContain('8.8.8.8');expect(execute).not.toHaveBeenCalled();
      const second = await app.inject({ url: '/Ab123Z', headers: { cookie: `vid=${token}` } });
      expect(second.statusCode).toBe(302);expect(second.headers['set-cookie']).toBeUndefined();expect(execute).toHaveBeenCalledTimes(1);expect(enqueue.mock.calls[1]?.[0].visitorId).toBe(event?.visitorId);
      expect(clickEventSchema.safeParse(event).success).toBe(true);
      const head = await app.inject({ method: 'HEAD', url: '/Ab123Z' });expect(head.headers['set-cookie']).toBeUndefined();expect(enqueue).toHaveBeenCalledTimes(2);
      execute.mockResolvedValueOnce(null);const missing = await app.inject('/NotFound');expect(missing.statusCode).toBe(404);expect(missing.headers['set-cookie']).toBeUndefined();
      const count = enqueue.mock.calls.length;execute.mockResolvedValueOnce({ longUrl: mapping.longUrl, isActive: false });expect((await app.inject('/Disabled')).statusCode).toBe(410);expect(enqueue).toHaveBeenCalledTimes(count);
    } finally { await app.close(); }
  });
  it('trusts only the configured gateway hop for IPs and ignores arbitrary country headers', async () => {
    const { app, cache } = setup({}, { TRUSTED_GATEWAY_HOST: 'localhost' });cache.get.mockResolvedValue(JSON.stringify(mapping));
    const enqueue = vi.spyOn(app, 'enqueueClick');const ips: string[] = [];app.addHook('onRequest', async request => { ips.push(request.ip); });
    try {
      await app.inject({ url: '/Ab123Z', remoteAddress: '127.0.0.1', headers: { 'x-visitor-country': 'IN', 'x-forwarded-for': '8.8.8.8' } });expect(enqueue.mock.calls.at(-1)?.[0].country).toBe('Unknown');expect(ips.at(-1)).toBe('8.8.8.8');
      for (const country of ['ZZ', 'T1', 'india', 'IN,US']) {
        await app.inject({ url: '/Ab123Z', remoteAddress: '127.0.0.1', headers: { 'x-visitor-country': country } });expect(enqueue.mock.calls.at(-1)?.[0].country).toBe('Unknown');
      }
      await app.inject({ url: '/Ab123Z', remoteAddress: '192.168.1.9', headers: { 'x-visitor-country': 'IN', 'x-forwarded-for': '8.8.8.8' } });expect(enqueue.mock.calls.at(-1)?.[0].country).toBe('Unknown');expect(ips.at(-1)).toBe('192.168.1.9');
    } finally { await app.close(); }
  });
});

 it('records actual cache outcomes/fallbacks and inactive/expired redirects without Prometheus', async () => {
   const { app, cache, execute, findOne } = setup();
   try {
     cache.get.mockResolvedValueOnce(JSON.stringify(mapping));
     expect((await app.inject('/Ab123Z')).statusCode).toBe(302);
     expect(findOne).not.toHaveBeenCalled();
     execute.mockResolvedValueOnce(null);
     expect((await app.inject('/Absent')).statusCode).toBe(404);
     cache.get.mockRejectedValueOnce(new Error('offline'));
     execute.mockResolvedValueOnce({ longUrl: mapping.longUrl, isActive: false });
     expect((await app.inject('/Inactv')).statusCode).toBe(410);
     execute.mockResolvedValueOnce({ longUrl: mapping.longUrl, isActive: true, expiresAt: new Date('2000-01-01') });
     expect((await app.inject('/Expire')).statusCode).toBe(410);
     const text = (await app.inject('/metrics')).body;
     expect(text).toContain('url_mongodb_fallback_total{service="redirect-service"} 3');
     for (const result of ['success', 'not_found', 'inactive', 'expired']) expect(text).toContain('url_redirects_total{result="'+result+'",service="redirect-service"} 1');
     for (const result of ['hit', 'miss', 'error']) expect(text).toContain('operation="get",result="'+result+'"');
   } finally { await app.close(); }
 });
