import { Kafka, logLevel } from 'kafkajs';
import { z } from '@repo/config/env';

export const kafkaEnvironmentShape = {
  KAFKA_BROKERS: z.string().transform(value => value.split(',').map(broker => broker.trim()))
    .pipe(z.array(z.string().regex(/^[A-Za-z0-9.-]+:[0-9]{1,5}$/).refine(value => {
      const port = Number(value.split(':')[1]); return port > 0 && port <= 65535;
    })).min(1).max(20)).default(['localhost:9094']),
  KAFKA_CLIENT_ID: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).default('url-shortener'),
};
export const producerEnvironmentShape = {
  ...kafkaEnvironmentShape,
  KAFKA_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
  KAFKA_FLUSH_INTERVAL_MS: z.coerce.number().int().min(10).max(60000).default(250),
  KAFKA_MAX_BUFFERED_EVENTS: z.coerce.number().int().min(1).max(100000).default(5000),
};
export type KafkaConfig = { KAFKA_BROKERS: string[]; KAFKA_CLIENT_ID: string };
export interface KafkaLogger { info(message: string): void; warn(message: string): void }

export function createKafka(config: KafkaConfig): Kafka {
  // Suppress KafkaJS's raw logs; applications report sanitized state/metrics.
  return new Kafka({ brokers: config.KAFKA_BROKERS, clientId: config.KAFKA_CLIENT_ID,
    connectionTimeout: 500, requestTimeout: 1000, enforceRequestTimeout: true,
    retry: { retries: 2, initialRetryTime: 100, maxRetryTime: 500 }, logLevel: logLevel.NOTHING });
}

export async function within<T>(operation: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(new Error('Kafka lifecycle deadline exceeded')); }, milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}
