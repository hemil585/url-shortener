import { describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';
import * as databasePackage from '@repo/database';

const mongo = { MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test', SHORT_CODE_PERMUTATION_KEY: '01'.repeat(32) };
const env = parseEnv({ ...mongo, NODE_ENV: 'test' });
const fakeDatabase = () => ({
  initialize: vi.fn(), connect: vi.fn(async () => {}),
  isConnected: vi.fn(() => true), disconnect: vi.fn(async () => {}),
  getConnection: vi.fn(() => { throw new Error('Health checks must not access models'); }),
});

describe('code-generation-service', () => {
  it('exposes code generation through POST only in development', async () => {
    const app = buildApp({ logger: false }, parseEnv({ ...mongo, NODE_ENV: 'development' }), fakeDatabase());
    const generate = vi.spyOn(app, 'generateShortCode').mockResolvedValue('aB123Z');
    try {
      const response = await app.inject({ method: 'POST', url: '/test/short-code' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ shortCode: 'aB123Z' });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-request-id']).toBeTruthy();
      expect(generate).toHaveBeenCalledTimes(1);
      expect((await app.inject('/test/short-code')).statusCode).toBe(404);
      expect(generate).toHaveBeenCalledTimes(1);
      generate.mockRejectedValueOnce(new Error('Private database details'));
      const failed = await app.inject({ method: 'POST', url: '/test/short-code' });
      expect(failed.statusCode).toBe(500);
      expect(failed.json().error.code).toBe('INTERNAL_SERVER_ERROR');
      expect(failed.body).not.toContain('Private database details');
    } finally { await app.close(); }
  });

  it.each(['production', 'test'])('does not register the testing endpoint in %s', async environment => {
    const app = buildApp({ logger: false }, parseEnv({ ...mongo, NODE_ENV: environment }), fakeDatabase());
    const generate = vi.spyOn(app, 'generateShortCode');
    try {
      expect((await app.inject({ method: 'POST', url: '/test/short-code' })).statusCode).toBe(404);
      expect(generate).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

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
    expect(database.getConnection).not.toHaveBeenCalled();
    await expect(app.generateShortCode()).rejects.toThrow('closed');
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

  it('shares the existing connection and waits for prefetch before disconnecting', async () => {
    const connection = {} as ReturnType<typeof databasePackage.mongodb.getConnection>;
    const database = { ...fakeDatabase(), getConnection: vi.fn(() => connection) };
    let completePrefetch!: (result: { value: bigint }) => void;
    const pending = new Promise<{ value: bigint }>(resolve => { completePrefetch = resolve; });
    const execute = vi.fn().mockResolvedValueOnce({ value: 2n }).mockReturnValueOnce(pending);
    const model = { findOneAndUpdate: vi.fn(() => ({ exec: execute })) } as unknown as ReturnType<typeof databasePackage.getCounterModel>;
    const getModel = vi.spyOn(databasePackage, 'getCounterModel').mockReturnValue(model);
    const app = buildApp({ logger: false }, parseEnv({ ...mongo, NODE_ENV: 'test', COUNTER_BLOCK_SIZE: '2', COUNTER_PREFETCH_THRESHOLD: '0.5' }), database);
    try {
      await app.ready();
      expect(getModel).not.toHaveBeenCalled();
      expect(await app.generateShortCode()).toMatch(/^[0-9a-zA-Z]{6}$/);
      await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
      expect(getModel).toHaveBeenCalledWith(connection);
      const closing = app.close();
      await new Promise(resolve => setImmediate(resolve));
      expect(database.disconnect).not.toHaveBeenCalled();
      completePrefetch({ value: 4n });
      await closing;
      expect(database.disconnect).toHaveBeenCalledTimes(1);
      await expect(app.generateShortCode()).rejects.toThrow('closed');
    } finally {
      completePrefetch({ value: 4n });
      await app.close();
      getModel.mockRestore();
    }
  });
});
