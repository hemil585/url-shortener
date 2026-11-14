import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnvironment, validateEnvironment } from '@repo/config/env';
import { mongoDBEnvSchema } from '@repo/config/mongodb';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoDB, mongodb } from './mongodb.js';
import type { MongoDBConfig } from '@repo/config/mongodb';

const config: MongoDBConfig = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017',
  MONGODB_DB_NAME: 'unit_test',
  MONGODB_MAX_POOL_SIZE: 10,
  MONGODB_MIN_POOL_SIZE: 0,
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: 5000,
};
let connection: Connection;
let state: Connection['readyState'] = 0;

beforeEach(() => {
  connection = mongoose.createConnection();
  state = 0;
  vi.spyOn(connection, 'readyState', 'get').mockImplementation(() => state);
  vi.spyOn(mongoose, 'createConnection').mockReturnValue(connection);
  vi.spyOn(connection, 'openUri').mockImplementation(async () => { state = 1; return connection; });
  vi.spyOn(connection, 'close').mockImplementation(async () => { state = 0; });
});
afterEach(async () => {
  await mongodb.disconnect();
  vi.restoreAllMocks();
  await connection.destroy();
});

describe('MongoDB singleton lifecycle', () => {
  it('reuses one singleton, connection attempt, and pool for concurrent calls', async () => {
    expect(MongoDB.getInstance()).toBe(mongodb);
    expect(mongoose.createConnection).not.toHaveBeenCalled();
    mongodb.initialize(config);
    const first = mongodb.connect();
    const second = mongodb.connect();
    expect(first).toBe(second);
    expect(await first).toBe(connection);
    expect(await mongodb.connect()).toBe(connection);
    expect(mongoose.createConnection).toHaveBeenCalledTimes(1);
    expect(connection.openUri).toHaveBeenCalledExactlyOnceWith(config.MONGODB_URI, {
      dbName: 'unit_test', maxPoolSize: 10, minPoolSize: 0, serverSelectionTimeoutMS: 5000,
      autoIndex: false, autoCreate: false, bufferCommands: false,
    });
    expect(mongodb.getConnection()).toBe(connection);
    expect(mongodb.isConnected()).toBe(true);
  });

  it('passes file-configured MongoDB settings to the actual Mongoose connection call', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mongo-env-'));
    try {
      const file = join(directory, '.env');
      writeFileSync(file, [
        'MONGODB_URI=mongodb://127.0.0.1:27018', 'MONGODB_DB_NAME=custom_test',
        'MONGODB_MAX_POOL_SIZE=7', 'MONGODB_MIN_POOL_SIZE=2', 'MONGODB_SERVER_SELECTION_TIMEOUT_MS=1234',
      ].join('\n'));
      const env = validateEnvironment(mongoDBEnvSchema, loadEnvironment([pathToFileURL(file)], {}));
      mongodb.initialize(env);
      await mongodb.connect();
      expect(connection.openUri).toHaveBeenCalledExactlyOnceWith('mongodb://127.0.0.1:27018', {
        dbName: 'custom_test', maxPoolSize: 7, minPoolSize: 2, serverSelectionTimeoutMS: 1234,
        autoIndex: false, autoCreate: false, bufferCommands: false,
      });
    } finally { rmSync(directory, { recursive: true }); }
  });

  it('rejects invalid and conflicting initialization without printing settings', async () => {
    expect(() => mongodb.initialize({ ...config, MONGODB_MIN_POOL_SIZE: 11 })).toThrow('MONGODB_MIN_POOL_SIZE');
    await expect(mongodb.connect()).rejects.toThrow('initialized');
    mongodb.initialize(config);
    expect(() => mongodb.initialize({ ...config })).not.toThrow();
    expect(() => mongodb.initialize({ ...config, MONGODB_URI: 'mongodb://secret:password@other-host' })).toThrow('different settings');
    expect(mongoose.createConnection).not.toHaveBeenCalled();
  });

  it('sanitizes failed initial connection and permits reinitialization', async () => {
    vi.mocked(connection.openUri).mockRejectedValueOnce(new Error('secret MongoDB URI or password'));
    mongodb.initialize(config);
    await expect(mongodb.connect()).rejects.toThrow(/^MongoDB connection failed$/);
    expect(connection.close).toHaveBeenCalledTimes(1);
    expect(mongodb.getState()).toBe(0);
    mongodb.initialize({ ...config, MONGODB_DB_NAME: 'retry_test' });
    await mongodb.connect();
    expect(mongodb.isConnected()).toBe(true);
    expect(connection.openUri).toHaveBeenCalledTimes(2);
  });

  it('uses driver reconnection state and removes its listeners on disconnect', async () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    mongodb.initialize(config, log);
    await mongodb.connect();
    state = 0;
    expect(mongodb.isConnected()).toBe(false);
    await expect(mongodb.connect()).rejects.toThrow('temporarily disconnected');
    connection.emit('error', new Error('secret URI'));
    state = 1;
    connection.emit('reconnected');
    expect(mongodb.isConnected()).toBe(true);
    expect(connection.openUri).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('secret');
    await mongodb.disconnect();
    expect(mongodb.getState()).toBe(0);
    expect(connection.listenerCount('reconnected')).toBe(0);
    expect(connection.listenerCount('error')).toBe(0);
    expect(() => mongodb.getConnection()).toThrow('no managed connection');
  });

  it('waits for an in-flight connection before disconnecting and shares cleanup', async () => {
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(connection.openUri).mockImplementation(async () => { await waiting; state = 1; return connection; });
    mongodb.initialize(config);
    const connecting = mongodb.connect();
    const first = mongodb.disconnect();
    expect(mongodb.disconnect()).toBe(first);
    await expect(mongodb.connect()).rejects.toThrow('shutting down');
    expect(() => mongodb.initialize(config)).toThrow('shutting down');
    release();
    await connecting;
    await first;
    expect(connection.close).toHaveBeenCalledTimes(1);
    expect(mongodb.isConnected()).toBe(false);
  });

  it('retains failed cleanup so it can be retried without opening another pool', async () => {
    mongodb.initialize(config);
    await mongodb.connect();
    vi.mocked(connection.close).mockRejectedValueOnce(new Error('private driver error'));
    await expect(mongodb.disconnect()).rejects.toThrow(/^MongoDB disconnect failed$/);
    await expect(mongodb.connect()).rejects.toThrow('cleanup must complete');
    await mongodb.disconnect();
    expect(mongodb.getState()).toBe(0);
    expect(connection.close).toHaveBeenCalledTimes(2);
  });
});
