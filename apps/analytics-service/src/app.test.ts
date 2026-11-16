import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';

describe('analytics-service', () => {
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
