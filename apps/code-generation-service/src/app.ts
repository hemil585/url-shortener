import Fastify from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import { configureHttp, loggerOptions, httpOptions } from '@repo/utils/http';
import { mongodb } from '@repo/database';
import type { MongoDB } from '@repo/database';
import type { Env } from './config/env.js';
import { healthRoutes } from './routes/health.js';

export function buildApp(
  options: FastifyServerOptions,
  env: Env,
  database: Pick<MongoDB, 'initialize' | 'isConnected' | 'disconnect'> & { connect(): Promise<unknown> } = mongodb,
) {
  const app = Fastify({
    logger: loggerOptions('code-generation-service', env.LOG_LEVEL, env.NODE_ENV),
    ...options,
    ...httpOptions,
  });
  const httpReady = configureHttp(app);
  database.initialize(env, app.log);
  app.addHook('onReady', async () => { await database.connect(); });
  // Fastify runs onClose after active HTTP requests have drained.
  app.addHook('onClose', async () => { await database.disconnect(); });
  const isReady = () => httpReady() && database.isConnected();
  app.register(async (instance) => { healthRoutes(instance, isReady); });
  return app;
}
