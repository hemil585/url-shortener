import { describe, expect, it, vi } from 'vitest';
import type { getCounterModel } from '@repo/database';
import { SHORT_CODE_CAPACITY } from '@repo/utils/base62';
import { reserveRange } from './counter.js';

function storedCounter(initial: bigint | undefined = 0n) {
  let value = initial;
  let failAfterCommit = false;
  const findOneAndUpdate = vi.fn((filter: { value: { $lte: bigint } }, update: { $inc: { value: bigint } }) => ({
    async exec() {
      if (value === undefined || value < 0n || value > filter.value.$lte) return null;
      value += update.$inc.value;
      if (failAfterCommit) { failAfterCommit = false; throw new Error('Private driver error'); }
      return { value };
    },
  }));
  return {
    model: { findOneAndUpdate } as unknown as ReturnType<typeof getCounterModel>,
    findOneAndUpdate,
    value: () => value,
    loseNextResponse: () => { failAfterCommit = true; },
  };
}

describe('atomic range reservations', () => {
  it('requests one guarded majority/journaled increment per block with exact bigint results', async () => {
    const counter = storedCounter(1000000n);
    expect(await reserveRange(10000n, counter.model)).toEqual({ start: 1000001n, end: 1010000n });
    expect(counter.findOneAndUpdate).toHaveBeenCalledExactlyOnceWith(
      { _id: 'url-counter', value: { $type: 'long', $gte: 0n, $lte: SHORT_CODE_CAPACITY - 10000n } },
      { $inc: { value: 10000n } },
      { returnDocument: 'after', upsert: false, projection: { value: 1 }, useBigInt64: true, writeConcern: { w: 'majority', j: true, wtimeout: 5000 } },
    );
    expect(await reserveRange(10000n, counter.model)).toEqual({ start: 1010001n, end: 1020000n });
  });

  it('simulates many replicas reserving consecutive non-overlapping blocks', async () => {
    const counter = storedCounter();
    const ranges = await Promise.all(Array.from({ length: 1000 }, () => reserveRange(17n, counter.model)));
    expect(new Set(ranges.map(range => range.start)).size).toBe(1000);
    ranges.forEach((range, index) => expect(range).toEqual({ start: BigInt(index * 17 + 1), end: BigInt((index + 1) * 17) }));
    expect(counter.value()).toBe(17000n);
  });

  it('fails closed for missing/corrupt counters and 64-bit values beyond the code capacity', async () => {
    for (const initial of [-1n, 9007199254740993n, (1n << 63n) - 1n]) {
      const counter = storedCounter(initial);
      await expect(reserveRange(10n, counter.model)).rejects.toThrow('missing, invalid, or insufficient capacity');
      expect(counter.value()).toBe(initial);
    }
    const missing = storedCounter();
    missing.findOneAndUpdate.mockReturnValue({ exec: async () => null });
    await expect(reserveRange(1n, missing.model)).rejects.toThrow('missing');
  });

  it('allows the final valid ID and rejects whole blocks that would overflow', async () => {
    const counter = storedCounter(SHORT_CODE_CAPACITY - 2n);
    await expect(reserveRange(3n, counter.model)).rejects.toThrow('capacity');
    expect(counter.value()).toBe(SHORT_CODE_CAPACITY - 2n);
    expect(await reserveRange(2n, counter.model)).toEqual({ start: SHORT_CODE_CAPACITY - 1n, end: SHORT_CODE_CAPACITY });
    await expect(reserveRange(1n, counter.model)).rejects.toThrow('capacity');
    for (const size of [0n, -1n, SHORT_CODE_CAPACITY + 1n]) await expect(reserveRange(size, counter.model)).rejects.toThrow('block size');
  });

  it('abandons ambiguous commits and never reconstructs a range from another read', async () => {
    const counter = storedCounter();
    counter.loseNextResponse();
    await expect(reserveRange(10n, counter.model)).rejects.toThrow('unconfirmed');
    expect(await reserveRange(10n, counter.model)).toEqual({ start: 11n, end: 20n });
    expect(counter.findOneAndUpdate).toHaveBeenCalledTimes(2);
    counter.findOneAndUpdate.mockReturnValueOnce({ exec: async () => { throw new Error('credentials must not escape'); } });
    await expect(reserveRange(10n, counter.model)).rejects.toThrow('Counter reservation unconfirmed; no IDs were issued');
  });

  it('rejects malformed returned values rather than issuing uncertain IDs', async () => {
    const counter = storedCounter();
    for (const value of [9n, SHORT_CODE_CAPACITY + 1n]) {
      counter.findOneAndUpdate.mockReturnValueOnce({ exec: async () => ({ value }) });
      await expect(reserveRange(10n, counter.model)).rejects.toThrow('Invalid counter reservation result');
    }
  });
});
