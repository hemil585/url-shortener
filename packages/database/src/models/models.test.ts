import mongoose from 'mongoose';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { getUrlModel, urlSchema } from './url.js';
import { getCounterModel, counterSchema, initializeCounter } from './counter.js';
import { getSessionModel, sessionSchema } from './session.js';
import { initializeIndexes } from '../indexes.js';

const connection = mongoose.createConnection();
const Url = getUrlModel(connection);
const Counter = getCounterModel(connection);
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await connection.destroy(); });

describe('URL model', () => {
  it('creates URL mappings with MongoDB dates, defaults, and Mongoose timestamps', async () => {
    const insert = vi.spyOn(Url.collection, 'insertOne').mockImplementation(async document => {
      if (!document._id) throw new Error('Expected Mongoose to assign an ObjectId');
      return { acknowledged: true, insertedId: document._id };
    });
    const expiresAt = new Date('2099-12-31T23:59:59Z');
    const document = await Url.create({ shortCode: 'My_Link', longUrl: 'https://example.com/a%2Fb', expiresAt, isActive: true, isCustomAlias: true });
    expect(document.createdAt).toBeInstanceOf(Date);
    expect(document.updatedAt).toBeInstanceOf(Date);
    expect(document.userId).toBeUndefined();
    expect(insert.mock.calls[0]?.[0]).toMatchObject({ shortCode: 'My_Link', longUrl: 'https://example.com/a%2Fb', expiresAt, isActive: true, isCustomAlias: true, createdAt: document.createdAt, updatedAt: document.updatedAt });
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('validates required fields, defaults, case, and optional expiration', async () => {
    const url = new Url({ shortCode: ' AbC12 ', longUrl: ' https://example.com/path ' });
    await expect(url.validate()).resolves.toBeUndefined();
    expect(url.shortCode).toBe('AbC12');
    expect(url.longUrl).toBe('https://example.com/path');
    expect(url.isActive).toBe(true);
    expect(url.isCustomAlias).toBe(false);
    expect(url.expiresAt).toBeUndefined();
    expect(url._id).toBeInstanceOf(mongoose.Types.ObjectId);
    await expect(new Url({}).validate()).rejects.toThrow();
    await expect(new Url({ shortCode: 'x'.repeat(129), longUrl: 'https://example.com' }).validate()).rejects.toThrow();
    const expiration = new Date('2030-01-01');
    expect(new Url({ shortCode: 'alias', longUrl: 'https://example.com', expiresAt: expiration }).expiresAt).toEqual(expiration);
    expect(getUrlModel(connection)).toBe(Url);
  });

  it('applies Mongoose timestamps on insert and update without a live database', async () => {
    const first = new Date('2026-01-01T00:00:00Z');
    const second = new Date('2026-01-01T00:00:10Z');
    const clock = vi.spyOn(Url.base, 'now').mockReturnValue(first);
    const url = new Url({ shortCode: 'CaseSensitive', longUrl: 'https://example.com' });
    vi.spyOn(Url.collection, 'insertOne').mockResolvedValue({ acknowledged: true, insertedId: url._id });
    vi.spyOn(Url.collection, 'updateOne').mockResolvedValue({ acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null });
    await url.save();
    expect(url.createdAt).toEqual(first);
    expect(url.updatedAt).toEqual(first);
    clock.mockReturnValue(second);
    url.longUrl = 'https://example.com/updated';
    await url.save();
    expect(url.createdAt).toEqual(first);
    expect(url.updatedAt).toEqual(second);
  });
});

describe('Counter model and BSON precision', () => {
  it('persists a large bigint as BSON Long and rejects lossy Number and out-of-range inputs', async () => {
    const value = 9007199254740993n;
    const counter = new Counter({ _id: 'url-counter', value });
    await expect(counter.validate()).resolves.toBeUndefined();
    expect(counter.value).toBe(value);
    const stored = mongoose.mongo.BSON.deserialize(mongoose.mongo.BSON.serialize(counter.toObject()), { promoteLongs: false });
    expect(stored.value._bsontype).toBe('Long');
    expect(stored.value.toBigInt()).toBe(value);
    expect(Counter.hydrate(stored).value).toBe(value);
    await expect(new Counter({ _id: 'url-counter', value: Number.MAX_SAFE_INTEGER + 1 }).validate()).rejects.toThrow();
    await expect(new Counter({ _id: 'url-counter', value: 1n << 63n }).validate()).rejects.toThrow();
    await expect(new Counter({ _id: 'url-counter', value: -1n }).validate()).rejects.toThrow();
    await expect(new Counter({ _id: 'url-counter' }).validate()).rejects.toThrow();
    expect(getCounterModel(connection)).toBe(Counter);
  });

  it('preserves bigint through Mongoose findOneAndUpdate $inc casting', async () => {
    // Verify the installed Mongoose version without a live counter increment.
    const write = vi.spyOn(Counter.collection, 'findOneAndUpdate').mockResolvedValue(null);
    const increment = 9007199254740993n;
    await Counter.findOneAndUpdate({ _id: 'url-counter' }, { $inc: { value: increment } }, { returnDocument: 'after' });
    const update = write.mock.calls[0]?.[1];
    if (!update || Array.isArray(update)) throw new Error('Expected a Mongoose update document');
    expect(update.$inc?.value).toBe(increment);
    const stored = mongoose.mongo.BSON.deserialize(mongoose.mongo.BSON.serialize(update ?? {}), { promoteLongs: false });
    expect(stored.$inc.value._bsontype).toBe('Long');
    expect(stored.$inc.value.toBigInt()).toBe(increment);
    await expect(Counter.findOneAndUpdate({ _id: 'url-counter' }, { $inc: { value: 1 } })).rejects.toThrow();
  });

  it('preserves guarded increments and BSON Long post-images, including small values', async () => {
    const bson = mongoose.mongo.BSON;
    // Narrow the driver's overloaded signature to the post-image form used here.
    const collection = Counter.collection as unknown as {
      findOneAndUpdate(filter: Record<string, unknown>, update: Record<string, unknown>, options?: {
        useBigInt64?: boolean; writeConcern?: unknown;
      }): Promise<Record<string, unknown> | null>;
    };
    const write = vi.spyOn(collection, 'findOneAndUpdate');
    for (const value of [10000n, 56800235584n, 9007199254740993n]) {
      write.mockImplementationOnce(async (_filter, _update, options) => {
        expect(options?.useBigInt64).toBe(true);
        return bson.deserialize(bson.serialize({ _id: 'url-counter', value }), { useBigInt64: true });
      });
      const result = await Counter.findOneAndUpdate(
        { _id: 'url-counter', value: { $type: 'long', $gte: 0n, $lte: value - 1n } },
        { $inc: { value: 1n } },
        { returnDocument: 'after', upsert: false, useBigInt64: true, writeConcern: { w: 'majority', j: true, wtimeout: 5000 } },
      );
      expect(result?.value).toBe(value);
      const call = write.mock.calls.at(-1)!;
      const filter = bson.deserialize(bson.serialize(call[0]), { promoteLongs: false });
      expect(filter.value.$type).toBe('long');
      expect(filter.value.$lte.toBigInt()).toBe(value - 1n);
      expect(filter.value.$gte.toBigInt()).toBe(0n);
      expect(call[2]?.writeConcern).toEqual({ w: 'majority', j: true, wtimeout: 5000 });
    }
  });

  it('initializes explicitly with setOnInsert and leaves existing counters unchanged', async () => {
    let stored: bigint | undefined;
    const write = vi.spyOn(Counter.collection, 'updateOne').mockImplementation(async (_filter, update, options) => {
      if (Array.isArray(update)) throw new Error('Expected update operators');
      expect(options?.upsert).toBe(true);
      expect(options?.writeConcern).toEqual({ w: 'majority', j: true, wtimeout: 5000 });
      expect(update).toEqual({ $setOnInsert: { value: 0n } });
      stored ??= update.$setOnInsert?.value as bigint;
      return { acknowledged: true, matchedCount: 1, modifiedCount: 0, upsertedCount: 0, upsertedId: null };
    });
    await initializeCounter(connection);
    expect(stored).toBe(0n);
    stored = 1000000n;
    await initializeCounter(connection);
    expect(stored).toBe(1000000n);
    expect(write).toHaveBeenCalledTimes(2);
    write.mockRejectedValueOnce(new Error('initialization failed'));
    await expect(initializeCounter(connection)).rejects.toThrow('initialization failed');
  });
});

describe('indexes', () => {
  it('declares exactly the required URL indexes and no TTL or extra counter indexes', () => {
    const indexes = urlSchema.indexes();
    expect(indexes).toHaveLength(3);
    expect(indexes[0]?.[0]).toEqual({ shortCode: 1 });
    expect(indexes[0]?.[1].unique).toBe(true);
    expect(indexes[1]?.[0]).toEqual({ sessionId: 1, createdAt: -1, _id: -1 });
    expect(indexes[2]?.[0]).toEqual({ userId: 1, createdAt: -1 });
    expect(indexes.every(([, options]) => options.expireAfterSeconds === undefined)).toBe(true);
    expect(counterSchema.indexes()).toEqual([]);
    expect(urlSchema.options.autoIndex).toBe(false);
    expect(urlSchema.options.autoCreate).toBe(false);
    expect(counterSchema.options.autoIndex).toBe(false);
  });

  it('explicitly requests additive index creation and propagates failures', async () => {
    const create = vi.spyOn(Url, 'createIndexes').mockResolvedValue(undefined);
    const sessions = vi.spyOn(getSessionModel(connection), 'createIndexes').mockResolvedValue(undefined);
    await initializeIndexes(connection);
    await initializeIndexes(connection);
    expect(create).toHaveBeenCalledTimes(2);expect(sessions).toHaveBeenCalledTimes(2);
    create.mockRejectedValueOnce(new Error('index failure'));
    await expect(initializeIndexes(connection)).rejects.toThrow('index failure');
  });
});

describe('session model', () => {
  it('keeps only a token hash with a unique index and a session-only expiration TTL', async () => {
    const model = getSessionModel(connection);const secretHash = 'a'.repeat(64);
    const insert = vi.spyOn(model.collection, 'insertOne').mockImplementation(async row => { if (!row._id) throw new Error('Expected session ObjectId');return { acknowledged: true, insertedId: row._id }; });
    const row = await model.create({ tokenHash: secretHash, createdAt: new Date(), expiresAt: new Date(Date.now() + 1000) });
    expect(insert.mock.calls[0]?.[0]).toMatchObject({ tokenHash: secretHash });expect(row).not.toHaveProperty('token');
    expect(sessionSchema.indexes()).toContainEqual([{ tokenHash: 1 }, { unique: true }]);
    expect(sessionSchema.indexes()).toContainEqual([{ expiresAt: 1 }, { expireAfterSeconds: 0 }]);
  });
});
