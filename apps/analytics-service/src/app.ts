import { createAnalytics } from './services/analytics.js';
import { analyticsRoutes } from './routes/analytics.js';
import Fastify from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import { configureHttp, loggerOptions, httpOptions } from '@repo/utils/http';
import { parseEnv } from './config/env.js';
import type { Env } from './config/env.js';
import { healthRoutes } from './routes/health.js';

export function buildApp(options: FastifyServerOptions = {}, env: Env = parseEnv({}), ingestionReady: () => boolean = () => true) {
  const app = Fastify({
    logger: loggerOptions('analytics-service', env.LOG_LEVEL),
    ...options,
    ...httpOptions,
  });
  const isReady = configureHttp(app);
  app.register(async (instance) => { healthRoutes(instance, () => isReady() && ingestionReady()); });
  app.register(async instance => { analyticsRoutes(instance, createAnalytics(undefined, env.ANALYTICS_EXPORT_MAX_ROWS)); });
  return app;
}
