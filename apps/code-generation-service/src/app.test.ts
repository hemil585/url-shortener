import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';

describe('code-generation-service', () => {
  it('exposes liveness and readiness after initialization and closes cleanly', async () => {
    const app = buildApp({ logger: false });
    try {
      const health = await app.inject('/health');
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', service: 'code-generation-service' });
      expect(health.headers['x-request-id']).toBeTruthy();
      const ready = await app.inject('/ready');
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: 'ready', service: 'code-generation-service' });
      expect((await app.inject('/unknown')).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('parses its own default port and validates configuration', () => {
    expect(parseEnv({}).PORT).toBe(3002);
    expect(parseEnv({ NODE_ENV: 'test', PORT: '4321', HOST: '127.0.0.1', LOG_LEVEL: 'warn' }))
      .toEqual({ NODE_ENV: 'test', PORT: 4321, HOST: '127.0.0.1', LOG_LEVEL: 'warn' });
    expect(parseEnv({ CODE_GENERATION_SERVICE_PORT: '4322' }).PORT).toBe(4322);
    expect(parseEnv({ PORT: '4323', CODE_GENERATION_SERVICE_PORT: '4322' }).PORT).toBe(4323);
    expect(() => parseEnv({ PORT: 'invalid-secret-value' })).toThrow('PORT');
  });
});
