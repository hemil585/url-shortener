import { createKafka, CLICK_TOPIC, within } from '@repo/messaging';
import type { KafkaLogger } from '@repo/messaging';
import { clickhouse } from '@repo/analytics-db';
import type { Env } from '../config/env.js';
import { createIngestion } from '../services/ingestion.js';

export function startClickEventConsumer(log: KafkaLogger, env: Env,
  override?: ReturnType<ReturnType<typeof createKafka>['consumer']>,
  sink: Pick<typeof clickhouse, 'verify' | 'insert'> = clickhouse,
  ready: (value: boolean) => void = () => {},
) {
  let stopping = false;
  let storageReady = false, kafkaReady = false;
  const updateReadiness = () => { ready(storageReady && kafkaReady && !stopping); };
  const controller = new AbortController();
  const consumer = override ?? createKafka(env).consumer({ groupId: env.KAFKA_CONSUMER_GROUP, allowAutoTopicCreation: false,
    sessionTimeout: 10000, maxBytesPerPartition: 1048576, maxBytes: 1048576,
    retry: { retries: 2, restartOnFailure: async () => !stopping } });
  let stopPromise: Promise<void> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  let lastWarning = -Infinity;
  function warn(message: string): void {
    if (Date.now() - lastWarning < 30000) return;
    lastWarning = Date.now(); log.warn(message);
  }
  const ingestion = createIngestion({ insert: (rows, signal) => sink.insert(rows, signal),
    commit: offsets => consumer.commitOffsets(offsets), batchSize: env.CLICKHOUSE_BATCH_SIZE,
    signal: controller.signal, ready: value => { storageReady = value; updateReadiness(); }, warn });
  consumer.on(consumer.events.CRASH, () => { kafkaReady = false; updateReadiness(); warn('Kafka consumer crashed; native recovery policy applies'); });
  consumer.on(consumer.events.DISCONNECT, () => { kafkaReady = false; updateReadiness(); });
  consumer.on(consumer.events.GROUP_JOIN, () => { kafkaReady = true; updateReadiness(); });
  const metrics = setInterval(() => {
    log.info(`Kafka ingestion: ${JSON.stringify(ingestion.stats)}`);
  }, 30000);
  metrics.unref();
  if (!env.GEOIP_DB_PATH) log.warn('Country enrichment unavailable: events contain no trusted IP/country signal; using Unknown');
  else log.warn('GEOIP_DB_PATH is configured but unused: trusted IP metadata is absent; using Unknown');
  function start(): void {
    pending = (async () => {
      try {
        await sink.verify();
        storageReady = true; updateReadiness();
        if (stopping) return;
        await consumer.connect();
        if (stopping) { await consumer.disconnect(); return; }
        await consumer.subscribe({ topic: CLICK_TOPIC, fromBeginning: true });
        if (stopping) { await consumer.disconnect(); return; }
        await consumer.run({ autoCommit: false, eachBatchAutoResolve: false, partitionsConsumedConcurrently: 1,
          eachBatch: async payload => {
            try { await ingestion.eachBatch(payload); }
            catch (error) {
              kafkaReady = false; updateReadiness();
              // Preserve KafkaJS retry/rebalance error types; native raw logging is disabled.
              warn('Analytics batch interrupted; uncommitted Kafka records remain recoverable');
              throw error;
            }
          },
        });
        log.info('Kafka ingestion running; offsets commit after confirmed ClickHouse writes');
      } catch {
        kafkaReady = false; updateReadiness();
        if (!stopping) {
          warn('Analytics ingestion startup unavailable; retrying in five seconds');
          retry = setTimeout(start, 5000); retry.unref();
        }
      }
    })();
  }
  start();
  return function stop(): Promise<void> {
    if (stopPromise) return stopPromise;
    stopping = true; updateReadiness(); clearTimeout(retry); clearInterval(metrics);
    stopPromise = (async () => {
      try { await within(Promise.resolve().then(() => consumer.stop()), 3000); }
      finally {
        controller.abort();
        try { await within(consumer.disconnect(), 1000); }
        finally { await within(pending ?? Promise.resolve(), 1000).catch(() => {}); }
      }
      log.info(`Kafka ingestion stopped: ${JSON.stringify(ingestion.stats)}`);
    })();
    return stopPromise;
  };
}
