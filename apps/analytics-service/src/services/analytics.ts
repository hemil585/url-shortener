import { clickhouse } from '@repo/analytics-db';
import { HttpError } from '@repo/utils/http';
import { z } from '@repo/config/env';
import type { Range } from '../schemas/analytics.js';

export type Query = (sql: string, params: Record<string, string | number>) => Promise<unknown[]>;
const count = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform(value => {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error('Unsafe analytics count');
  return number;
});
const iso = z.string().transform(value => new Date(value).toISOString());
const percent = (part: number, total: number) => total ? Math.round(part / total * 10000) / 100 : 0;
const fields = 'shortCode, timestamp, visitorId, country, referrer, device, browser, os, source';
// Deduplicate globally before code/time filtering, including conflicting sort keys/partitions.
const logical = `WITH deduplicated AS (SELECT eventId, argMax(tuple(${fields}), ingestedAt) AS row FROM url_clicks GROUP BY eventId), logical AS (SELECT row.1 AS shortCode, row.2 AS timestamp, row.3 AS visitorId, row.4 AS country, row.5 AS referrer, row.6 AS device, row.7 AS browser, row.8 AS os, row.9 AS source FROM deduplicated)`;
const date = (value: Date) => value.toISOString().replace('T', ' ').replace('Z', '');
export function createAnalytics(query: Query = (sql, params) => clickhouse.query(sql, params), exportLimit = 10000) {
  return async (kind: string, code: string, range: Range, limit = 10, now = new Date()) => {
    const days = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 };
    const from = range === 'all' ? null : new Date(now.getTime() - days[range] * 86400000);
    const params: Record<string, string | number> = { code, limit, exportLimit: exportLimit + 1 };
    let filter = 'shortCode = {code:String}';
    if (from) { filter += " AND timestamp >= {from:DateTime64(3, 'UTC')} AND timestamp < {to:DateTime64(3, 'UTC')}"; params.from = date(from); params.to = date(now); }
    const base = `${logical}, filtered AS (SELECT ${fields} FROM logical WHERE ${filter})`;
    const run = (sql: string) => query(`${base} ${sql}`, params);
    const common = { shortCode: code, range };
    try {
      if (kind === 'overview') {
        const schema = z.object({ totalClicks: count, uniqueVisitors: count, unidentifiedClicks: count, qrScans: count, lastClick: iso.nullable() });
        const row = schema.parse((await run("SELECT count() AS totalClicks, uniqExactIf(visitorId, isNotNull(visitorId)) AS uniqueVisitors, countIf(isNull(visitorId)) AS unidentifiedClicks, countIf(source = 'qr') AS qrScans, if(count() = 0, NULL, formatDateTime(max(timestamp), '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC')) AS lastClick FROM filtered"))[0]);
        return { ...common, ...row, qrPercentage: percent(row.qrScans, row.totalClicks) };
      }
      if (kind === 'export') {
        const rows = await run("SELECT formatDateTime(timestamp, '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC') AS timestamp, country, referrer, device, browser, os, source FROM filtered ORDER BY timestamp, country, referrer, device, browser, os, source LIMIT {exportLimit:UInt32}");
        if (rows.length > exportLimit) throw new HttpError(400, 'EXPORT_LIMIT_EXCEEDED', 'Export exceeds the safe row limit; choose a shorter range');
        return z.array(z.object({ timestamp: iso, country: z.string(), referrer: z.string(), device: z.string(), browser: z.string(), os: z.string(), source: z.string() })).parse(rows);
      }
      if (kind === 'timeseries') {
        const span = z.object({ first: iso.nullable(), last: iso.nullable() }).parse((await run("SELECT if(count() = 0, NULL, formatDateTime(min(timestamp), '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC')) AS first, if(count() = 0, NULL, formatDateTime(max(timestamp), '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC')) AS last FROM filtered"))[0]);
        const start = from ?? (span.first ? new Date(span.first) : null);
        const end = from ? now : span.last ? new Date(new Date(span.last).getTime() + 1) : null;
        if (!start || !end) return { ...common, interval: 'day', data: [] };
        const width = range === '24h' ? 3600000 : range !== 'all' || end.getTime() - start.getTime() < 366 * 86400000 ? 86400000 : Math.ceil((end.getTime() - start.getTime()) / (365 * 86400000)) * 86400000;
        const interval = width === 3600000 ? 'hour' : width === 86400000 ? 'day' : `${width / 86400000} days`;
        params.seconds = width / 1000;
        const rows = z.array(z.object({ bucket: count, clicks: count })).parse(await run('SELECT intDiv(toUnixTimestamp(timestamp), {seconds:UInt32}) AS bucket, count() AS clicks FROM filtered GROUP BY bucket ORDER BY bucket'));
        const counts = new Map(rows.map(row => [row.bucket, row.clicks]));
        const data = [];
        for (let time = Math.floor(start.getTime() / width) * width; time < end.getTime(); time += width) data.push({ timestamp: new Date(time).toISOString(), clicks: counts.get(time / width) ?? 0 });
        return { ...common, interval, data };
      }
      const dimensions: Record<string, string> = { countries: 'country', referrers: 'referrer', devices: 'device', browsers: 'browser', 'operating-systems': 'os', sources: 'source' };
      const field = dimensions[kind];
      if (!field) throw new Error('Unknown metric');
      const fallback = field === 'referrer' ? 'Direct / Unknown' : field === 'device' ? 'unknown' : 'Unknown';
      params.fallback = fallback;
      const rows = z.array(z.object({ name: z.string(), clicks: count, total: count })).parse(await run(`SELECT if(empty(${field}), {fallback:String}, ${field}) AS name, count() AS clicks, sum(count()) OVER () AS total FROM filtered GROUP BY name ORDER BY clicks DESC, name ASC LIMIT {limit:UInt32}`));
      const totalClicks = rows[0]?.total ?? 0;
      const fixed = kind === 'devices' ? ['desktop', 'mobile', 'tablet', 'unknown'] : kind === 'sources' ? ['link', 'qr'] : null;
      const data = (fixed ? fixed.map(name => ({ name, clicks: rows.find(row => row.name === name)?.clicks ?? 0 })) : rows).map(row => ({ [field === 'os' ? 'operatingSystem' : field]: row.name, clicks: row.clicks, percentage: percent(row.clicks, totalClicks) }));
      return { ...common, totalClicks, data };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, 'ANALYTICS_UNAVAILABLE', 'Analytics temporarily unavailable');
    }
  };
}
export type Analytics = ReturnType<typeof createAnalytics>;
