import { describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';

const mongo = { MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test' };
const env = parseEnv({ ...mongo, NODE_ENV: 'test' });
const fakeDatabase = () => ({
  initialize: vi.fn(), connect: vi.fn(async () => {}),
  isConnected: vi.fn(() => true), disconnect: vi.fn(async () => {}),
});

describe('code-generation-service', () => {
  it('keeps health lightweight and reflects current database state in readiness', async () => {
    const database = fakeDatabase();
    const app = buildApp({ logger: false }, env, database);
    try {
      const health = await app.inject('/health');
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', service: 'code-generation-service' });
      expect(health.headers['x-request-id']).toBeTruthy();
      expect((await app.inject('/ready')).statusCode).toBe(200);
      expect(database.connect).toHaveBeenCalledTimes(1);
      database.isConnected.mockReturnValue(false);
      const ready = await app.inject('/ready');
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toEqual({ status: 'not_ready', service: 'code-generation-service' });
      expect((await app.inject('/health')).statusCode).toBe(200);
      expect((await app.inject('/unknown')).statusCode).toBe(404);
      expect(database.connect).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
    expect(database.disconnect).toHaveBeenCalledTimes(1);
  });

  it('blocks startup on database failure and still attempts cleanup', async () => {
    const database = fakeDatabase();
    database.isConnected.mockReturnValue(false);
    database.connect.mockRejectedValueOnce(new Error('MongoDB connection failed'));
    const app = buildApp({ logger: false }, env, database);
    await expect(app.ready()).rejects.toThrow('MongoDB connection failed');
    expect(app.server.listening).toBe(false);
    try { await app.close(); } finally {
      expect(database.disconnect).toHaveBeenCalledTimes(1);
    }
  });

  it('requires MongoDB settings while preserving independent ports and HTTP configuration', () => {
    expect(() => parseEnv({})).toThrow('MONGODB_URI');
    expect(() => parseEnv({ MONGODB_URI: mongo.MONGODB_URI })).toThrow('MONGODB_DB_NAME');
    expect(parseEnv(mongo).PORT).toBe(3002);
    expect(parseEnv({ ...mongo, PORT: '4321', LOG_LEVEL: 'warn' })).toMatchObject({ PORT: 4321, LOG_LEVEL: 'warn', MONGODB_MAX_POOL_SIZE: 10 });
    expect(parseEnv({ ...mongo, CODE_GENERATION_SERVICE_PORT: '4322' }).PORT).toBe(4322);
    expect(parseEnv({ ...mongo, PORT: '4323', CODE_GENERATION_SERVICE_PORT: '4322' }).PORT).toBe(4323);
    expect(() => parseEnv({ ...mongo, MONGODB_MIN_POOL_SIZE: '11' })).toThrow('MONGODB_MIN_POOL_SIZE');
    expect(() => parseEnv({ ...mongo, PORT: 'invalid-secret-value' })).toThrow('PORT');
  });
});
