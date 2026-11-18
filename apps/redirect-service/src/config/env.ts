import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import { mongoDBEnvironmentShape, validMongoDBPool } from '@repo/config/mongodb';
import type { Environment } from '@repo/config/env';
import { redisEnvironmentShape } from '@repo/cache';
import { producerEnvironmentShape } from '@repo/messaging';

export const envSchema = z.object({ ...httpEnvironmentShape(3001), ...mongoDBEnvironmentShape, ...redisEnvironmentShape, ...producerEnvironmentShape,
  GEOIP_DB_PATH: z.string().default(''),
  TRUSTED_GATEWAY_HOST: z.string().regex(/^[a-zA-Z0-9.-]*$/).max(253).default(''),
  VISITOR_TRACKING_ENABLED: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  VISITOR_ID_HMAC_SECRET: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  VISITOR_COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform(value => value === 'true'),
  VISITOR_COOKIE_MAX_AGE_DAYS: z.coerce.number().int().min(1).max(365).default(90),
}).refine(validMongoDBPool, {
  path: ['MONGODB_MIN_POOL_SIZE'], message: 'Minimum pool size must not exceed maximum',
});
export type Env = z.infer<typeof envSchema>;

export function parseEnv(values: Environment): Env {
  return validateEnvironment(envSchema, {
    ...values,
    PORT: values.PORT ?? values.REDIRECT_SERVICE_PORT,
  });
}

export function loadEnv(): Env {
  return parseEnv(loadEnvironment([
    new URL('../../.env', import.meta.url),
  ]));
}
