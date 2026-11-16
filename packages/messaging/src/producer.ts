import { Partitioners } from 'kafkajs';
import type { Producer } from 'kafkajs';
import { CLICK_TOPIC, clickEventSchema } from './events.js';
import type { UrlClickEvent } from './events.js';
import { createKafka, within } from './kafka.js';
import type { KafkaConfig, KafkaLogger } from './kafka.js';

export interface PublisherConfig extends KafkaConfig {
  KAFKA_BATCH_SIZE: number; KAFKA_FLUSH_INTERVAL_MS: number; KAFKA_MAX_BUFFERED_EVENTS: number;
}

export function createClickPublisher(config: PublisherConfig, log: KafkaLogger,
  producer: Pick<Producer, 'connect' | 'send' | 'disconnect'> = createKafka(config).producer({ allowAutoTopicCreation: false, createPartitioner: Partitioners.DefaultPartitioner, maxInFlightRequests: 1, retry: { retries: 2 } }),
) {
  let queue: UrlClickEvent[] = [];
  let batch: UrlClickEvent[] = [];
  let connected = false;
  let accepting = true;
  let abandoned = false;
  let active: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  let lastWarning = -Infinity;
  const metrics = { enqueued: 0, acknowledged: 0, dropped: 0, failures: 0 };
  function warn(): void {
    if (Date.now() - lastWarning < 30000) return;
    lastWarning = Date.now();
    log.warn(`Kafka analytics degraded: dropped=${metrics.dropped}, failures=${metrics.failures}, queued=${queue.length + batch.length}`);
  }
  function flush(): Promise<void> {
    if (active) return active;
    if (abandoned) return Promise.resolve();
    active = Promise.resolve().then(async () => {
      try {
        if (!connected) {
          await producer.connect();
          if (abandoned) { await producer.disconnect(); return; }
          connected = true; log.info('Kafka producer connected');
        }
        if (abandoned || !queue.length) return;
        batch = queue.splice(0, config.KAFKA_BATCH_SIZE);
        await producer.send({ topic: CLICK_TOPIC, acks: -1, timeout: 1000,
          // Independent random event IDs distribute viral-link traffic across partitions.
          messages: batch.map(event => ({ key: event.eventId, value: JSON.stringify(event) })),
        });
        if (!abandoned) metrics.acknowledged += batch.length;
      } catch {
        connected = false;
        metrics.failures++;
        if (!abandoned) metrics.dropped += batch.length;
        warn();
      } finally { batch = []; }
    }).finally(() => { active = undefined; });
    return active;
  }
  function enqueue(event: UrlClickEvent): boolean {
    if (!accepting || !clickEventSchema.safeParse(event).success || queue.length + batch.length >= config.KAFKA_MAX_BUFFERED_EVENTS) {
      metrics.dropped++; warn(); return false;
    }
    // Snapshot inputs so callers cannot change queued payloads or event IDs.
    queue.push({ ...event }); metrics.enqueued++;
    if (interval && queue.length >= config.KAFKA_BATCH_SIZE) void flush();
    return true;
  }
  function start(): void {
    if (interval || !accepting) return;
    interval = setInterval(() => { void flush(); }, config.KAFKA_FLUSH_INTERVAL_MS);
    interval.unref();
    void flush();
  }
  function close(): Promise<void> {
    if (closing) return closing;
    accepting = false; clearInterval(interval); interval = undefined;
    closing = (async () => {
      try { await within((async () => { await active; while (queue.length && !abandoned) { await flush(); if (!connected) break; } })(), 3000); }
      catch { /* Drop remaining memory events once the drain budget expires. */ }
      finally {
        abandoned = true;
        metrics.dropped += queue.length + batch.length;
        queue = []; batch = [];
        try { await within(producer.disconnect(), 1000); } catch { metrics.failures++; }
        log.info(`Kafka publisher stopped: enqueued=${metrics.enqueued}, acknowledged=${metrics.acknowledged}, dropped=${metrics.dropped}, failures=${metrics.failures}`);
      }
    })();
    return closing;
  }
  return { enqueue, start, flush, close, stats: () => ({ ...metrics, queueDepth: queue.length + batch.length }) };
}
