import mongoose from 'mongoose';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { getUrlModel, urlSchema } from './url.js';
import { getCounterModel, counterSchema } from './counter.js';
import { initializeIndexes } from '../indexes.js';

const connection = mongoose.createConnection();
const Url = getUrlModel(connection);
const Counter = getCounterModel(connection);
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await connection.destroy(); });

describe('URL model', () => {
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
    // Verify the future allocation prerequisite only; no live counter is incremented.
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
});

describe('indexes', () => {
  it('declares exactly the required URL indexes and no TTL or extra counter indexes', () => {
    const indexes = urlSchema.indexes();
    expect(indexes).toHaveLength(2);
    expect(indexes[0]?.[0]).toEqual({ shortCode: 1 });
    expect(indexes[0]?.[1].unique).toBe(true);
    expect(indexes[1]?.[0]).toEqual({ userId: 1, createdAt: -1 });
    expect(indexes.every(([, options]) => options.expireAfterSeconds === undefined)).toBe(true);
    expect(counterSchema.indexes()).toEqual([]);
    expect(urlSchema.options.autoIndex).toBe(false);
    expect(urlSchema.options.autoCreate).toBe(false);
    expect(counterSchema.options.autoIndex).toBe(false);
  });

  it('explicitly requests additive index creation and propagates failures', async () => {
    const create = vi.spyOn(Url, 'createIndexes').mockResolvedValue(undefined);
    await initializeIndexes(connection);
    await initializeIndexes(connection);
    expect(create).toHaveBeenCalledTimes(2);
    create.mockRejectedValueOnce(new Error('index failure'));
    await expect(initializeIndexes(connection)).rejects.toThrow('index failure');
  });
});
