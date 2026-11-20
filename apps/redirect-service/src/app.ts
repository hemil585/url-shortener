import { configureMetrics } from '@repo/utils/metrics';
import cookie from '@fastify/cookie';
import { createGatewayTrust } from './services/proxies.js';
import { createGeoIP } from './services/geoip.js';
import { createVisitorTracking } from './services/visitors.js';
import Fastify from 'fastify';
import type { FastifyRequest, FastifyReply, FastifyServerOptions } from 'fastify';
import { configureHttp, loggerOptions, httpOptions } from '@repo/utils/http';
import { getUrlModel, mongodb } from '@repo/database';
import { redis, createUrlCache } from '@repo/cache';
import type { UrlMapping } from '@repo/types';
import type { MongoDB } from '@repo/database';
import type { Env } from './config/env.js';
import { healthRoutes } from './routes/health.js';
import { createUrlResolver } from './services/urls.js';
import { redirectRoutes } from './routes/redirect.js';
import type { UrlClickEvent } from '@repo/messaging';

declare module 'fastify' {
  interface FastifyInstance {
    visitorId(request: FastifyRequest, reply: FastifyReply): string | null;
    visitorCountry(request: FastifyRequest): string;
  }
  interface FastifyInstance { getUrlByCode(code: string): Promise<UrlMapping | null> }
  interface FastifyInstance { enqueueClick(event: UrlClickEvent): unknown }
}

export function buildApp(
  options: FastifyServerOptions,
  env: Env,
  database: Pick<MongoDB, 'initialize' | 'isConnected' | 'disconnect' | 'getConnection'> & { connect(): Promise<unknown> } = mongodb,
  cache: Pick<typeof redis, 'initialize' | 'connect' | 'disconnect' | 'get' | 'set' | 'del'> = redis,
) {
  const gateway = createGatewayTrust(env.TRUSTED_GATEWAY_HOST, { warn: message => { gatewayLog.warn(message); } });
  const app = Fastify({
    logger: loggerOptions('redirect-service', env.LOG_LEVEL),
    ...options,
    ...httpOptions,
    trustProxy: gateway.isTrusted,
  });

  const gatewayLog = app.log;
  const metrics = configureMetrics(app, 'redirect-service', () => httpReady() && database.isConnected(), () => database.isConnected());
  const httpReady = configureHttp(app);
  app.register(cookie);
  const geoip = createGeoIP(app.log);
  app.decorate('visitorId', createVisitorTracking(env));
  app.decorate('visitorCountry', (request: FastifyRequest) => {
    return geoip.getCountry(request.ip);
  });

  database.initialize(env, app.log);

  cache.initialize(env, app.log);

  const resolver = createUrlResolver({
    model: () => getUrlModel(database.getConnection()),
    cache: createUrlCache(cache, metrics.cache), ttlSeconds: env.URL_CACHE_TTL_SECONDS,
    isConnected: () => database.isConnected(),
    onFallback: metrics.fallback,
  });

  app.decorate('getUrlByCode', resolver.getUrlByCode);
  // index.ts attaches the process publisher; app-only tests never open Kafka sockets.
  app.decorate('enqueueClick', () => { });

  app.addHook('onReady', async () => {
    await database.connect();
    await geoip.initialize(env.GEOIP_DB_PATH);
    await gateway.start();
    if (env.VISITOR_TRACKING_ENABLED && !env.VISITOR_ID_HMAC_SECRET) app.log.warn('Visitor tracking unavailable: configure VISITOR_ID_HMAC_SECRET');
    try { await cache.connect(); }
    catch { app.log.warn('Redis startup unavailable; continuing with MongoDB'); }
  });
  // Fastify runs onClose after active HTTP requests have drained.
  app.addHook('onClose', async () => {
    const results = await Promise.allSettled([gateway.close(), cache.disconnect(), database.disconnect()]);
    if (results.some(result => result.status === 'rejected')) throw new Error('Dependency cleanup failed');
  });

  const isReady = () => httpReady() && database.isConnected();

  app.register(async (instance) => { healthRoutes(instance, isReady); });
  app.register(async (instance) => { redirectRoutes(instance, () => database.isConnected()); });
  app.addHook('onSend', async (_request, reply, payload) => {
    if (reply.statusCode === 404 || reply.statusCode === 410) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  return app;
}
