import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import type { FastifyInstance } from 'fastify';

const buckets = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5];
type Service = 'redirect-service' | 'code-generation-service' | 'analytics-service';
type PublisherStats = { enqueued: number; acknowledged: number; dropped: number; failures: number; queueDepth: number };
type ConsumerStats = { consumed: number; invalid: number; failures: number; batches: number };

// Default process observers are installed once, even when tests construct multiple apps.
let processRegistry: Registry | undefined;
// Separate domain registries isolate applications/tests; nothing uses the global registry.
export function configureMetrics(app: FastifyInstance, service: Service, ready: () => boolean, mongoConnected: () => boolean): ServiceMetrics {
  if (app.hasDecorator('metrics')) return app.metrics;
  if (!processRegistry) {
    processRegistry = new Registry();
    collectDefaultMetrics({ register: processRegistry });
  }
  const registry = Registry.merge([processRegistry]);
  registry.setDefaultLabels({ service });
  const owned = (owner: Service) => owner === service ? [registry] : [];
  const requests = new Counter({ name: 'http_requests_total', help: 'Completed HTTP requests.', labelNames: ['method', 'route', 'status_code'], registers: [registry] });
  const duration = new Histogram({ name: 'http_request_duration_seconds', help: 'Server HTTP processing time.', labelNames: ['method', 'route', 'status_code'], buckets, registers: [registry] });
  new Gauge({ name: 'service_ready', help: 'Application readiness, including required dependencies.', registers: [registry], collect() { this.set(Number(ready())); } });
  new Gauge({ name: 'mongodb_connection_up', help: 'Local MongoDB driver connection state; no probe query.', registers: [registry], collect() { this.set(Number(mongoConnected())); } });
  const redirects = new Counter({ name: 'url_redirects_total', help: 'Public redirect outcomes.', labelNames: ['result'], registers: owned('redirect-service') });
  const redirectDuration = new Histogram({ name: 'url_redirect_duration_seconds', help: 'Server redirect processing time, excluding destination navigation.', buckets, registers: owned('redirect-service') });
  const cache = new Counter({ name: 'url_cache_operations_total', help: 'Actual URL cache operations; unavailable Redis is an error.', labelNames: ['operation', 'result'], registers: owned('redirect-service') });
  const cacheDuration = new Histogram({ name: 'url_cache_operation_duration_seconds', help: 'URL cache operation time.', labelNames: ['operation'], buckets, registers: owned('redirect-service') });
  const fallback = new Counter({ name: 'url_mongodb_fallback_total', help: 'Actual MongoDB URL fallback queries, including coalesced requests only once.', registers: owned('redirect-service') });
  const creations = new Counter({ name: 'url_creations_total', help: 'URL creation HTTP outcomes.', labelNames: ['result'], registers: owned('code-generation-service') });
  const creationDuration = new Histogram({ name: 'url_creation_duration_seconds', help: 'URL creation request processing time.', buckets, registers: owned('code-generation-service') });
  const aliases = new Counter({ name: 'url_alias_checks_total', help: 'Alias availability check outcomes.', labelNames: ['result'], registers: owned('code-generation-service') });
  const sessions = new Counter({ name: 'session_operations_total', help: 'Aggregate session API results.', labelNames: ['operation', 'result'], registers: owned('code-generation-service') });
  const sessionStorage = new Counter({ name: 'mongodb_session_operations_total', help: 'Actual session/ownership store operations.', labelNames: ['operation', 'result'], registers: service === 'redirect-service' ? [] : [registry] });
  const sessionStorageDuration = new Histogram({ name: 'mongodb_session_operation_duration_seconds', help: 'Actual session/ownership store operation time.', labelNames: ['operation'], buckets, registers: service === 'redirect-service' ? [] : [registry] });
  const allocations = new Counter({ name: 'counter_range_allocations_total', help: 'Atomic MongoDB counter reservation attempts.', labelNames: ['result'], registers: owned('code-generation-service') });
  const allocationDuration = new Histogram({ name: 'counter_reservation_duration_seconds', help: 'Atomic MongoDB counter reservation time.', buckets, registers: owned('code-generation-service') });
  const inserts = new Counter({ name: 'clickhouse_inserts_total', help: 'ClickHouse insert attempts, including retries.', labelNames: ['result'], registers: owned('analytics-service') });
  const insertDuration = new Histogram({ name: 'clickhouse_insert_duration_seconds', help: 'ClickHouse insert attempt time.', labelNames: ['result'], buckets, registers: owned('analytics-service') });
  const insertSize = new Histogram({ name: 'clickhouse_insert_batch_size', help: 'Rows per ClickHouse insert attempt.', buckets: [1, 10, 50, 100, 250, 500, 1000], registers: owned('analytics-service') });
  const batchSize = new Gauge({ name: 'analytics_batch_size', help: 'Rows currently held by the serial ingestion worker, including retries.', registers: owned('analytics-service') });
  const interruptions = new Counter({ name: 'kafka_consumer_interruptions_total', help: 'Unexpected batch processing interruptions outside insert retries.', registers: owned('analytics-service') });
  let publisherStats: () => PublisherStats = () => ({ enqueued: 0, acknowledged: 0, dropped: 0, failures: 0, queueDepth: 0 });
  let consumerStats: () => ConsumerStats = () => ({ consumed: 0, invalid: 0, failures: 0, batches: 0 });
  // Existing monotonically increasing statistics are read only when scraped.
  for (const [field, name] of Object.entries({ enqueued: 'kafka_events_queued_total', acknowledged: 'kafka_events_published_total', dropped: 'kafka_events_dropped_total', failures: 'kafka_publish_failures_total' })) {
    let previous = 0;
    new Counter({
      name, help: `Process publisher ${field}.`, registers: owned('redirect-service'), collect() {
        const value = publisherStats()[field as Exclude<keyof PublisherStats, 'queueDepth'>];
        this.inc(Math.max(0, value - previous)); previous = value;
      }
    });
  }
  new Gauge({ name: 'kafka_publish_queue_size', help: 'Queued and in-flight publisher events.', registers: owned('redirect-service'), collect() { this.set(publisherStats().queueDepth); } });
  for (const [field, name] of Object.entries({ consumed: 'kafka_events_consumed_total', invalid: 'kafka_event_validation_failures_total', failures: 'kafka_consumer_insert_failures_total', batches: 'kafka_batches_processed_total' })) {
    let previous = 0;
    new Counter({
      name, help: `Process consumer ${field}; consumed includes redelivery.`, registers: owned('analytics-service'), collect() {
        const value = consumerStats()[field as keyof ConsumerStats];
        this.inc(Math.max(0, value - previous)); previous = value;
      }
    });
  }
  const metrics = {
    registry,
    sessionStorage(operation: 'lookup' | 'create' | 'revoke' | 'ownership', result: 'success' | 'failure', seconds: number) { sessionStorage.inc({ operation, result }); sessionStorageDuration.observe({ operation }, seconds); },
    cache(operation: 'get' | 'set' | 'invalidate', result: 'hit' | 'miss' | 'success' | 'error', seconds: number) { cache.inc({ operation, result }); cacheDuration.observe({ operation }, seconds); },
    fallback() { fallback.inc(); },
    allocation(result: 'success' | 'failure', seconds: number) { allocations.inc({ result }); allocationDuration.observe(seconds); },
    insert(result: 'success' | 'failure', seconds: number, rows: number) { inserts.inc({ result }); insertDuration.observe({ result }, seconds); insertSize.observe(rows); },
    batchSize(rows: number) { batchSize.set(rows); },
    interruption() { interruptions.inc(); },
    bindPublisher(stats: () => PublisherStats) { publisherStats = stats; },
    bindConsumer(stats: () => ConsumerStats) { consumerStats = stats; },
  };
  app.decorate('metrics', metrics);
  app.decorateRequest('metricsStartedAt', 0);
  app.decorateRequest('metricsRedirectResult', null);
  app.decorateRequest('metricsAliasAvailable', null);
  app.decorateRequest('metricsSessionOperation', null);
  app.addHook('onRequest', async request => { request.metricsStartedAt = performance.now(); });
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'unmatched';
    if (route === '/metrics') return;
    const method = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(request.method) ? request.method : 'OTHER';
    const seconds = Math.max(0, performance.now() - request.metricsStartedAt) / 1000;
    const status = reply.statusCode;
    const labels = { method, route, status_code: String(status) };
    requests.inc(labels); duration.observe(labels, seconds);
    if (service === 'redirect-service' && route === '/:code') {
      redirects.inc({ result: request.metricsRedirectResult ?? (status === 302 ? 'success' : status === 404 ? 'not_found' : 'error') });
      redirectDuration.observe(seconds);
    }
    if (service === 'code-generation-service') {
      if (route === '/api/v1/urls' && method === 'POST') {
        creations.inc({ result: status === 201 ? 'success' : status === 400 ? 'validation_error' : status === 409 ? 'alias_conflict' : status === 401 || status === 403 ? 'unauthorized' : status >= 500 ? 'server_error' : 'client_error' });
        creationDuration.observe(seconds);
      }
      if (route === '/api/v1/urls/alias-availability' && method === 'GET') aliases.inc({ result: status === 400 ? 'invalid' : status === 200 && request.metricsAliasAvailable !== null ? (request.metricsAliasAvailable ? 'available' : 'unavailable') : 'error' });
      if (route === '/api/v1/session') sessions.inc({ operation: request.metricsSessionOperation ?? (method === 'POST' ? 'create' : method === 'DELETE' ? 'revoke' : 'validate'), result: status < 400 ? 'success' : 'failure' });
    }
  });
  app.get('/metrics', async (_request, reply) => reply.header('Content-Type', registry.contentType).send(await registry.metrics()));
  return metrics;
}

export interface ServiceMetrics {
  registry: Registry;
  sessionStorage(operation: 'lookup' | 'create' | 'revoke' | 'ownership', result: 'success' | 'failure', seconds: number): void;
  cache(operation: 'get' | 'set' | 'invalidate', result: 'hit' | 'miss' | 'success' | 'error', seconds: number): void;
  fallback(): void;
  allocation(result: 'success' | 'failure', seconds: number): void;
  insert(result: 'success' | 'failure', seconds: number, rows: number): void;
  batchSize(rows: number): void;
  interruption(): void;
  bindPublisher(stats: () => PublisherStats): void;
  bindConsumer(stats: () => ConsumerStats): void;
}
declare module 'fastify' {
  interface FastifyInstance { metrics: ServiceMetrics }
  interface FastifyRequest {
    metricsStartedAt: number;
    metricsRedirectResult: 'inactive' | 'expired' | null;
    metricsAliasAvailable: boolean | null;
    metricsSessionOperation: 'create' | 'reuse' | null;
  }
}
