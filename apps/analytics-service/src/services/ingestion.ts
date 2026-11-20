import type { ServiceMetrics } from '@repo/utils/metrics';
import { setTimeout as delay } from 'node:timers/promises';
import { clickEventSchema } from '@repo/messaging';
import type { ClickRow } from '@repo/analytics-db';
import { enrichEvent } from './enrichment.js';

export interface IngestionBatch {
  batch: { topic: string; partition: number; messages: { offset: string; value: Buffer | null }[] };
  heartbeat(): Promise<void>; isRunning(): boolean; isStale(): boolean; resolveOffset(offset: string): void;
}
export function createIngestion(deps: {
  metrics?: Pick<ServiceMetrics, 'insert' | 'batchSize'>;
  insert(rows: ClickRow[], signal: AbortSignal): Promise<void>;
  commit(offsets: { topic: string; partition: number; offset: string }[]): Promise<void>;
  batchSize: number; signal: AbortSignal; ready(value: boolean): void; warn(message: string): void;
}) {
  const stats = { consumed: 0, valid: 0, invalid: 0, batches: 0, failures: 0, discarded: 0, lastSuccess: null as string | null };
  return { stats, async eachBatch(payload: IngestionBatch): Promise<void> {
    let heartbeatFailed = false, beating = false;
    const owned = () => !deps.signal.aborted && payload.isRunning() && !payload.isStale() && !heartbeatFailed;
    const pulse = setInterval(() => {
      if (beating || !owned()) return;
      beating = true;
      void payload.heartbeat().catch(() => { heartbeatFailed = true; deps.ready(false); }).finally(() => { beating = false; });
    }, 1000);
    try {
      for (let index = 0; index < payload.batch.messages.length && owned(); index += deps.batchSize) {
        const messages = payload.batch.messages.slice(index, index + deps.batchSize);
        const rows: ClickRow[] = []; let invalid = 0;
        for (const message of messages) {
          stats.consumed++;
          try {
            if (!message.value || message.value.length > 4096) throw new Error('Invalid payload size');
            const result = clickEventSchema.safeParse(JSON.parse(message.value.toString('utf8')));
            if (!result.success) throw new Error('Invalid schema');
            rows.push(enrichEvent(result.data)); stats.valid++;
          } catch { invalid++; stats.invalid++; }
        }
        deps.metrics?.batchSize(rows.length);
        let backoff = 500;
        while (owned()) {
          try {
            if (rows.length) {
              const start = performance.now(); let success = false;
              try { await deps.insert(rows, deps.signal); success = true; }
              finally { deps.metrics?.insert(success ? 'success' : 'failure', (performance.now() - start) / 1000, rows.length); }
            }
            break;
          } catch {
            stats.failures++; deps.ready(false); deps.warn('ClickHouse insert failed; Kafka offsets retained, retrying with bounded backoff');
            try { await delay(backoff, undefined, { signal: deps.signal }); } catch { return; }
            backoff = Math.min(backoff * 2, 5000);
          }
        }
        if (!owned()) return;
        await payload.heartbeat();
        if (!owned()) return;
        const last = messages.at(-1)!;
        // Explicit deterministic poison discard is measured; no later offsets bypass failed writes.
        await deps.commit([{ topic: payload.batch.topic, partition: payload.batch.partition, offset: (BigInt(last.offset) + 1n).toString() }]);
        for (const message of messages) payload.resolveOffset(message.offset);
        stats.discarded += invalid;
        if (invalid) deps.warn(`Discarded ${invalid} invalid Kafka records after validation; partition=${payload.batch.partition}, throughOffset=${last.offset}`);
        if (rows.length) stats.batches++;
        stats.lastSuccess = new Date().toISOString(); deps.ready(true);
      }
    } finally { clearInterval(pulse); deps.metrics?.batchSize(0); }
  } };
}
