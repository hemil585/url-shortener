import type { FastifyBaseLogger } from 'fastify';

// Preserve the worker lifecycle without connecting to Kafka yet.
// The HTTP server now keeps the process alive, so no idle timer is needed.
export function startClickEventConsumer(log: FastifyBaseLogger): () => void {
  log.info('Started; no consumers configured');
  return () => {
    log.info('Stopped; no consumers configured');
  };
}
