import { hashSessionToken } from '@repo/utils/session';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as databasePackage from '@repo/database';
import { buildApp } from '../app.js';
import { parseEnv } from '../config/env.js';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const aliasConflict = new Error('private duplicate-key details');
const otherDuplicate = new Error('private duplicate _id');
const networkFailure = new Error('mongodb://user:password@private-host');

function setup() {
  const env = parseEnv({
    NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test',
    SHORT_CODE_PERMUTATION_KEY: '01'.repeat(32), SHORT_URL_BASE: 'https://sho.rt///',
    COUNTER_BLOCK_SIZE: '100', COUNTER_PREFETCH_THRESHOLD: '0',
  });
  const stored = new Map<string, Record<string, unknown>>();
  const insert = vi.fn(async (input: Record<string, unknown>) => {
    const code = input.shortCode as string;
    if (stored.has(code)) throw aliasConflict;
    const document = { ...input, _id: String(stored.size + 1), createdAt: new Date(), updatedAt: new Date() };
    stored.set(code, document);
    return document;
  });
  const exists = vi.fn((filter: { shortCode: string }) => ({ maxTimeMS: () => ({ exec: async () => stored.has(filter.shortCode) ? { _id: 'private-id' } : null }) }));
  const find = vi.fn((filter: { sessionId: string }) => ({ select: () => ({ sort: () => ({ limit: (limit: number) => ({ maxTimeMS: () => ({ lean: () => ({ exec: async () => [...stored.values()].filter(row => row.sessionId === filter.sessionId).reverse().slice(0, limit).map((row, index) => ({ ...row, _id: String(index + 1).padStart(24, '0') })) }) }) }) }) }) }));
  const model = { create: insert, exists, find } as unknown as ReturnType<typeof databasePackage.getUrlModel>;
  const getModel = vi.spyOn(databasePackage, 'getUrlModel').mockReturnValue(model);
  vi.spyOn(databasePackage, 'isShortCodeConflict').mockImplementation(error => error === aliasConflict);
  vi.spyOn(databasePackage, 'isDatabaseUnavailable').mockImplementation(error => error === networkFailure);
  const connection = {} as ReturnType<typeof databasePackage.mongodb.getConnection>;
  const database = {
    initialize: vi.fn(), connect: vi.fn(async () => { }), disconnect: vi.fn(async () => { }),
    isConnected: vi.fn(() => true), getConnection: vi.fn(() => connection),
  };
  let highest = 0n;
  const reserve = vi.fn((_: unknown, update: { $inc: { value: bigint } }) => ({
    async exec() { highest += update.$inc.value; return { value: highest }; },
  }));
  vi.spyOn(databasePackage, 'getCounterModel').mockReturnValue({ findOneAndUpdate: reserve } as unknown as ReturnType<typeof databasePackage.getCounterModel>);
  const owner = '0123456789abcdef01234567';
  const sessions = { find: vi.fn(async (hash: string) => hash === hashSessionToken('a'.repeat(43)) ? { id: owner, expiresAt: new Date('2099-01-01') } : hash === hashSessionToken('b'.repeat(43)) ? { id: '1123456789abcdef01234567', expiresAt: new Date('2099-01-01') } : null), create: vi.fn(async () => ({ id: owner, expiresAt: new Date('2099-01-01') })), revoke: vi.fn(async () => { }), owns: vi.fn(async () => true) };
  const app = buildApp({ logger: false }, env, database, sessions);
  const generate = vi.spyOn(app, 'generateShortCode');
  const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/v1/urls', payload: JSON.stringify(payload), headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie: 'session=' + 'a'.repeat(43) } });
  return { app, post, insert, stored, generate, reserve, database, getModel, exists, find };
}

describe('POST /api/v1/urls', () => {
  it('persists automatic codes with one insert and returns only public fields', async () => {
    const { app, post, insert, generate, reserve } = setup();
    try {
      const response = await post({ longUrl: 'https://example.com/products/123?q=A%2FB#details' });
      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body).toEqual({
        id: '1', shortCode: expect.stringMatching(/^[0-9a-zA-Z]{6}$/), shortUrl: `https://sho.rt/${body.shortCode}`,
        longUrl: 'https://example.com/products/123?q=A%2FB#details', createdAt: expect.any(String), expiresAt: expect.any(String), isCustomAlias: false
      });
      expect(Number.isFinite(Date.parse(body.createdAt))).toBe(true);
      expect(insert).toHaveBeenCalledExactlyOnceWith({ sessionId: '0123456789abcdef01234567', shortCode: body.shortCode, longUrl: body.longUrl, isActive: true, isCustomAlias: false, createdAt: expect.any(Date), expiresAt: expect.any(Date) });
      expect(generate).toHaveBeenCalledTimes(1);
      expect(reserve).toHaveBeenCalledTimes(1);
      expect(response.headers['x-request-id']).toBeTruthy();
    } finally { await app.close(); }
  });

  it('generates and stores 1000 distinct codes under concurrent requests using block reservations', async () => {
    const { app, post, stored, reserve, insert } = setup();
    try {
      const responses = await Promise.all(Array.from({ length: 1000 }, () => post({ longUrl: 'https://example.com' })));
      expect(responses.every(response => response.statusCode === 201)).toBe(true);
      expect(new Set(responses.map(response => response.json().shortCode)).size).toBe(1000);
      expect(stored.size).toBe(1000);
      expect(insert).toHaveBeenCalledTimes(1000);
      expect(reserve).toHaveBeenCalledTimes(10);
    } finally { await app.close(); }
  });

  it('stores case-sensitive custom aliases with the same fixed annual expiration without allocating IDs', async () => {
    const { app, post, stored, generate, reserve } = setup();
    try {
      for (const customAlias of ['MyLink', 'mylink']) {
        const response = await post({ longUrl: 'https://example.com', customAlias });
        expect(response.statusCode).toBe(201);
        expect(response.json()).toMatchObject({ shortCode: customAlias, shortUrl: `https://sho.rt/${customAlias}`, isCustomAlias: true, expiresAt: expect.any(String) });
        expect(stored.get(customAlias)?.expiresAt).toBeInstanceOf(Date);
      }
      expect(generate).not.toHaveBeenCalled();
      expect(reserve).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('keeps existing aliases unavailable, including expired and disabled documents', async () => {
    const { app, post, stored, generate } = setup();
    stored.set('oldlink', { isActive: false, expiresAt: new Date('2000-01-01') });
    try {
      const response = await post({ longUrl: 'https://example.com', customAlias: 'oldlink' });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: { code: 'ALIAS_ALREADY_EXISTS', message: 'This custom alias is already taken', requestId: response.headers['x-request-id'] } });
      expect(stored.get('oldlink')?.isActive).toBe(false);
      expect(stored.get('oldlink')?.expiresAt).toEqual(new Date('2000-01-01'));
      expect(generate).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('retries generated collisions with new IDs and never overwrites existing documents', async () => {
    const { app, post, stored, generate, insert } = setup();
    stored.set('Ab123Z', { longUrl: 'https://original.example' });
    generate.mockResolvedValueOnce('Ab123Z').mockResolvedValueOnce('Cd456X');
    try {
      const response = await post({ longUrl: 'https://example.com' });
      expect(response.statusCode).toBe(201);
      expect(response.json().shortCode).toBe('Cd456X');
      expect(generate).toHaveBeenCalledTimes(2);
      expect(insert).toHaveBeenCalledTimes(2);
      expect(stored.get('Ab123Z')?.longUrl).toBe('https://original.example');
    } finally { await app.close(); }
  });

  it('stops after three generated collisions with a sanitized server error', async () => {
    const { app, post, insert, generate } = setup();
    insert.mockRejectedValue(aliasConflict);
    try {
      const response = await post({ longUrl: 'https://example.com' });
      expect(response.statusCode).toBe(500);
      expect(response.json().error.code).toBe('INTERNAL_SERVER_ERROR');
      expect(generate).toHaveBeenCalledTimes(3);
      expect(insert).toHaveBeenCalledTimes(3);
      expect(response.body).not.toContain('duplicate');
    } finally { await app.close(); }
  });

  it('rejects invalid bodies before accessing MongoDB or allocating a code', async () => {
    const { app, post, insert, generate, getModel } = setup();
    try {
      for (const payload of [{}, { longUrl: 'javascript:alert(1)' }, { longUrl: 'https://user:secret@example.com' },
      { longUrl: 'https://example.com', customAlias: 'ADMIN' }, { longUrl: 'https://example.com', userId: 'fake-user' },
      { longUrl: 'https://example.com', expiresAt: '2000-01-01T00:00:00Z' }, { longUrl: 'https://example.com', expiresAt: '2099-01-01T00:00:00Z' }, { longUrl: 'https://example.com', unknown: true }]) {
        const response = await post(payload);
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', requestId: response.headers['x-request-id'] } });
        expect(response.body).not.toContain('secret');
      }
      expect(insert).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
      expect(getModel).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('returns 503 for known dependency failures without exposing private details', async () => {
    const { app, post, insert, generate, database } = setup();
    try {
      database.isConnected.mockReturnValue(false);
      let response = await post({ longUrl: 'https://example.com' });
      expect(response.statusCode).toBe(503);
      expect(generate).not.toHaveBeenCalled();
      expect((await app.inject('/ready')).statusCode).toBe(503);
      expect((await app.inject('/health')).statusCode).toBe(200);
      database.isConnected.mockReturnValue(true);
      expect((await app.inject('/ready')).statusCode).toBe(200);
      insert.mockRejectedValueOnce(networkFailure);
      response = await post({ longUrl: 'https://example.com' });
      expect(response.statusCode).toBe(503);
      generate.mockRejectedValueOnce(networkFailure);
      response = await post({ longUrl: 'https://example.com' });
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe('SERVICE_UNAVAILABLE');
      expect(response.body).not.toContain('password');
    } finally { await app.close(); }
  });

  it('does not retry unknown inserts or unrelated duplicate keys and never reuses a failed ID', async () => {
    const { app, post, insert, generate } = setup();
    try {
      for (const error of [otherDuplicate, new Error('private persistence failure')]) {
        insert.mockRejectedValueOnce(error);
        const response = await post({ longUrl: 'https://example.com', customAlias: 'customLink' });
        expect(response.statusCode).toBe(500);
        expect(response.json().error.code).toBe('INTERNAL_SERVER_ERROR');
        expect(response.body).not.toContain('private');
      }
      generate.mockResolvedValueOnce('Failed').mockResolvedValueOnce('New123');
      insert.mockRejectedValueOnce(new Error('insert failed'));
      expect((await post({ longUrl: 'https://example.com' })).statusCode).toBe(500);
      const response = await post({ longUrl: 'https://example.com' });
      expect(response.statusCode).toBe(201);
      expect(response.json().shortCode).toBe('New123');
      expect(generate).toHaveBeenCalledTimes(2);
    } finally { await app.close(); }
  });

  it('does not attempt persistence after an unexpected generator failure', async () => {
    const { app, post, insert, generate } = setup();
    generate.mockRejectedValueOnce(new Error('private generator internals'));
    try {
      const response = await post({ longUrl: 'https://example.com' });
      expect(response.statusCode).toBe(500);
      expect(response.body).not.toContain('private');
      expect(insert).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it.each(['2030-11-17T12:30:01.123Z', '2028-02-29T12:30:01.123Z'])('assigns a UTC calendar year for codes and aliases at %s', async timestamp => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(timestamp));
    const { app, post, stored } = setup();
    const expected = timestamp.startsWith('2028') ? '2029-02-28T12:30:01.123Z' : '2031-11-17T12:30:01.123Z';
    try {
      for (const input of [{ longUrl: 'https://example.com' }, { longUrl: 'https://example.com', customAlias: 'annualAlias' }]) {
        const response = await post(input); expect(response.statusCode).toBe(201);
        expect(response.json().createdAt).toBe(timestamp); expect(response.json().expiresAt).toBe(expected);
        expect(stored.get(response.json().shortCode)?.expiresAt).toEqual(new Date(expected));
      }
    } finally { await app.close(); }
  });
});

describe('GET alias availability', () => {
  it('checks indexed case-sensitive existence including expired/disabled records without writes or ID allocation', async () => {
    const { app, stored, exists, insert, generate } = setup();
    stored.set('TakenAlias', { isActive: false, expiresAt: new Date('2000-01-01'), longUrl: 'https://private.example' });
    try {
      for (const [alias, available] of [['NewAlias', true], ['TakenAlias', false], ['takenalias', true]] as const) {
        const response = await app.inject('/api/v1/urls/alias-availability?alias=' + alias);
        expect(response.statusCode).toBe(200); expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json()).toEqual(available ? { alias, available } : { alias, available, reason: 'ALREADY_EXISTS' });
        expect(exists).toHaveBeenLastCalledWith({ shortCode: alias }); expect(response.body).not.toContain('private');
      }
      expect(insert).not.toHaveBeenCalled(); expect(generate).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('rejects reserved, invalid, missing, duplicated and unknown query fields before lookup', async () => {
    const { app, exists } = setup();
    try {
      for (const query of ['alias=ADMIN', 'alias=abc', 'alias=bad!', '', 'alias=GoodAlias&extra=1', 'alias=First&alias=Second']) {
        expect((await app.inject('/api/v1/urls/alias-availability?' + query)).statusCode).toBe(400);
      }
      expect(exists).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('returns a sanitized dependency error when MongoDB is unavailable', async () => {
    const { app, database, exists } = setup(); await app.ready(); database.isConnected.mockReturnValue(false);
    try { const response = await app.inject('/api/v1/urls/alias-availability?alias=GoodAlias'); expect(response.statusCode).toBe(503); expect(exists).not.toHaveBeenCalled(); }
    finally { await app.close(); }
  });
});

describe('session URL ownership', () => {
  it('rejects missing sessions and CSRF creation before allocating IDs', async () => {
    const { app, generate, insert } = setup();
    try {
      const payload = { longUrl: 'https://example.com' };
      expect((await app.inject({ method: 'POST', url: '/api/v1/urls', headers: { origin: 'http://localhost:3000' }, payload })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/v1/urls', headers: { origin: 'https://attacker.example', cookie: 'session=' + 'a'.repeat(43) }, payload })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/api/v1/urls', headers: { origin: 'http://localhost:3000', cookie: 'vid=' + 'ab'.repeat(32) }, payload })).statusCode).toBe(401);
      expect(generate).not.toHaveBeenCalled(); expect(insert).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('lists only session-owned links with bounded pagination and never returns owner identifiers', async () => {
    const { app, post, find } = setup();
    try {
      await post({ longUrl: 'https://example.com/one' }); await post({ longUrl: 'https://example.com/two' });
      const owner = await app.inject({ url: '/api/v1/urls?limit=1', headers: { cookie: 'session=' + 'a'.repeat(43) } });
      expect(owner.statusCode).toBe(200); expect(owner.json().items).toHaveLength(1); expect(owner.json().nextCursor).toEqual(expect.any(String)); expect(owner.body).not.toContain('sessionId'); expect(owner.body).not.toContain('token');
      const other = await app.inject({ url: '/api/v1/urls', headers: { cookie: 'session=' + 'b'.repeat(43) } }); expect(other.json().items).toEqual([]);
      expect(find).toHaveBeenLastCalledWith({ sessionId: '1123456789abcdef01234567' });
      expect((await app.inject('/api/v1/urls')).statusCode).toBe(401);
      expect((await app.inject({ url: '/api/v1/urls?limit=1000', headers: { cookie: 'session=' + 'a'.repeat(43) } })).statusCode).toBe(400);
      expect((await app.inject({ url: '/api/v1/urls?cursor=bad', headers: { cookie: 'session=' + 'a'.repeat(43) } })).statusCode).toBe(400);
    } finally { await app.close(); }
  });
});

 it('records authoritative creation, alias, session and reservation results once', async () => {
   const { app, post } = setup();
   try {
     expect((await post({ longUrl: 'https://example.com', customAlias: 'metricLink' })).statusCode).toBe(201);
     expect((await post({ longUrl: 'https://example.com', customAlias: 'metricLink' })).statusCode).toBe(409);
     expect((await post({ longUrl: 'invalid' })).statusCode).toBe(400);
     expect((await post({ longUrl: 'https://example.com' })).statusCode).toBe(201);
     await app.inject('/api/v1/urls/alias-availability?alias=metricLink');
     await app.inject('/api/v1/urls/alias-availability?alias=availableLink');
     await app.inject('/api/v1/urls/alias-availability?alias=x');
     await app.inject('/api/v1/session');
     const text = (await app.inject('/metrics')).body;
     for (const result of ['success', 'alias_conflict', 'validation_error']) expect(text).toContain('url_creations_total{result="'+result+'"');
     for (const result of ['available', 'unavailable', 'invalid']) expect(text).toContain('url_alias_checks_total{result="'+result+'"');
     expect(text).toContain('session_operations_total{operation="validate",result="success"');
     expect(text).toContain('counter_range_allocations_total{result="success"');
   } finally { await app.close(); }
 });

it('tracks a failed atomic range reservation as a failed creation', async () => {
  const { app, post, reserve } = setup();
  reserve.mockImplementationOnce(() => ({ async exec() { throw new Error('offline'); } }));
  try {
    expect((await post({ longUrl: 'https://example.com' })).statusCode).toBe(500);
    const text = (await app.inject('/metrics')).body;
    expect(text).toContain('counter_range_allocations_total{result="failure",service="code-generation-service"} 1');
    expect(text).toContain('url_creations_total{result="server_error",service="code-generation-service"} 1');
  } finally { await app.close(); }
});
