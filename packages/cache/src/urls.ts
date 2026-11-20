import { z } from '@repo/config/env';
import type { UrlMapping } from '@repo/types';
import { redis } from './redis.js';

export function isValidShortCode(code: string): boolean {
  // Six-character generated codes and 4–32 character custom aliases share the namespace.
  return /^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$/.test(code);
}

export function urlCacheKey(code: string): string {
  if (!isValidShortCode(code)) throw new Error('Invalid short code');
  return `url:${code}`;
}

const mappingSchema = z.strictObject({
  longUrl: z.string().min(1).max(8192).refine(value => {
    if (!/^https?:\/\/[^/]/i.test(value) || /[\s\\]/u.test(value) || Array.from(value).some(character => character.charCodeAt(0) < 32 || (character.charCodeAt(0) >= 127 && character.charCodeAt(0) <= 159))) return false;
    try {
      const url = new URL(value);
      const authority = value.slice(value.indexOf('://') + 3).split(/[/?#]/, 1)[0]!;
      return !!url.hostname && !url.username && !url.password && !authority.includes('@');
    }
    catch { return false; }
  }),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  isActive: z.boolean(),
});

export function parseUrlMapping(value: unknown): UrlMapping | null {
  const result = mappingSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function cacheTtl(mapping: UrlMapping, defaultTtl: number, now = Date.now()): number {
  if (!mapping.isActive || !Number.isSafeInteger(defaultTtl) || defaultTtl <= 0) return 0;
  if (mapping.expiresAt === null) return defaultTtl;
  const remaining = Math.floor((Date.parse(mapping.expiresAt) - now) / 1000);
  return Number.isFinite(remaining) ? Math.max(0, Math.min(defaultTtl, remaining)) : 0;
}

export function createUrlCache(
  store: Pick<typeof redis, 'get' | 'set' | 'del'> & Partial<Pick<typeof redis, 'getResult' | 'setResult' | 'delResult'>> = redis,
  observe?: (operation: 'get' | 'set' | 'invalidate', result: 'hit' | 'miss' | 'success' | 'error', seconds: number) => void,
) {
  return {
    async getCachedUrl(code: string): Promise<UrlMapping | null> {
      if (!isValidShortCode(code)) return null;
      const start = performance.now();
      let outcome: 'hit' | 'miss' | 'error' = 'miss';
      try {
        const result = store.getResult ? await store.getResult(urlCacheKey(code)) : { ok: true, value: await store.get(urlCacheKey(code)) };
        if (!result.ok) { outcome = 'error'; return null; }
        const value = result.value;
        if (!value || value.length > 16384) return null;
        let parsed: unknown;
        try { parsed = JSON.parse(value); } catch { return null; }
        const mapping = parseUrlMapping(parsed);
        if (!mapping || !mapping.isActive || (mapping.expiresAt !== null && Date.parse(mapping.expiresAt) <= Date.now())) return null;
        outcome = 'hit'; return mapping;
      } catch { outcome = 'error'; return null; }
      finally { observe?.('get', outcome, (performance.now() - start) / 1000); }
    },

    async setCachedUrl(code: string, mapping: UrlMapping, ttl: number): Promise<void> {
      if (!isValidShortCode(code)) return;
      const parsed = parseUrlMapping(mapping);
      if (!parsed) return;
      const now = Date.now();
      const safeTtl = cacheTtl(parsed, ttl, now);
      if (safeTtl <= 0) return;
      // Absolute expiry prevents a delayed SET from extending the URL lifetime.
      const deadline = Math.min(now + safeTtl * 1000, parsed.expiresAt === null ? Infinity : Date.parse(parsed.expiresAt));
      const start = performance.now(); let ok = false;
      try {
        if (store.setResult) ok = await store.setResult(urlCacheKey(code), JSON.stringify(parsed), deadline);
        else { await store.set(urlCacheKey(code), JSON.stringify(parsed), deadline); ok = true; }
      } catch { /* Optional cache writes never fail MongoDB-backed resolution. */ }
      finally { observe?.('set', ok ? 'success' : 'error', (performance.now() - start) / 1000); }
    },
    
    async invalidateUrl(code: string): Promise<void> {
      if (!isValidShortCode(code)) return;
      const start = performance.now(); let ok = false;
      try {
        if (store.delResult) ok = await store.delResult(urlCacheKey(code));
        else { await store.del(urlCacheKey(code)); ok = true; }
      } catch { /* Invalidation is best-effort and limited to exactly this key. */ }
      finally { observe?.('invalidate', ok ? 'success' : 'error', (performance.now() - start) / 1000); }
    },
  };
}

export const { getCachedUrl, setCachedUrl, invalidateUrl } = createUrlCache();
