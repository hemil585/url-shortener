import { afterEach, describe, expect, it, vi } from 'vitest';
import { cacheTtl, createUrlCache, isValidShortCode, urlCacheKey } from './urls.js';

afterEach(() => { vi.useRealTimers(); });
const mapping = { longUrl: 'https://example.com/path', expiresAt: null, isActive: true };
function setup() {
  const data = new Map<string, string>();
  const store = {
    get: vi.fn(async (key: string) => data.get(key) ?? null),
    set: vi.fn<(key: string, value: string, expiresAt: number) => Promise<void>>(async (key, value) => { data.set(key, value); }),
    del: vi.fn(async (key: string) => { data.delete(key); }),
  };
  return { data, store, cache: createUrlCache(store) };
}

describe('URL cache', () => {
  it('centralizes keys without changing code case and validates namespace input', () => {
    expect(urlCacheKey('Ab12zZ')).toBe('url:Ab12zZ');
    expect(urlCacheKey('my_Link')).toBe('url:my_Link');
    for (const invalid of ['', 'abc', 'a'.repeat(33), '../admin', 'a:bc', '-abc', 'abc_', 'ab cd']) {
      expect(isValidShortCode(invalid)).toBe(false);
      expect(() => urlCacheKey(invalid)).toThrow();
    }
  });

  it('serializes only redirect fields and round-trips expiring and permanent mappings', async () => {
    const { cache, store } = setup();
    for (const entry of [mapping, { ...mapping, expiresAt: new Date(Date.now() + 100000).toISOString() }]) {
      await cache.setCachedUrl('MyLink', entry, 3600);
      expect(await cache.getCachedUrl('MyLink')).toEqual(entry);
      expect(JSON.parse(store.set.mock.calls.at(-1)![1])).toEqual(entry);
    }
  });

  it('caps TTL by remaining lifetime and uses absolute PXAT deadlines', async () => {
    vi.useFakeTimers();
    const now = Date.parse('2030-01-01T00:00:00Z');
    vi.setSystemTime(now);
    const { cache, store } = setup();
    await cache.setCachedUrl('MyLink', mapping, 3600);
    expect(store.set.mock.calls.at(-1)?.[2]).toBe(now + 3600000);
    const expiring = { ...mapping, expiresAt: new Date(now + 5500).toISOString() };
    expect(cacheTtl(expiring, 3600)).toBe(5);
    await cache.setCachedUrl('MyLink', expiring, 3600);
    expect(store.set.mock.calls.at(-1)?.[2]).toBe(now + 5000);
    store.set.mockClear();
    for (const delta of [999, 0, -1000]) await cache.setCachedUrl('MyLink', { ...mapping, expiresAt: new Date(now + delta).toISOString() }, 3600);
    await cache.setCachedUrl('MyLink', { ...mapping, isActive: false }, 3600);
    for (const ttl of [0, -1, NaN, Infinity, 0.5]) await cache.setCachedUrl('MyLink', mapping, ttl);
    expect(store.set).not.toHaveBeenCalled();
  });

  it('treats malformed, unexpected, expired or disabled payloads as misses', async () => {
    const { cache, data } = setup();
    for (const value of [
      '{bad', 'null', '[]', '{}', 'x'.repeat(17000),
      JSON.stringify({ ...mapping, isActive: 'true' }), JSON.stringify({ ...mapping, userId: 'private' }),
      JSON.stringify({ ...mapping, longUrl: 'javascript:alert(1)' }),
      JSON.stringify({ ...mapping, longUrl: 'https://@example.com' }),
      JSON.stringify({ ...mapping, expiresAt: 'not-a-date' }),
      JSON.stringify({ ...mapping, expiresAt: '2000-01-01T00:00:00Z' }),
      JSON.stringify({ ...mapping, isActive: false }),
    ]) {
      data.set('url:MyLink', value);
      expect(await cache.getCachedUrl('MyLink')).toBeNull();
    }
  });

  it('invalidates exactly one case-sensitive key idempotently and tolerates Redis failures', async () => {
    const { cache, data, store } = setup();
    data.set('url:MyLink', JSON.stringify(mapping));
    data.set('url:mylink', JSON.stringify(mapping));
    await cache.invalidateUrl('MyLink');
    await cache.invalidateUrl('MyLink');
    expect(data.has('url:MyLink')).toBe(false);
    expect(data.has('url:mylink')).toBe(true);
    expect(store.del.mock.calls).toEqual([['url:MyLink'], ['url:MyLink']]);
    store.del.mockRejectedValueOnce(new Error('private connection URL'));
    await expect(cache.invalidateUrl('MyLink')).resolves.toBeUndefined();
    store.get.mockRejectedValueOnce(new Error('private'));
    expect(await cache.getCachedUrl('MyLink')).toBeNull();
    store.set.mockRejectedValueOnce(new Error('private'));
    await expect(cache.setCachedUrl('MyLink', mapping, 60)).resolves.toBeUndefined();
    store.del.mockClear();
    await cache.invalidateUrl('../other');
    expect(store.del).not.toHaveBeenCalled();
  });
});

 it('distinguishes cache hits, misses, suppressed Redis errors and skipped commands', async () => {
   const { store, data } = setup(); const observe = vi.fn();
   const cache = createUrlCache(store, observe);
   await cache.getCachedUrl('bad'); expect(observe).not.toHaveBeenCalled();
   await cache.getCachedUrl('Ab123Z'); expect(observe).toHaveBeenLastCalledWith('get', 'miss', expect.any(Number));
   data.set('url:Ab123Z', JSON.stringify(mapping));
   await cache.getCachedUrl('Ab123Z'); expect(observe).toHaveBeenLastCalledWith('get', 'hit', expect.any(Number));
   const unavailable = createUrlCache({ ...store, getResult: async () => ({ ok: false, value: null }), setResult: async () => false }, observe);
   expect(await unavailable.getCachedUrl('Ab123Z')).toBeNull(); expect(observe).toHaveBeenLastCalledWith('get', 'error', expect.any(Number));
   await unavailable.setCachedUrl('Ab123Z', mapping, 60); expect(observe).toHaveBeenLastCalledWith('set', 'error', expect.any(Number));
   store.del.mockRejectedValueOnce(new Error('unavailable'));
   await cache.invalidateUrl('Ab123Z'); expect(observe).toHaveBeenLastCalledWith('invalidate', 'error', expect.any(Number));
 });
