import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { configureMetrics } from './metrics.js';
import { configureHttp, HttpError } from './http.js';
import { sessionAuth } from './session.js';

function setup(service: 'redirect-service' | 'code-generation-service' | 'analytics-service' = 'redirect-service') {
  const app = Fastify({ logger: false });
  const metrics = configureMetrics(app, service, () => true, () => false);
  configureHttp(app);
  return { app, metrics };
}

describe('private service metrics', () => {
  it('isolates registries, is idempotent and exposes process metrics without querying dependencies', async () => {
    const { app, metrics } = setup(); const second = setup();
    expect(configureMetrics(app, 'redirect-service', () => false, () => false)).toBe(metrics);
    expect(metrics.registry.getSingleMetric('nodejs_gc_duration_seconds')).toBe(second.metrics.registry.getSingleMetric('nodejs_gc_duration_seconds'));
    try {
      for (const instance of [app, second.app]) {
        const response = await instance.inject('/metrics');
        expect(response.statusCode).toBe(200);
        expect(response.headers['content-type']).toContain('text/plain');
        expect(response.body).toContain('process_cpu_seconds_total');
        expect(response.body).toContain('mongodb_connection_up{service="redirect-service"} 0');
        expect(response.body).not.toContain('route="/metrics"');
      }
    } finally { await Promise.all([app.close(), second.app.close()]); }
  });

  it('counts successes, errors and early failures once, with template routes and no private labels', async () => {
    const { app } = setup();
    app.get('/:code', async request => {
      const { code } = request.params as { code: string };
      if (code === 'server') throw new Error('unexpected');
      if (code === 'missing') throw new HttpError(404, 'NOT_FOUND', 'Missing');
      if (code === 'inactive') { request.metricsRedirectResult = 'inactive'; throw new HttpError(410, 'GONE', 'Inactive'); }
      return {};
    });
    app.addHook('onRequest', async request => { if (request.headers.authorization) throw new HttpError(403, 'FORBIDDEN', 'Denied'); });
    try {
      for (const url of ['/secretCodeA', '/secretCodeB', '/server', '/missing', '/inactive', '/unknown/path']) await app.inject(url);
      await app.inject({ url: '/secretCodeC', headers: { authorization: 'private-token' } });
      const text = (await app.inject('/metrics')).body;
      expect(text).toContain('method="GET",route="/:code",status_code="200",service="redirect-service"} 2');
      for (const status of [403, 404, 410, 500]) expect(text).toContain(`status_code="${status}"`);
      expect(text).toContain('route="unmatched"');
      expect(text).toContain('url_redirects_total{result="inactive",service="redirect-service"} 1');
      for (const secret of ['secretCodeA', 'secretCodeB', 'private-token', '/unknown/path']) expect(text).not.toContain(secret);
    } finally { await app.close(); }
  });

  it('reads publisher/consumer totals at scrape time without double counting repeated scrapes', async () => {
    const { app, metrics } = setup();
    const publisher = { enqueued: 3, acknowledged: 1, dropped: 2, failures: 1, queueDepth: 2 };
    metrics.bindPublisher(() => publisher);
    try {
      for (let i = 0; i < 2; i++) expect((await app.inject('/metrics')).body).toContain('kafka_events_dropped_total{service="redirect-service"} 2');
      publisher.dropped++;
      expect((await app.inject('/metrics')).body).toContain('kafka_events_dropped_total{service="redirect-service"} 3');
    } finally { await app.close(); }
    const analytics = setup('analytics-service');
    analytics.metrics.bindConsumer(() => ({ consumed: 5, invalid: 2, failures: 1, batches: 1 }));
    try {
      const text = (await analytics.app.inject('/metrics')).body;
      expect(text).toContain('kafka_events_consumed_total{service="analytics-service"} 5');
      expect(text).toContain('kafka_event_validation_failures_total{service="analytics-service"} 2');
    } finally { await analytics.app.close(); }
  });
});

it('counts real session store failures without exposing cookie identifiers', async () => {
  const { app } = setup('code-generation-service');
  const auth = sessionAuth(app, { SESSION_ORIGIN: 'http://localhost', SESSION_TTL_DAYS: 30 }, {
    find: async () => { throw new Error('private database details'); },
    create: async () => ({ id: 'private', expiresAt: new Date() }), revoke: async () => {}, owns: async () => false,
  });
  app.get('/lookup', async request => auth.lookup(request));
  try {
    expect((await app.inject({ url: '/lookup', headers: { cookie: 'session=' + 'a'.repeat(43) } })).statusCode).toBe(503);
    const text = (await app.inject('/metrics')).body;
    expect(text).toContain('mongodb_session_operations_total{operation="lookup",result="failure",service="code-generation-service"} 1');
    expect(text).not.toContain('private database details'); expect(text).not.toContain('a'.repeat(43));
  } finally { await app.close(); }
});
