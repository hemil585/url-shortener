import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { HttpError, configureHttp } from '@repo/utils/http';
import { createAnalytics } from './analytics.js';
import { analyticsRoutes, csv } from '../routes/analytics.js';
const now = new Date('2026-11-16T12:30:00.000Z');
describe('analytics queries', () => {
  it('parameterizes filters after global deduplication and computes known visitor coverage and QR subset', async () => {
    const query = vi.fn(async () => [{ totalClicks: '3', uniqueVisitors: '2', unidentifiedClicks: '1', qrScans: '1', lastClick: now.toISOString() }]);
    const result = await createAnalytics(query)('overview', 'Ab123Z', '7d', 10, now);
    expect(result).toMatchObject({ totalClicks: 3, uniqueVisitors: 2, unidentifiedClicks: 1, qrPercentage: 33.33, lastClick: now.toISOString() });
    expect(query.mock.calls[0]).toBeDefined();
    const sql = query.mock.calls[0] as unknown as [string, Record<string, string>];
    expect(sql[0]).toContain('GROUP BY eventId'); expect(sql[0]).toContain('uniqExactIf(visitorId, isNotNull(visitorId))'); expect(sql[0]).not.toContain('Ab123Z');
    expect(sql[1]).toMatchObject({ code: 'Ab123Z', from: '2026-11-09 12:30:00.000', to: '2026-11-16 12:30:00.000' });
  });
  it('returns zero overview, excludes null visitors, and rejects unsafe counts or broken database responses', async () => {
    expect(await createAnalytics(async () => [{ totalClicks: '0', uniqueVisitors: '0', unidentifiedClicks: '0', qrScans: '0', lastClick: null }])('overview', 'zero', 'all')).toMatchObject({ totalClicks: 0, qrPercentage: 0, lastClick: null });
    for (const rows of [[{ totalClicks: '9007199254740992' }], [], [{}]]) await expect(createAnalytics(async () => rows)('overview', 'test', 'all')).rejects.toMatchObject({ statusCode: 503 });
  });
  it.each(['24h', '7d', '30d', '90d', 'all'] as const)('fills bounded UTC time buckets for %s', async range => {
    const query = vi.fn().mockResolvedValueOnce([{ first: '2026-11-15T12:00:00.000Z', last: '2026-11-16T12:00:00.000Z' }]).mockResolvedValueOnce([]);
    const result = await createAnalytics(query)('timeseries', 'test', range, 10, now) as { data: { timestamp: string; clicks: number }[] };
    expect(result.data.length).toBeGreaterThan(0); expect(result.data.length).toBeLessThan(367);
    expect(result.data.every(row => row.clicks === 0 && row.timestamp.endsWith('Z'))).toBe(true);
  });
  it('uses full-window denominator for top N and includes zero fixed categories', async () => {
    const query = async () => [{ name: 'desktop', clicks: '2', total: '10' }];
    expect(await createAnalytics(query)('devices', 'test', 'all')).toMatchObject({ totalClicks: 10, data: [{ device: 'desktop', clicks: 2, percentage: 20 }, { device: 'mobile', clicks: 0 }, { device: 'tablet', clicks: 0 }, { device: 'unknown', clicks: 0 }] });
    expect(await createAnalytics(async () => [{ name: 'IN', clicks: '2', total: '10' }])('countries', 'test', 'all', 1)).toMatchObject({ data: [{ country: 'IN', percentage: 20 }] });
  });
  it('bounds exports, sanitizes unavailable dependencies, and protects CSV formulas', async () => {
    await expect(createAnalytics(async () => [{}, {}], 1)('export', 'test', 'all')).rejects.toMatchObject({ statusCode: 400 });
    await expect(createAnalytics(async () => { throw new Error('password'); })('overview', 'test', 'all')).rejects.toThrow('Analytics temporarily unavailable');
    expect(csv('=HYPERLINK("secret")')).toBe('"\'=HYPERLINK(""secret"")"'); expect(csv('\t+cmd')).toContain("'");
  });
});
describe('analytics HTTP routes', () => {
  it('validates inputs strictly and preserves shared request-ID errors', async () => {
    const app = Fastify(); configureHttp(app); const service = vi.fn().mockResolvedValue({ totalClicks: 0 }); analyticsRoutes(app, service, async () => { });
    try {
      for (const url of ['/api/v1/analytics/a!/overview', '/api/v1/analytics/test/overview?range=bad', '/api/v1/analytics/test/overview?extra=1', '/api/v1/analytics/test/countries?limit=51', '/api/v1/analytics/test/export?format=sql']) expect((await app.inject(url)).statusCode).toBe(400);
      expect(service).not.toHaveBeenCalled(); expect((await app.inject('/api/v1/analytics/Ab-_Z/overview')).statusCode).toBe(200);
    } finally { await app.close(); }
  });
  it('exports only public fields with download headers in CSV and JSON', async () => {
    const app = Fastify(); configureHttp(app);
    const row = { timestamp: now.toISOString(), country: 'Unknown', referrer: 'Direct / Unknown', device: 'unknown', browser: 'Unknown', os: 'Unknown', source: 'link' };
    analyticsRoutes(app, createAnalytics(async () => [row]), async () => { });
    try {
      const csvResponse = await app.inject('/api/v1/analytics/test/export?format=csv'); expect(csvResponse.statusCode).toBe(200); expect(csvResponse.headers['content-type']).toContain('text/csv'); expect(csvResponse.headers['content-disposition']).toContain('.csv'); expect(csvResponse.body).not.toContain('visitorId');
      const json = await app.inject('/api/v1/analytics/test/export?format=json'); expect(json.json()).toEqual([row]);
    } finally { await app.close(); }
  });
});

describe('analytics ownership boundary', () => {
  it('blocks unauthorized metrics and exports before any ClickHouse queries', async () => {
    const app = Fastify(); configureHttp(app); const query = vi.fn();
    analyticsRoutes(app, query, async () => { throw new HttpError(404, 'NOT_FOUND', 'URL not found'); });
    try { for (const path of ['overview', 'export?format=csv', 'export?format=json']) expect((await app.inject('/api/v1/analytics/test/' + path)).statusCode).toBe(404); expect(query).not.toHaveBeenCalled(); }
    finally { await app.close(); }
  });
});
