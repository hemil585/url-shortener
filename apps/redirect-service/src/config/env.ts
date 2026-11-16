import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import { mongoDBEnvironmentShape, validMongoDBPool } from '@repo/config/mongodb';
import type { Environment } from '@repo/config/env';
import { redisEnvironmentShape } from '@repo/cache';
import { producerEnvironmentShape } from '@repo/messaging';

export const envSchema = z.object({ ...httpEnvironmentShape(3001), ...mongoDBEnvironmentShape, ...redisEnvironmentShape, ...producerEnvironmentShape }).refine(validMongoDBPool, {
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
