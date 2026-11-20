import type { getUrlModel } from '@repo/database';
import { cacheTtl, isValidShortCode, parseUrlMapping } from '@repo/cache';
import type { UrlMapping } from '@repo/types';
import { HttpError } from '@repo/utils/http';

export function createUrlResolver(dependencies: {
  model: () => ReturnType<typeof getUrlModel>;
  cache: { getCachedUrl(code: string): Promise<UrlMapping | null>; setCachedUrl(code: string, mapping: UrlMapping, ttl: number): Promise<void> };
  ttlSeconds: number;
  onFallback?: () => void;
  isConnected?: () => boolean;
}) {
  const inFlight = new Map<string, Promise<UrlMapping | null>>();
  // Coalescing is per process and stores promises only; no L1 cache.
  const maxInFlight = 1024;
  async function resolve(code: string): Promise<UrlMapping | null> {
    try {
      const cached = parseUrlMapping(await dependencies.cache.getCachedUrl(code));
      if (cached && cached.isActive && (cached.expiresAt === null || Date.parse(cached.expiresAt) > Date.now())) return cached;
    } catch { /* A cache failure is a miss. MongoDB failures below must propagate. */ }
    if (dependencies.isConnected && !dependencies.isConnected()) {
      throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'URL storage is temporarily unavailable');
    }
    dependencies.onFallback?.();
    const document = await dependencies.model().findOne({ shortCode: code })
      .select({ _id: 0, longUrl: 1, expiresAt: 1, isActive: 1 }).lean().exec();
    if (!document) return null;
    const mapping = parseUrlMapping({
      longUrl: document.longUrl, isActive: document.isActive,
      expiresAt: document.expiresAt?.toISOString() ?? null,
    });
    if (!mapping) throw new Error('Invalid URL mapping in MongoDB');
    const ttl = cacheTtl(mapping, dependencies.ttlSeconds);
    if (ttl > 0) {
      // Schedule best-effort population without holding up the MongoDB response.
      void Promise.resolve().then(() => dependencies.cache.setCachedUrl(code, mapping, ttl)).catch(() => { });
    }
    // Keep disabled/expired state so the HTTP handler can distinguish it from null.
    return mapping;
  }

  function getUrlByCode(code: string): Promise<UrlMapping | null> {
    if (!isValidShortCode(code)) return Promise.resolve(null);
    const pending = inFlight.get(code);
    if (pending) return pending;
    const operation = resolve(code);
    if (inFlight.size >= maxInFlight) return operation;
    const tracked = operation.finally(() => { inFlight.delete(code); });
    inFlight.set(code, tracked);
    return tracked;
  }
  return { getUrlByCode };
}

