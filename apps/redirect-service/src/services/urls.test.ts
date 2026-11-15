import { afterEach, describe, expect, it, vi } from 'vitest';
import type { getUrlModel } from '@repo/database';
import type { UrlMapping } from '@repo/types';
import { createUrlResolver } from './urls.js';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const mapping: UrlMapping = { longUrl: 'https://example.com/path', expiresAt: null, isActive: true };
function setup() {
  const execute = vi.fn(async (): Promise<{ longUrl: string; expiresAt?: Date; isActive: boolean } | null> => ({ longUrl: mapping.longUrl, isActive: true }));
  const lean = vi.fn(() => ({ exec: execute }));
  const select = vi.fn(() => ({ lean }));
  const findOne = vi.fn(() => ({ select }));
  const model = { findOne } as unknown as ReturnType<typeof getUrlModel>;
  const cache = { getCachedUrl: vi.fn<(code: string) => Promise<UrlMapping | null>>(async () => null), setCachedUrl: vi.fn(async () => {}) };
  const resolver = createUrlResolver({ model: () => model, cache, ttlSeconds: 3600 });
  return { ...resolver, execute, findOne, select, lean, cache };
}

describe('cache-aside URL resolution', () => {
  it('returns a valid cache hit without touching MongoDB', async () => {
    const { getUrlByCode, cache, findOne } = setup();
    cache.getCachedUrl.mockResolvedValue(mapping);
    expect(await getUrlByCode('Ab123Z')).toEqual(mapping);
    expect(findOne).not.toHaveBeenCalled();
    expect(cache.setCachedUrl).not.toHaveBeenCalled();
  });

  it('queries once by indexed shortCode using projection/lean and best-effort populates the cache', async () => {
    const { getUrlByCode, cache, findOne, select, lean } = setup();
    expect(await getUrlByCode('MyLink')).toEqual(mapping);
    expect(findOne).toHaveBeenCalledExactlyOnceWith({ shortCode: 'MyLink' });
    expect(select).toHaveBeenCalledWith({ _id: 0, longUrl: 1, expiresAt: 1, isActive: 1 });
    expect(lean).toHaveBeenCalledTimes(1);
    expect(cache.setCachedUrl).toHaveBeenCalledWith('MyLink', mapping, 3600);
  });

  it('returns null without negative caching and rejects invalid code inputs before I/O', async () => {
    const { getUrlByCode, cache, execute, findOne } = setup();
    execute.mockResolvedValue(null);
    expect(await getUrlByCode('Unknown')).toBeNull();
    expect(findOne).toHaveBeenCalledTimes(1);
    expect(cache.setCachedUrl).not.toHaveBeenCalled();
    findOne.mockClear(); cache.getCachedUrl.mockClear();
    for (const value of ['', '../admin', 'a'.repeat(33), 'ab cd']) expect(await getUrlByCode(value)).toBeNull();
    expect(findOne).not.toHaveBeenCalled();
    expect(cache.getCachedUrl).not.toHaveBeenCalled();
  });

  it('falls back for malformed, expired or disabled cached mappings and Redis GET failures', async () => {
    const { getUrlByCode, cache, execute } = setup();
    for (const cached of [
      { ...mapping, longUrl: 'javascript:alert(1)' },
      { ...mapping, expiresAt: '2000-01-01T00:00:00Z' },
      { ...mapping, isActive: false },
    ]) {
      cache.getCachedUrl.mockResolvedValueOnce(cached);
      expect(await getUrlByCode('MyLink')).toEqual(mapping);
    }
    cache.getCachedUrl.mockRejectedValueOnce(new Error('Redis failed'));
    expect(await getUrlByCode('MyLink')).toEqual(mapping);
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it('does not wait for cache warming and never propagates SET failures', async () => {
    const { getUrlByCode, cache } = setup();
    cache.setCachedUrl.mockImplementationOnce(() => new Promise(() => {}));
    expect(await getUrlByCode('MyLink')).toEqual(mapping);
    cache.setCachedUrl.mockRejectedValueOnce(new Error('Redis SET failed'));
    expect(await getUrlByCode('MyLink')).toEqual(mapping);
    await Promise.resolve();
  });

  it('caps TTL by URL expiration and returns expired/disabled MongoDB state without caching it', async () => {
    vi.useFakeTimers();
    const now = Date.parse('2030-01-01T00:00:00Z'); vi.setSystemTime(now);
    const { getUrlByCode, cache, execute } = setup();
    execute.mockResolvedValueOnce({ longUrl: mapping.longUrl, isActive: true, expiresAt: new Date(now + 5500) });
    expect((await getUrlByCode('MyLink'))?.expiresAt).toBe(new Date(now + 5500).toISOString());
    expect(cache.setCachedUrl).toHaveBeenCalledWith('MyLink', { ...mapping, expiresAt: new Date(now + 5500).toISOString() }, 5);
    cache.setCachedUrl.mockClear();
    for (const delta of [0, -1000, 500]) {
      execute.mockResolvedValueOnce({ longUrl: mapping.longUrl, isActive: true, expiresAt: new Date(now + delta) });
      expect((await getUrlByCode('MyLink'))?.expiresAt).toBe(new Date(now + delta).toISOString());
    }
    execute.mockResolvedValueOnce({ longUrl: mapping.longUrl, isActive: false });
    expect((await getUrlByCode('MyLink'))?.isActive).toBe(false);
    expect(cache.setCachedUrl).not.toHaveBeenCalled();
  });

  it('shares a single in-flight query for 1000 requests to the same code, then removes it', async () => {
    const { getUrlByCode, execute } = setup();
    let release!: (value: null) => void;
    execute.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const requests = Array.from({ length: 1000 }, () => getUrlByCode('MyLink'));
    expect(new Set(requests).size).toBe(1);
    await Promise.resolve();
    expect(execute).toHaveBeenCalledTimes(1);
    release(null);
    expect((await Promise.all(requests)).every(value => value === null)).toBe(true);
    expect(await getUrlByCode('MyLink')).toEqual(mapping);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('does not coalesce different codes and removes rejected promises without swallowing MongoDB failures', async () => {
    const { getUrlByCode, execute } = setup();
    execute.mockRejectedValueOnce(new Error('MongoDB failed'));
    const first = getUrlByCode('MyLink');
    const same = getUrlByCode('MyLink');
    expect(same).toBe(first);
    await expect(first).rejects.toThrow('MongoDB failed');
    await Promise.all([getUrlByCode('MyLink'), getUrlByCode('OtherLink')]);
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('bounds the coalescing map while allowing overflow requests and subsequent reuse', async () => {
    const { getUrlByCode, execute, cache } = setup();
    let release!: (value: null) => void;
    const barrier = new Promise<null>(resolve => { release = resolve; });
    execute.mockReturnValue(barrier);
    const requests = Array.from({ length: 1025 }, (_, index) => getUrlByCode(`code${index}`));
    const overflow = getUrlByCode('code1024');
    expect(overflow).not.toBe(requests[1024]);
    release(null);
    await Promise.all([...requests, overflow]);
    expect(cache.getCachedUrl).toHaveBeenCalledTimes(1026);
    const fresh = getUrlByCode('code1024');
    expect(getUrlByCode('code1024')).toBe(fresh);
    await fresh;
    expect(cache.getCachedUrl).toHaveBeenCalledTimes(1027);
  });
});
