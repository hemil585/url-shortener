import { configureMetrics } from '@repo/utils/metrics';
import { createAnalytics } from './services/analytics.js';
import { analyticsRoutes } from './routes/analytics.js';
import Fastify from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import { configureHttp, loggerOptions, httpOptions } from '@repo/utils/http';
import { sessionAuth } from '@repo/utils/session';
import { mongodb, createSessionStore } from '@repo/database';
import type { MongoDB, SessionStore } from '@repo/database';
import { loadEnv } from './config/env.js';
import type { Env } from './config/env.js';
import { healthRoutes } from './routes/health.js';

export function buildApp(options: FastifyServerOptions = {}, env: Env = loadEnv(), ingestionReady: () => boolean = () => true, database: Pick<MongoDB, 'initialize' | 'isConnected' | 'disconnect' | 'getConnection'> & { connect(): Promise<unknown> } = mongodb, sessions: SessionStore = createSessionStore(() => database.getConnection())) {
  const app = Fastify({
    bodyLimit: 16384,
    logger: loggerOptions('analytics-service', env.LOG_LEVEL),
    ...options,
    ...httpOptions,
  });
  configureMetrics(app, 'analytics-service', () => isReady() && ingestionReady() && database.isConnected(), () => database.isConnected());
  const isReady = configureHttp(app);
  const auth = sessionAuth(app, env, sessions);
  let closing = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  function connect(): void {
    pending = (async () => {
      try { database.initialize(env, app.log);await database.connect(); }
      catch {
        if (!closing) { app.log.warn('Ownership MongoDB unavailable; retrying without blocking ingestion');retry = setTimeout(connect, 5000);retry.unref(); }
      }
    })();
  }
  app.addHook('onReady', async () => { connect(); });
  app.addHook('onClose', async () => { closing = true;clearTimeout(retry);await pending;await database.disconnect(); });
  app.register(async (instance) => { healthRoutes(instance, () => isReady() && ingestionReady() && database.isConnected()); });
  app.register(async instance => { analyticsRoutes(instance, createAnalytics(undefined, env.ANALYTICS_EXPORT_MAX_ROWS), (request, code) => auth.authorize(request, code)); });
  return app;
}
