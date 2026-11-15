import { describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';

const mongo = { MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test' };
const env = parseEnv({ ...mongo, NODE_ENV: 'test' });
const fakeDatabase = () => ({
  initialize: vi.fn(), connect: vi.fn(async () => {}),
  isConnected: vi.fn(() => true), disconnect: vi.fn(async () => {}),
  getConnection: vi.fn(() => { throw new Error('Health checks must not query MongoDB'); }),
});

const fakeCache = () => ({ initialize: vi.fn(), connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}), get: vi.fn(async () => null), set: vi.fn(async () => {}), del: vi.fn(async () => {}) });

describe('redirect-service', () => {
  it('starts with MongoDB-backed readiness when Redis is unavailable and closes both dependencies', async () => {
    const database = fakeDatabase();
    const cache = fakeCache();
    cache.connect.mockRejectedValueOnce(new Error('private Redis URL'));
    const app = buildApp({ logger: false }, env, database, cache);
    try {
      expect((await app.inject('/health')).statusCode).toBe(200);
      expect((await app.inject('/ready')).statusCode).toBe(200);
      expect(cache.connect).toHaveBeenCalledTimes(1);
      expect(cache.get).not.toHaveBeenCalled();
      expect(database.getConnection).not.toHaveBeenCalled();
      expect((await app.inject('/bad!')).statusCode).toBe(400);
    } finally { await app.close(); }
    expect(cache.disconnect).toHaveBeenCalledTimes(1);
    expect(database.disconnect).toHaveBeenCalledTimes(1);
  });

  it('attempts MongoDB shutdown even if Redis cleanup fails', async () => {
    const database = fakeDatabase();
    const cache = fakeCache();
    const app = buildApp({ logger: false }, env, database, cache);
    await app.ready();
    cache.disconnect.mockRejectedValueOnce(new Error('Redis close failed'));
    await expect(app.close()).rejects.toThrow('Dependency cleanup failed');
    expect(database.disconnect).toHaveBeenCalledTimes(1);
  });

  it('validates Redis settings without making Analytics or Code Generation depend on Redis', () => {
    expect(parseEnv(mongo)).toMatchObject({ REDIS_URL: 'redis://localhost:6379', REDIS_CONNECT_TIMEOUT_MS: 1000, REDIS_COMMAND_TIMEOUT_MS: 200, URL_CACHE_TTL_SECONDS: 3600 });
    for (const values of [
      { REDIS_URL: 'http://localhost' }, { REDIS_URL: 'redis://localhost/not-a-db' }, { REDIS_URL: 'redis://localhost?secret=1' },
      { REDIS_CONNECT_TIMEOUT_MS: '0' }, { REDIS_CONNECT_TIMEOUT_MS: '60001' }, { REDIS_COMMAND_TIMEOUT_MS: '-1' },
      { REDIS_COMMAND_TIMEOUT_MS: '1.5' }, { URL_CACHE_TTL_SECONDS: '0' },
    ]) expect(() => parseEnv({ ...mongo, ...values })).toThrow('Invalid environment configuration');
    expect(parseEnv({ ...mongo, REDIS_URL: 'rediss://user:password@localhost:6380/2' }).REDIS_URL).toBe('rediss://user:password@localhost:6380/2');
  });

  it('keeps health lightweight and reflects current database state in readiness', async () => {
    const database = fakeDatabase();
    const app = buildApp({ logger: false }, env, database, fakeCache());
    try {
      const health = await app.inject('/health');
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', service: 'redirect-service' });
      expect(health.headers['x-request-id']).toBeTruthy();
      expect((await app.inject('/ready')).statusCode).toBe(200);
      expect(database.connect).toHaveBeenCalledTimes(1);
      database.isConnected.mockReturnValue(false);
      const ready = await app.inject('/ready');
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toEqual({ status: 'not_ready', service: 'redirect-service' });
      expect((await app.inject('/health')).statusCode).toBe(200);
      expect((await app.inject('/unmatched/path')).statusCode).toBe(404);
      expect(database.connect).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
    expect(database.disconnect).toHaveBeenCalledTimes(1);
  });

  it('blocks startup on database failure and still attempts cleanup', async () => {
    const database = fakeDatabase();
    database.isConnected.mockReturnValue(false);
    database.connect.mockRejectedValueOnce(new Error('MongoDB connection failed'));
    const app = buildApp({ logger: false }, env, database, fakeCache());
    await expect(app.ready()).rejects.toThrow('MongoDB connection failed');
    expect(app.server.listening).toBe(false);
    try { await app.close(); } finally {
      expect(database.disconnect).toHaveBeenCalledTimes(1);
    }
  });

  it('requires MongoDB settings while preserving independent ports and HTTP configuration', () => {
    expect(() => parseEnv({})).toThrow('MONGODB_URI');
    expect(() => parseEnv({ MONGODB_URI: mongo.MONGODB_URI })).toThrow('MONGODB_DB_NAME');
    expect(parseEnv(mongo).PORT).toBe(3001);
    expect(parseEnv({ ...mongo, PORT: '4321', LOG_LEVEL: 'warn' })).toMatchObject({ PORT: 4321, LOG_LEVEL: 'warn', MONGODB_MAX_POOL_SIZE: 10 });
    expect(parseEnv({ ...mongo, REDIRECT_SERVICE_PORT: '4322' }).PORT).toBe(4322);
    expect(parseEnv({ ...mongo, PORT: '4323', REDIRECT_SERVICE_PORT: '4322' }).PORT).toBe(4323);
    expect(() => parseEnv({ ...mongo, MONGODB_MIN_POOL_SIZE: '11' })).toThrow('MONGODB_MIN_POOL_SIZE');
    expect(() => parseEnv({ ...mongo, PORT: 'invalid-secret-value' })).toThrow('PORT');
  });
});
