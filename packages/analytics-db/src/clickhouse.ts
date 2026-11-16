import { createClient, ClickHouseLogLevel } from '@clickhouse/client';
import type { ClickHouseClient } from '@clickhouse/client';
import { z, validateEnvironment } from '@repo/config/env';

export const clickhouseEnvironmentShape = {
  CLICKHOUSE_URL: z.url().refine(value => { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash; }).default('http://localhost:8123'),
  CLICKHOUSE_DATABASE: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/).default('url_analytics'),
  CLICKHOUSE_USERNAME: z.string().min(1).default('analytics'),
  CLICKHOUSE_PASSWORD: z.string().default(''),
  CLICKHOUSE_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(5000),
};
const configSchema = z.object(clickhouseEnvironmentShape);
export type ClickHouseConfig = z.infer<typeof configSchema>;
export interface ClickRow {
  eventId: string; shortCode: string; timestamp: string; visitorId: string | null;
  country: string; referrer: string; device: 'desktop' | 'mobile' | 'tablet' | 'unknown';
  browser: string; os: string; source: 'link' | 'qr'; eventVersion: number; ingestedAt: string;
}

export class ClickHouse {
  private static readonly instance = new ClickHouse();
  private client: ClickHouseClient | undefined;
  private config: ClickHouseConfig | undefined;
  private constructor() {}
  static getInstance(): ClickHouse { return ClickHouse.instance; }
  initialize(config: ClickHouseConfig): void {
    const parsed = validateEnvironment(configSchema, config);
    if (this.config && JSON.stringify(parsed) !== JSON.stringify(this.config)) throw new Error('ClickHouse already initialized with different settings');
    if (this.client) return;
    this.config = parsed;
    this.client = createClient({ url: parsed.CLICKHOUSE_URL, database: parsed.CLICKHOUSE_DATABASE,
      username: parsed.CLICKHOUSE_USERNAME, password: parsed.CLICKHOUSE_PASSWORD,
      request_timeout: parsed.CLICKHOUSE_REQUEST_TIMEOUT_MS, max_open_connections: 2,
      log: { level: ClickHouseLogLevel.OFF },
    });
  }
  private getClient(): ClickHouseClient {
    if (!this.client) throw new Error('ClickHouse must be initialized');
    return this.client;
  }
  async verify(): Promise<void> {
    try {
      const result = await this.getClient().query({ query: 'SELECT eventId FROM url_clicks LIMIT 0', format: 'JSONEachRow' });
      await result.json();
    } catch { throw new Error('ClickHouse ingestion table unavailable'); }
  }
  async insert(rows: ClickRow[], signal?: AbortSignal): Promise<void> {
    if (!rows.length) return;
    try {
      await this.getClient().insert({ table: 'url_clicks', values: rows, format: 'JSONEachRow',
        clickhouse_settings: { async_insert: 0, wait_end_of_query: 1, date_time_input_format: 'best_effort', max_threads: 2, max_memory_usage: '268435456' },
        ...(signal ? { abort_signal: signal } : {}),
      });
    } catch { throw new Error('ClickHouse batch insertion failed'); }
  }
  private querying = false;
  async query(query: string, params: Record<string, string | number>): Promise<unknown[]> {
    if (this.querying) throw new Error('Analytics query capacity unavailable');
    this.querying = true;
    try {
      const result = await this.getClient().query({ query, query_params: params, format: 'JSONEachRow',
        clickhouse_settings: { max_execution_time: 5, max_threads: 1, max_memory_usage: '134217728', max_result_rows: '10001', result_overflow_mode: 'throw' } });
      return await result.json<unknown>();
    } catch { throw new Error('Analytics query unavailable'); }
    finally { this.querying = false; }
  }
  async command(query: string, database: string): Promise<void> {
    try { await this.getClient().command({ query, query_params: { database } }); }
    catch { throw new Error('ClickHouse schema initialization failed'); }
  }
  async close(): Promise<void> {
    const client = this.client; this.client = undefined; this.config = undefined;
    try { await client?.close(); } catch { throw new Error('ClickHouse cleanup failed'); }
  }
}
export const clickhouse = ClickHouse.getInstance();
