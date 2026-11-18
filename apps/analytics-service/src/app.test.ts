import { describe, expect, it, vi } from 'vitest';
import { buildApp as actualBuildApp } from './app.js';
import { parseEnv as parseActualEnv } from './config/env.js';
const mongo = { MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test' };
const parseEnv = (values: Record<string, string | undefined>) => parseActualEnv({ ...mongo, ...values });

const buildApp = (options = {}, env = parseEnv({}), ready: () => boolean = () => true) => actualBuildApp(options, env, ready, { initialize: vi.fn(), connect: vi.fn(async () => { }), disconnect: vi.fn(async () => { }), isConnected: () => true, getConnection: () => { throw new Error('No model needed for health'); } });

describe('analytics-service', () => {
  it('never accepts an analytics visitor cookie as session authentication', async () => {
    const app = buildApp({ logger: false });
    try { expect((await app.inject({ url: '/api/v1/analytics/Ab123Z/overview', headers: { cookie: 'vid=' + 'ab'.repeat(32) } })).statusCode).toBe(401); }
    finally { await app.close(); }
  });
  it('keeps liveness independent while readiness follows ingestion availability', async () => {
    let ready = false;
    const app = buildApp({ logger: false }, parseEnv({}), () => ready);
    try {
      expect((await app.inject('/health')).statusCode).toBe(200);
      expect((await app.inject('/ready')).statusCode).toBe(503);
      ready = true; expect((await app.inject('/ready')).statusCode).toBe(200);
      ready = false; expect((await app.inject('/ready')).statusCode).toBe(503);
    } finally { await app.close(); }
  });
  it('exposes liveness and readiness after initialization and closes cleanly', async () => {
    const app = buildApp({ logger: false });
    try {
      const health = await app.inject('/health');
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', service: 'analytics-service' });
      expect(health.headers['x-request-id']).toBeTruthy();
      const ready = await app.inject('/ready');
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: 'ready', service: 'analytics-service' });
      expect((await app.inject('/unknown')).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('parses its own default port and validates configuration', () => {
    expect(parseEnv({}).PORT).toBe(3003);
    expect(parseEnv({ NODE_ENV: 'test', PORT: '4321', HOST: '127.0.0.1', LOG_LEVEL: 'warn' }))
      .toMatchObject({ NODE_ENV: 'test', PORT: 4321, HOST: '127.0.0.1', LOG_LEVEL: 'warn' });
    expect(parseEnv({ ANALYTICS_SERVICE_PORT: '4322' }).PORT).toBe(4322);
    expect(parseEnv({ PORT: '4323', ANALYTICS_SERVICE_PORT: '4322' }).PORT).toBe(4323);
    expect(() => parseEnv({ PORT: 'invalid-secret-value' })).toThrow('PORT');
  });
});

describe('ownership database lifecycle', () => {
  it('keeps liveness and ingestion independent during MongoDB retry and clears retry work on shutdown', async () => {
    vi.useFakeTimers(); let connected = false;
    const database = { initialize: vi.fn(), connect: vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockImplementation(async () => { connected = true; }), disconnect: vi.fn(async () => { }), isConnected: () => connected, getConnection: () => { throw new Error('Not queried'); } };
    const app = actualBuildApp({ logger: false }, parseEnv({}), () => true, database);
    try {
      await app.ready(); await vi.advanceTimersByTimeAsync(1);
      expect((await app.inject('/health')).statusCode).toBe(200); expect((await app.inject('/ready')).statusCode).toBe(503);
      await vi.advanceTimersByTimeAsync(5000); expect(database.connect).toHaveBeenCalledTimes(2); expect((await app.inject('/ready')).statusCode).toBe(200);
      await app.close(); expect(database.disconnect).toHaveBeenCalledTimes(1); await vi.advanceTimersByTimeAsync(10000); expect(database.connect).toHaveBeenCalledTimes(2);
    } finally { await app.close(); vi.useRealTimers(); }
  });
});
