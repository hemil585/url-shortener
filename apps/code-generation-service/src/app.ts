import Fastify from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import { configureHttp, loggerOptions, httpOptions } from '@repo/utils/http';
import { getCounterModel, mongodb } from '@repo/database';
import type { MongoDB } from '@repo/database';
import type { Env } from './config/env.js';
import { healthRoutes } from './routes/health.js';
import { testRoutes } from './routes/test.js';
import { createCodeGenerator } from './services/code.js';
import { reserveRange } from './services/counter.js';

declare module 'fastify' {
  interface FastifyInstance {
    generateShortCode(): Promise<string>;
  }
}

export function buildApp(
  options: FastifyServerOptions,
  env: Env,
  database: Pick<MongoDB, 'initialize' | 'isConnected' | 'disconnect' | 'getConnection'> & { connect(): Promise<unknown> } = mongodb,
) {
  const app = Fastify({
    logger: loggerOptions('code-generation-service', env.LOG_LEVEL),
    ...options,
    ...httpOptions,
  });
  const httpReady = configureHttp(app);
  database.initialize(env, app.log);
  // One generator/allocator for the app started by index.ts. No counter I/O at startup.
  const generator = createCodeGenerator(env,
    size => reserveRange(size, getCounterModel(database.getConnection())),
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
  if (env.NODE_ENV === 'development') {
    app.register(async (instance) => { testRoutes(instance); });
  }
  return app;
}
