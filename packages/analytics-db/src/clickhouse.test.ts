import { createClient } from '@clickhouse/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clickhouse, ClickHouse, clickhouseEnvironmentShape } from './clickhouse.js';
import type { ClickRow } from './clickhouse.js';
import { z } from '@repo/config/env';

vi.mock('@clickhouse/client', () => ({ createClient: vi.fn(), ClickHouseLogLevel: { OFF: 'OFF' } }));
const config = z.object(clickhouseEnvironmentShape).parse({ CLICKHOUSE_PASSWORD: 'unit-secret' });
function setup() {
  const client = { query: vi.fn(async () => ({ json: async () => [] })), insert: vi.fn(async () => ({})), command: vi.fn(async () => ({})), close: vi.fn(async () => {}) };
  vi.mocked(createClient).mockReturnValue(client as unknown as ReturnType<typeof createClient>);
  return client;
}
afterEach(async () => { await clickhouse.close(); vi.resetAllMocks(); });
describe('managed ClickHouse client', () => {
  it('initializes once without I/O, reuses the singleton and verifies table availability', async () => {
    const client = setup();expect(ClickHouse.getInstance()).toBe(clickhouse);
    expect(createClient).not.toHaveBeenCalled();clickhouse.initialize(config);clickhouse.initialize(config);
    expect(createClient).toHaveBeenCalledTimes(1);expect(client.query).not.toHaveBeenCalled();
    expect(createClient).toHaveBeenCalledWith(expect.objectContaining({ request_timeout: 5000, max_open_connections: 2 }));
    await clickhouse.verify();expect(client.query).toHaveBeenCalledWith({query:'SELECT eventId FROM url_clicks LIMIT 0',format:'JSONEachRow'});
    expect(() => clickhouse.initialize({...config,CLICKHOUSE_DATABASE:'different'})).toThrow('different settings');
  });
  it('uses one synchronous JSONEachRow insert with an abort signal and waits for acknowledgment', async () => {
    const client=setup();clickhouse.initialize(config);const controller=new AbortController();
    const rows=[{eventId:'test'}] as ClickRow[];
    await clickhouse.insert(rows,controller.signal);
    expect(client.insert).toHaveBeenCalledWith(expect.objectContaining({table:'url_clicks',values:rows,format:'JSONEachRow',abort_signal:controller.signal,clickhouse_settings:expect.objectContaining({async_insert:0,wait_end_of_query:1})}));
    await clickhouse.insert([]);expect(client.insert).toHaveBeenCalledTimes(1);
  });
  it('sanitizes failures and allows verification/write retries on the same client', async () => {
    const client=setup();clickhouse.initialize(config);
    client.query.mockRejectedValueOnce(new Error('private URI/password'));
    await expect(clickhouse.verify()).rejects.toThrow('ClickHouse ingestion table unavailable');await clickhouse.verify();
    client.insert.mockRejectedValueOnce(new Error('private payload'));
    await expect(clickhouse.insert([{} as ClickRow])).rejects.toThrow('ClickHouse batch insertion failed');
    await clickhouse.insert([{} as ClickRow]);expect(createClient).toHaveBeenCalledTimes(1);
    await clickhouse.close();expect(client.close).toHaveBeenCalledTimes(1);
  });
  it('rejects unsafe database/URL/timeout configuration', () => {
    for(const value of [{CLICKHOUSE_DATABASE:'unsafe; DROP DATABASE x'}, {CLICKHOUSE_URL:'http://user:password@host'}, {CLICKHOUSE_URL:'ftp://host'}, {CLICKHOUSE_REQUEST_TIMEOUT_MS:0}]){
      expect(z.object(clickhouseEnvironmentShape).safeParse(value).success).toBe(false);
    }
  });
});
