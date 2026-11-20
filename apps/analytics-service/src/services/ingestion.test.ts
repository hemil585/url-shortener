import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIngestion } from './ingestion.js';
import { enrichEvent } from './enrichment.js';
import type { ClickRow } from '@repo/analytics-db';

const event = () => ({ version: 1 as const, eventId: randomUUID(), shortCode: 'Ab123Z', timestamp: '2030-01-01T00:00:00.000Z', source: 'qr' as const });
function setup(values: unknown[] = [event(), event()]) {
  const controller = new AbortController();
  const deps = { insert: vi.fn<(rows: ClickRow[], signal: AbortSignal) => Promise<void>>(async () => { }), commit: vi.fn(async () => { }), ready: vi.fn(), warn: vi.fn(), batchSize: 2, signal: controller.signal };
  const payload = { batch: { topic: 'url.clicks', partition: 1, messages: values.map((value, index) => ({ offset: String(index + 10), value: value === null ? null : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)) })) }, heartbeat: vi.fn(async () => { }), isRunning: vi.fn(() => true), isStale: vi.fn(() => false), resolveOffset: vi.fn() };
  return { deps, payload, controller, ingestion: createIngestion(deps) };
}
afterEach(() => { vi.useRealTimers(); });

describe('durable Kafka ingestion', () => {
  it('parses serialized Firefox/Linux metadata and persists domain-only referrer and supplied visitor ID', async () => {
    const value = { ...event(), userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0', referrer: 'https://www.google.com', visitorId: 'a'.repeat(64), country: 'IN' };
    const { ingestion, payload, deps } = setup([value]);
    await ingestion.eachBatch(payload);
    expect(deps.insert.mock.calls[0]?.[0][0]).toMatchObject({ browser: 'Firefox', os: 'Linux', device: 'desktop', referrer: 'google.com', visitorId: value.visitorId, country: 'IN' });
    expect(deps.insert.mock.calls[0]?.[0][0]).not.toHaveProperty('userAgent');
  });
  it('inserts bounded batches and commits the next offset only after persistence', async () => {
    const { deps, payload, ingestion } = setup([event(), event(), event()]);
    await ingestion.eachBatch(payload);
    expect(deps.insert).toHaveBeenCalledTimes(2);
    expect(deps.insert.mock.calls[0]?.[0]).toHaveLength(2);
    expect(deps.commit).toHaveBeenNthCalledWith(1, [{ topic: 'url.clicks', partition: 1, offset: '12' }]);
    expect(deps.commit).toHaveBeenNthCalledWith(2, [{ topic: 'url.clicks', partition: 1, offset: '13' }]);
    expect(deps.insert.mock.invocationCallOrder[0]).toBeLessThan(deps.commit.mock.invocationCallOrder[0]!);
    expect(ingestion.stats).toMatchObject({ valid: 3, batches: 2, discarded: 0 });
  });

  it('does not resolve or commit while a slow insert is pending and keeps heartbeats running', async () => {
    vi.useFakeTimers(); const { deps, payload, ingestion } = setup();
    let release!: () => void; deps.insert.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const processing = ingestion.eachBatch(payload);
    await vi.advanceTimersByTimeAsync(2000);
    expect(payload.heartbeat).toHaveBeenCalled(); expect(deps.commit).not.toHaveBeenCalled(); expect(payload.resolveOffset).not.toHaveBeenCalled();
    release(); await processing; expect(deps.commit).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });

  it('retries failed writes with the same IDs and timestamps, without advancing offsets', async () => {
    vi.useFakeTimers(); const { deps, payload, ingestion } = setup(); deps.insert.mockRejectedValueOnce(new Error('offline'));
    const processing = ingestion.eachBatch(payload);
    await vi.advanceTimersByTimeAsync(499); expect(deps.commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); await processing;
    expect(deps.insert.mock.calls[0]?.[0]).toEqual(deps.insert.mock.calls[1]?.[0]);
    expect(ingestion.stats.failures).toBe(1); expect(deps.commit).toHaveBeenCalledTimes(1);
  });

  it.each(['stale', 'stopped', 'aborted', 'heartbeat'])('does not commit a confirmed write after ownership becomes %s', async state => {
    const { deps, payload, controller, ingestion } = setup();
    deps.insert.mockImplementationOnce(async () => {
      if (state === 'stale') payload.isStale.mockReturnValue(true);
      if (state === 'stopped') payload.isRunning.mockReturnValue(false);
      if (state === 'aborted') controller.abort();
      if (state === 'heartbeat') payload.heartbeat.mockRejectedValueOnce(new Error('rebalance'));
    });
    await ingestion.eachBatch(payload).catch(() => { });
    expect(deps.commit).not.toHaveBeenCalled(); expect(payload.resolveOffset).not.toHaveBeenCalled();
  });

  it('cancels database retry waits during shutdown and never skips failed events', async () => {
    vi.useFakeTimers(); const { deps, payload, controller, ingestion } = setup(); deps.insert.mockRejectedValue(new Error('offline'));
    const processing = ingestion.eachBatch(payload); await vi.advanceTimersByTimeAsync(10); controller.abort(); await processing;
    expect(deps.commit).not.toHaveBeenCalled(); expect(payload.resolveOffset).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });

  it('explicitly counts/discards poison records while persisting surrounding valid records before commit', async () => {
    const { deps, payload, ingestion } = setup([event(), '{bad', { ...event(), version: 2 }, null, { ...event(), timestamp: 'invalid' }, { ...event(), source: 'unknown' }, { ...event(), visitorId: '' }, event()]);
    await ingestion.eachBatch(payload);
    expect(ingestion.stats).toMatchObject({ consumed: 8, valid: 2, invalid: 6, discarded: 6 });
    expect(deps.insert).toHaveBeenCalledTimes(2); expect(deps.commit).toHaveBeenCalledTimes(4);
    expect(deps.warn).toHaveBeenCalledWith(expect.stringContaining('Discarded'));
  });

  it('preserves replay IDs across an insert-success/commit-failure crash window', async () => {
    const value = event(); const { deps, payload, ingestion } = setup([value]); deps.commit.mockRejectedValueOnce(new Error('commit failed'));
    await expect(ingestion.eachBatch(payload)).rejects.toThrow('commit failed'); expect(payload.resolveOffset).not.toHaveBeenCalled();
    await ingestion.eachBatch(payload);
    const first = deps.insert.mock.calls[0]?.[0] as unknown as { eventId: string }[];
    const replay = deps.insert.mock.calls[1]?.[0] as unknown as { eventId: string }[];
    expect(first[0]?.eventId).toBe(value.eventId); expect(replay[0]?.eventId).toBe(value.eventId);
  });
});

describe('event enrichment and privacy prerequisites', () => {
  it('preserves event/source/time and stable visitors without inventing IDs or losing derived country', () => {
    const id = 'a'.repeat(64); const first = enrichEvent({ ...event(), visitorId: id, country: 'US', referrer: 'https://www.google.com' });
    const second = enrichEvent({ ...event(), visitorId: id });
    expect(first.visitorId).toBe(second.visitorId); expect(first.country).toBe('US'); expect(first.referrer).toBe('google.com');
    expect(first.source).toBe('qr'); expect(first.timestamp).toBe('2030-01-01T00:00:00.000Z');
    expect(enrichEvent(event()).visitorId).toBeNull(); expect(enrichEvent({ ...event(), visitorId: 'b'.repeat(64) }).visitorId).not.toBe(id);
  });
  it.each([
    ['Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0', 'Firefox', 'Linux', 'desktop'],
    ['Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36', 'Mobile Chrome', 'Android', 'mobile'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1', 'Mobile Safari', 'iOS', 'mobile'],
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1', 'Mobile Safari', 'iOS', 'tablet'],
    ['nonsense', 'Unknown', 'Unknown', 'unknown'],
  ])('classifies User-Agent without retaining it (%s)', (userAgent, browser, os, device) => {
    const row = enrichEvent({ ...event(), userAgent }); expect(row).toMatchObject({ browser, os, device }); expect(row).not.toHaveProperty('userAgent');
  });
  it('handles missing UA and referrer and strips sensitive referrer parts defensively', () => {
    expect(enrichEvent(event())).toMatchObject({ browser: 'Unknown', os: 'Unknown', device: 'unknown', referrer: 'Direct / Unknown', visitorId: null });
    expect(enrichEvent({ ...event(), referrer: 'https://www.google.com/search?secret=x' }).referrer).toBe('google.com');
    expect(enrichEvent({ ...event(), referrer: 'not-a-url' }).referrer).toBe('Direct / Unknown');
  });
});

 it('measures actual insert retries and clears the batch gauge without advancing offsets early', async () => {
   vi.useFakeTimers(); const { deps, payload, controller } = setup();
   const metrics = { insert: vi.fn(), batchSize: vi.fn() };
   deps.insert.mockRejectedValueOnce(new Error('offline'));
   const ingestion = createIngestion({ ...deps, metrics });
   const pending = ingestion.eachBatch(payload);
   await vi.advanceTimersByTimeAsync(10);
   expect(metrics.insert).toHaveBeenCalledWith('failure', expect.any(Number), 2);
   expect(deps.commit).not.toHaveBeenCalled();
   await vi.advanceTimersByTimeAsync(490); await pending;
   expect(metrics.insert).toHaveBeenCalledWith('success', expect.any(Number), 2);
   expect(metrics.insert).toHaveBeenCalledTimes(2);
   expect(metrics.batchSize).toHaveBeenLastCalledWith(0);
   expect(deps.commit).toHaveBeenCalledTimes(1); controller.abort();
 });
