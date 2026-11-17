import { sessionEnvironmentShape } from '@repo/config/session';
import { mongoDBEnvironmentShape, validMongoDBPool } from '@repo/config/mongodb';
import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import type { Environment } from '@repo/config/env';
import { kafkaEnvironmentShape } from '@repo/messaging';
import { clickhouseEnvironmentShape } from '@repo/analytics-db';

export const envSchema = z.object({ ...httpEnvironmentShape(3003), ...mongoDBEnvironmentShape, ...sessionEnvironmentShape, ...kafkaEnvironmentShape, ...clickhouseEnvironmentShape,
  KAFKA_CONSUMER_GROUP: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).default('url-clicks-validation'),
  CLICKHOUSE_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(500),
  ANALYTICS_EXPORT_MAX_ROWS: z.coerce.number().int().min(1).max(10000).default(10000),
  GEOIP_DB_PATH: z.string().default(''),
}).refine(validMongoDBPool, { path: ['MONGODB_MIN_POOL_SIZE'], message: 'Invalid MongoDB pool sizes' });
export type Env = z.infer<typeof envSchema>;

export function parseEnv(values: Environment): Env {
  return validateEnvironment(envSchema, {
    ...values,
    PORT: values.PORT ?? values.ANALYTICS_SERVICE_PORT ?? values.ANALYTICS_API_PORT,
  });
}

export function loadEnv(): Env {
  return parseEnv(loadEnvironment([
    new URL('../../.env', import.meta.url),
  ]));
}
