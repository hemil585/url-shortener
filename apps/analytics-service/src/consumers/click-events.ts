import { createKafka, CLICK_TOPIC, clickEventSchema, within } from '@repo/messaging';
import type { KafkaLogger } from '@repo/messaging';
import type { Env } from '../config/env.js';

export function startClickEventConsumer(log: KafkaLogger, env: Env,
  override?: ReturnType<ReturnType<typeof createKafka>['consumer']>,
) {
  let stopping = false;
  const consumer = override ?? createKafka(env).consumer({ groupId: env.KAFKA_CONSUMER_GROUP, allowAutoTopicCreation: false,
    sessionTimeout: 10000, retry: { retries: 2, restartOnFailure: async () => !stopping } });
  let stopPromise: Promise<void> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  let processed = 0, invalid = 0, crashes = 0;
  let lastWarning = -Infinity;
  function warn(message: string): void {
    if (Date.now() - lastWarning < 30000) return;
    lastWarning = Date.now(); log.warn(message);
  }
  consumer.on(consumer.events.CRASH, () => { crashes++; warn('Kafka consumer crashed; native retry policy applies'); });
  const metrics = setInterval(() => {
    log.info(`Kafka consumer validation only: processed=${processed}, invalid=${invalid}, crashes=${crashes}; offsets are not committed`);
  }, 30000);
  metrics.unref();
  function start(): void {
    pending = (async () => {
      try {
        await consumer.connect();
        if (stopping) { await consumer.disconnect(); return; }
        await consumer.subscribe({ topic: CLICK_TOPIC, fromBeginning: true });
        if (stopping) { await consumer.disconnect(); return; }
        await consumer.run({ autoCommit: false, eachMessage: async ({ message }) => {
          if (stopping) return;
          try {
            if (!message.value || message.value.length > 4096) { invalid++; return; }
            const event = clickEventSchema.safeParse(JSON.parse(message.value.toString('utf8')));
            if (!event.success) { invalid++; return; }
            processed++;
          } catch { invalid++; }
        } });
        log.info('Kafka consumer running in validation-only mode; no offsets committed');
      } catch {
        if (!stopping) {
          warn('Kafka consumer startup unavailable; retrying in five seconds');
          // KafkaJS handles crashes after run(); only failed initial startup is retried here.
          retry = setTimeout(start, 5000); retry.unref();
        }
      }
    })();
  }
  start();
  return function stop(): Promise<void> {
    if (stopPromise) return stopPromise;
    stopping = true; clearTimeout(retry); clearInterval(metrics);
    stopPromise = (async () => {
      try { await within(Promise.resolve().then(() => consumer.stop()), 2000); }
      finally {
        try { await within(consumer.disconnect(), 2000); }
        finally { await within(pending ?? Promise.resolve(), 1000).catch(() => {}); }
      }
      log.info(`Kafka consumer stopped: processed=${processed}, invalid=${invalid}, crashes=${crashes}; no persistence performed`);
    })();
    return stopPromise;
  };
}
