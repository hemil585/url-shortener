import { configureMetrics } from '@repo/utils/metrics';
import Fastify from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import { configureHttp, loggerOptions, httpOptions } from '@repo/utils/http';
import { sessionAuth } from '@repo/utils/session';
import { sessionRoutes } from './routes/session.js';
import { createSessionStore } from '@repo/database';
import type { SessionStore } from '@repo/database';
import { getCounterModel, getUrlModel, mongodb } from '@repo/database';
import type { MongoDB } from '@repo/database';
import type { Env } from './config/env.js';
import { healthRoutes } from './routes/health.js';
import { testRoutes } from './routes/test.js';
import { createCodeGenerator } from './services/code.js';
import { reserveRange } from './services/counter.js';
import { createUrl, aliasExists } from './services/urls.js';
import { urlRoutes } from './routes/urls.js';

declare module 'fastify' {
  interface FastifyInstance {
    generateShortCode(): Promise<string>;
  }
}

export function buildApp(
  options: FastifyServerOptions,
  env: Env,
  database: Pick<MongoDB, 'initialize' | 'isConnected' | 'disconnect' | 'getConnection'> & { connect(): Promise<unknown> } = mongodb,
  sessions: SessionStore = createSessionStore(() => database.getConnection()),
) {
  const app = Fastify({
    bodyLimit: 16384,
    logger: loggerOptions('code-generation-service', env.LOG_LEVEL),
    ...options,
    ...httpOptions,
  });
  const metrics = configureMetrics(app, 'code-generation-service', () => httpReady() && database.isConnected(), () => database.isConnected());
  const httpReady = configureHttp(app);
  database.initialize(env, app.log);
  const auth = sessionAuth(app, env, sessions);
  app.register(async instance => { sessionRoutes(instance, auth); });
  // One generator/allocator for the app started by index.ts. No counter I/O at startup.
  const generator = createCodeGenerator(env,
    async size => {
      const start = performance.now();
      try { const range = await reserveRange(size, getCounterModel(database.getConnection())); metrics.allocation('success', (performance.now() - start) / 1000); return range; }
      catch (error) { metrics.allocation('failure', (performance.now() - start) / 1000); throw error; }
    },
    () => { app.log.warn('Counter prefetch failed; allocation will retry when the current block is exhausted'); },
  );
  app.decorate('generateShortCode', generator.generateShortCode);
  app.addHook('onReady', async () => { await database.connect(); });
  // Fastify runs onClose after active HTTP requests have drained.
  app.addHook('onClose', async () => {
    try { await generator.close(); } finally { await database.disconnect(); }
  });
  const isReady = () => httpReady() && database.isConnected();
  app.register(async (instance) => { healthRoutes(instance, isReady); });
  app.register(async (instance) => {
    urlRoutes(instance, (input, sessionId) => createUrl(input, {
      sessionId,
      model: () => getUrlModel(database.getConnection()),
      generateShortCode: () => app.generateShortCode(),
      isConnected: () => database.isConnected(),
      shortUrlBase: env.SHORT_URL_BASE,
      warn: message => { app.log.warn(message); },
    }), alias => aliasExists(alias, () => getUrlModel(database.getConnection()), () => database.isConnected()), auth, () => getUrlModel(database.getConnection()), env.SHORT_URL_BASE);
  });
  if (env.NODE_ENV === 'development') {
    app.register(async (instance) => { testRoutes(instance); });
  }
  return app;
}
