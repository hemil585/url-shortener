import Fastify from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import { configureHttp, loggerOptions, httpOptions } from '@repo/utils/http';
import { parseEnv } from './config/env.js';
import type { Env } from './config/env.js';
import { healthRoutes } from './routes/health.js';

export function buildApp(options: FastifyServerOptions = {}, env: Env = parseEnv({})) {
  const app = Fastify({
    logger: loggerOptions('analytics-service', env.LOG_LEVEL, env.NODE_ENV),
    ...options,
    ...httpOptions,
  });
  const isReady = configureHttp(app);
  app.register(async (instance) => { healthRoutes(instance, isReady); });
  return app;
}
