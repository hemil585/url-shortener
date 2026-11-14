import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import { mongoDBEnvironmentShape, validMongoDBPool } from '@repo/config/mongodb';
import type { Environment } from '@repo/config/env';

export const envSchema = z.object({ ...httpEnvironmentShape(3002), ...mongoDBEnvironmentShape }).refine(validMongoDBPool, {
  path: ['MONGODB_MIN_POOL_SIZE'], message: 'Minimum pool size must not exceed maximum',
});
export type Env = z.infer<typeof envSchema>;

export function parseEnv(values: Environment): Env {
  return validateEnvironment(envSchema, {
    ...values,
    PORT: values.PORT ?? values.CODE_GENERATION_SERVICE_PORT,
  });
}

export function loadEnv(): Env {
  return parseEnv(loadEnvironment([
    new URL('../../.env', import.meta.url),
  ]));
}
