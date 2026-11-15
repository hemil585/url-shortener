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

export function createUrlCache(store: Pick<typeof redis, 'get' | 'set' | 'del'> = redis) {
  return {
    async getCachedUrl(code: string): Promise<UrlMapping | null> {
      if (!isValidShortCode(code)) return null;
      try {
        const value = await store.get(urlCacheKey(code));
        if (!value || value.length > 16384) return null;
        const mapping = parseUrlMapping(JSON.parse(value));
        if (!mapping || !mapping.isActive || (mapping.expiresAt !== null && Date.parse(mapping.expiresAt) <= Date.now())) return null;
        return mapping;
      } catch { return null; }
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
      try { await store.set(urlCacheKey(code), JSON.stringify(parsed), deadline); }
      catch { /* Optional cache writes never fail MongoDB-backed resolution. */ }
    },
    
    async invalidateUrl(code: string): Promise<void> {
      if (!isValidShortCode(code)) return;
      try { await store.del(urlCacheKey(code)); }
      catch { /* Invalidation is best-effort and limited to exactly this key. */ }
    },
  };
}

export const { getCachedUrl, setCachedUrl, invalidateUrl } = createUrlCache();
