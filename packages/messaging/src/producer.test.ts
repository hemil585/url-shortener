import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClickPublisher } from './producer.js';
import { clickEventSchema } from './events.js';

const event = () => ({ version: 1 as const, eventId: randomUUID(), shortCode: 'Ab123Z', timestamp: new Date().toISOString(), source: 'link' as const });
const config = { KAFKA_BROKERS: ['localhost:9094'], KAFKA_CLIENT_ID: 'test', KAFKA_BATCH_SIZE: 2, KAFKA_FLUSH_INTERVAL_MS: 250, KAFKA_MAX_BUFFERED_EVENTS: 3 };
function setup() {
  const producer = { connect: vi.fn(async () => {}), send: vi.fn(async () => []), disconnect: vi.fn(async () => {}) };
  const log = { info: vi.fn(), warn: vi.fn() };
  return { publisher: createClickPublisher(config, log, producer), producer, log };
}
afterEach(() => { vi.useRealTimers(); });

describe('click event schema', () => {
  it('accepts versioned UTC events without metadata and rejects secrets and malformed/oversized fields', () => {
    expect(clickEventSchema.safeParse(event()).success).toBe(true);expect(clickEventSchema.parse({ ...event(), visitorId: null, country: 'Unknown' })).toMatchObject({ visitorId: null, country: 'Unknown' });
    for (const overrides of [{ version: 2 }, { eventId: 'client-id' }, { timestamp: '2030-01-01T00:00:00+01:00' },
      { referrer: 'https://example.com/private?token=secret' }, { referrer: 'x'.repeat(257) }, { userAgent: 'x'.repeat(257) },
      { userAgent: 'bad\r\nheader' }, { country: 'india' }, { country: 'ZZ' }, { ip: '8.8.8.8' }, { visitorToken: 'raw' }, { visitorId: '127.0.0.1' }, { destination: 'https://secret' }]) {
      expect(clickEventSchema.safeParse({ ...event(), ...overrides }).success).toBe(false);
    }
  });
});

describe('bounded analytics publisher', () => {
  it('preserves optional metadata through validation and Kafka JSON serialization', async () => {
    const { publisher, producer } = setup();
    const value = { ...event(), userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0', referrer: 'https://www.google.com', visitorId: 'a'.repeat(64), country: 'IN' };
    try {
      expect(publisher.enqueue(value)).toBe(true);await publisher.flush();
      expect(producer.send).toHaveBeenCalledWith(expect.objectContaining({ messages: [{ key: value.eventId, value: JSON.stringify(value) }] }));
      expect(clickEventSchema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
    } finally { await publisher.close(); }
  });
  it('creates no connection until started/flushed, batches with all acknowledgments and keys by event ID', async () => {
    const { publisher, producer } = setup();
    const events = [event(), event(), event()]; events.forEach(value => publisher.enqueue(value));
    expect(producer.connect).not.toHaveBeenCalled();
    await publisher.flush();
    expect(producer.send).toHaveBeenCalledWith({ topic: 'url.clicks', acks: -1, timeout: 1000, messages: events.slice(0, 2).map(value => ({ key: value.eventId, value: JSON.stringify(value) })) });
    expect(publisher.stats()).toMatchObject({ enqueued: 3, acknowledged: 2, queueDepth: 1 });
    await publisher.close();
    expect(publisher.stats()).toMatchObject({ acknowledged: 3, queueDepth: 0 });
    expect(producer.disconnect).toHaveBeenCalledTimes(1);
  });

  it('shares concurrent flushes, counts in-flight capacity, and drops excess events', async () => {
    const { publisher, producer } = setup();
    let release!: () => void;
    producer.send.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve([]); }));
    publisher.enqueue(event()); publisher.enqueue(event());
    const first = publisher.flush();
    expect(publisher.flush()).toBe(first);
    await vi.waitFor(() => expect(producer.send).toHaveBeenCalledTimes(1));
    expect(publisher.stats().acknowledged).toBe(0);
    expect(publisher.enqueue(event())).toBe(true);
    expect(publisher.enqueue(event())).toBe(false);
    expect(publisher.stats()).toMatchObject({ dropped: 1, queueDepth: 3 });
    release(); await first; await publisher.close();
  });

  it('retains bounded queued events through connection failures, recovers, and rate-limits warnings', async () => {
    const { publisher, producer, log } = setup();
    publisher.enqueue(event());
    producer.connect.mockRejectedValueOnce(new Error('private credentials'));
    await publisher.flush();
    expect(publisher.stats()).toMatchObject({ failures: 1, acknowledged: 0, queueDepth: 1 });
    await publisher.flush();
    expect(publisher.stats()).toMatchObject({ acknowledged: 1, queueDepth: 0 });
    producer.send.mockRejectedValueOnce(new Error('ambiguous send'));
    publisher.enqueue(event()); await publisher.flush();
    expect(publisher.stats()).toMatchObject({ failures: 2, dropped: 1 });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('credentials');
    await publisher.close();
  });

  it('flushes on a timer and stops accepting work after close', async () => {
    vi.useFakeTimers();
    const { publisher, producer } = setup();
    publisher.start(); publisher.start();
    await vi.advanceTimersByTimeAsync(1);
    publisher.enqueue(event());
    await vi.advanceTimersByTimeAsync(250);
    expect(producer.send).toHaveBeenCalledTimes(1);
    await publisher.close();
    expect(publisher.enqueue(event())).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds shutdown on stalled sends without duplicate acknowledgments or unhandled late failures', async () => {
    vi.useFakeTimers();
    const { publisher, producer } = setup();
    let reject!: (error: Error) => void;
    producer.send.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    publisher.enqueue(event());
    const flush = publisher.flush();
    await vi.advanceTimersByTimeAsync(1);
    const closing = publisher.close();
    expect(publisher.close()).toBe(closing);
    await vi.advanceTimersByTimeAsync(3000); await closing;
    expect(publisher.stats()).toMatchObject({ dropped: 1, acknowledged: 0, queueDepth: 0 });
    reject(new Error('late failure')); await flush;
    expect(publisher.stats().dropped).toBe(1);
  });

  it('does not spin while shutting down with queued events during a connection outage', async () => {
    const { publisher, producer } = setup();
    producer.connect.mockRejectedValue(new Error('offline'));
    publisher.enqueue(event());
    await publisher.close();
    expect(producer.connect).toHaveBeenCalledTimes(1);
    expect(publisher.stats()).toMatchObject({ dropped: 1, queueDepth: 0 });
  });
});
