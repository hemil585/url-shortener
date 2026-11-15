import { describe, expect, it, vi } from 'vitest';
import { createAllocator } from './allocator.js';
import type { IdRange } from './counter.js';

function pendingRange() {
  let resolve!: (range: IdRange) => void;
  const promise = new Promise<IdRange>(done => { resolve = done; });
  return { promise, resolve };
}

function source() {
  let highest = 0n;
  let active = 0;
  let maxActive = 0;
  const reserve = vi.fn(async (size: bigint) => {
    maxActive = Math.max(maxActive, ++active);
    await Promise.resolve();
    const range = { start: highest + 1n, end: highest + size };
    highest = range.end;
    active--;
    return range;
  });
  return { reserve, maxActive: () => maxActive };
}

describe('process-local allocator', () => {
  it.each([0, 0.1, 1])('serves 5000 concurrent requests with serialized refills (threshold %s)', async threshold => {
    const database = source();
    const allocator = createAllocator(database.reserve, 37n, threshold);
    const ids = await Promise.all(Array.from({ length: 5000 }, () => allocator.nextId()));
    expect(ids).toHaveLength(5000);
    expect(new Set(ids).size).toBe(5000);
    expect(ids.map(String).sort((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: 5000 }, (_, i) => String(i + 1)));
    expect(database.maxActive()).toBe(1);
    expect(database.reserve.mock.calls.length).toBeGreaterThanOrEqual(Math.ceil(5000 / 37));
    expect(database.reserve.mock.calls.length).toBeLessThanOrEqual(Math.ceil(5000 / 37) + 1);
    await allocator.close();
  });

  it('keeps at most one standby block and starts prefetch at 10% remaining', async () => {
    const database = source();
    const allocator = createAllocator(database.reserve, 10n, 0.1);
    for (let i = 1; i <= 8; i++) expect(await allocator.nextId()).toBe(BigInt(i));
    expect(database.reserve).toHaveBeenCalledTimes(1);
    expect(await allocator.nextId()).toBe(9n);
    await vi.waitFor(() => expect(database.reserve).toHaveBeenCalledTimes(2));
    expect(await allocator.nextId()).toBe(10n);
    expect(await allocator.nextId()).toBe(11n);
    expect(database.reserve).toHaveBeenCalledTimes(2);
    await allocator.close();
  });

  it('shares an in-flight refill and never issues IDs before confirmation', async () => {
    const pending = pendingRange();
    const reserve = vi.fn(() => pending.promise);
    const allocator = createAllocator(reserve, 1000n, 0);
    let completed = 0;
    const requests = Array.from({ length: 1000 }, () => allocator.nextId().then(id => { completed++; return id; }));
    await Promise.resolve();
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(completed).toBe(0);
    pending.resolve({ start: 1n, end: 1000n });
    expect(new Set(await Promise.all(requests)).size).toBe(1000);
    await allocator.close();
  });

  it('recovers from failed prefetch without failing IDs in the current block or retrying on every request', async () => {
    const database = source();
    const warn = vi.fn();
    const allocator = createAllocator(database.reserve, 10n, 0.5, warn);
    expect(await allocator.nextId()).toBe(1n);
    database.reserve.mockRejectedValueOnce(new Error('ambiguous prefetch'));
    for (let i = 2; i <= 5; i++) expect(await allocator.nextId()).toBe(BigInt(i));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    for (let i = 6; i <= 10; i++) expect(await allocator.nextId()).toBe(BigInt(i));
    expect(database.reserve).toHaveBeenCalledTimes(2);
    expect(await allocator.nextId()).toBe(11n);
    expect(database.reserve).toHaveBeenCalledTimes(3);
    await allocator.close();
  });

  it('rejects all callers waiting on a failed refill and can reserve again later', async () => {
    const database = source();
    database.reserve.mockRejectedValueOnce(new Error('reservation failed'));
    const allocator = createAllocator(database.reserve, 10n, 0);
    const results = await Promise.allSettled(Array.from({ length: 1000 }, () => allocator.nextId()));
    expect(results.every(result => result.status === 'rejected')).toBe(true);
    expect(database.reserve).toHaveBeenCalledTimes(1);
    expect(await allocator.nextId()).toBe(1n);
    await allocator.close();
  });

  it('keeps replicas disjoint and abandons unused IDs after a process restart', async () => {
    const database = source();
    const first = createAllocator(database.reserve, 10n, 0);
    const second = createAllocator(database.reserve, 10n, 0);
    expect(await first.nextId()).toBe(1n);
    expect(await second.nextId()).toBe(11n);
    await first.close();
    const restarted = createAllocator(database.reserve, 10n, 0);
    expect(await restarted.nextId()).toBe(21n);
    expect(await second.nextId()).toBe(12n);
    await expect(first.nextId()).rejects.toThrow('closed');
    await Promise.all([second.close(), restarted.close()]);
  });

  it('discards an interrupted prefetch and waits for it before close completes', async () => {
    const database = source();
    const allocator = createAllocator(database.reserve, 10n, 0.1);
    for (let i = 1; i <= 8; i++) await allocator.nextId();
    const pending = pendingRange();
    database.reserve.mockReturnValueOnce(pending.promise);
    await allocator.nextId();
    let finished = false;
    const closing = allocator.close().then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    await expect(allocator.nextId()).rejects.toThrow('closed');
    pending.resolve({ start: 11n, end: 20n });
    await closing;
    await expect(allocator.nextId()).rejects.toThrow('closed');
  });

  it('rejects overlapping returned blocks and invalid settings', async () => {
    const reserve = vi.fn(async () => ({ start: 1n, end: 1n }));
    const allocator = createAllocator(reserve, 1n, 0);
    expect(await allocator.nextId()).toBe(1n);
    await expect(allocator.nextId()).rejects.toThrow('overlapping');
    expect(() => createAllocator(reserve, 0n)).toThrow();
    for (const threshold of [-1, 2, NaN, Infinity]) expect(() => createAllocator(reserve, 1n, threshold)).toThrow();
    await allocator.close();
  });
});
