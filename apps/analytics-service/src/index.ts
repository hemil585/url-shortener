import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { startClickEventConsumer } from './consumers/click-events.js';
import { clickhouse } from '@repo/analytics-db';

// Validate before constructing Fastify; never log the raw environment.
let env: ReturnType<typeof loadEnv>;
try {
  env = loadEnv();
} catch (error) {
  console.error(JSON.stringify({ level: 'fatal', service: 'analytics-service', message: error instanceof Error ? error.message : 'Invalid environment configuration' }));
  process.exit(1);
}

let ingestionReady = false;
clickhouse.initialize(env);
const app = buildApp({}, env, () => ingestionReady);
let stopConsumer: (() => void | Promise<void>) | undefined;
let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'Shutdown started');
  const deadline = setTimeout(() => {
    app.log.fatal('Shutdown deadline exceeded');
    process.exit(1);
  }, 10_000);
  try {
    // Attempt all cleanup paths, even if a future dependency cleanup fails.
    // Stop consumer work before closing its persistence resources, then HTTP.
    const results = [];
    ingestionReady = false;
    for (const cleanup of [() => stopConsumer?.(), () => clickhouse.close(), () => app.close()]) {
      results.push(...await Promise.allSettled([Promise.resolve().then(cleanup)]));
    }
    for (const result of results) {
      if (result.status === 'rejected') {
        app.log.error({ err: result.reason }, 'Shutdown failed');
        process.exitCode = 1;
      }
    }
    app.log.info('Shutdown completed');
  } finally {
    clearTimeout(deadline);
  }
}

process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  if (!shuttingDown) stopConsumer = startClickEventConsumer(app.log, env, undefined, clickhouse, value => { ingestionReady = value && !shuttingDown; }, app.metrics);
  if (!shuttingDown) app.log.info({ port: env.PORT, host: env.HOST, environment: env.NODE_ENV }, 'Startup completed');
} catch (error) {
  app.log.error({ err: error }, 'Startup failed');
  process.exitCode = 1;
  await shutdown('SIGTERM');
}
