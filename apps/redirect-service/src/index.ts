import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createClickPublisher } from '@repo/messaging';

// Validate before constructing Fastify; never log the raw environment.
let env: ReturnType<typeof loadEnv>;
try {
  env = loadEnv();
} catch (error) {
  console.error(JSON.stringify({ level: 'fatal', service: 'redirect-service', message: error instanceof Error ? error.message : 'Invalid environment configuration' }));
  process.exit(1);
}

const app = buildApp({}, env);
const publisher = createClickPublisher(env, app.log);
app.enqueueClick = publisher.enqueue;
app.metrics.bindPublisher(publisher.stats);
publisher.start();
app.addHook('onClose', async () => { await publisher.close(); });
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
    // Close HTTP immediately to reject new connections and drain active requests.
    // Attempt all cleanup paths, even if a future dependency cleanup fails.
    const results = await Promise.allSettled([
      app.close(),
    ]);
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
  if (!shuttingDown) app.log.info({ port: env.PORT, host: env.HOST, environment: env.NODE_ENV }, 'Startup completed');
} catch (error) {
  app.log.error({ err: error }, 'Startup failed');
  process.exitCode = 1;
  await shutdown('SIGTERM');
}
