import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import type { Environment } from '@repo/config/env';

export const envSchema = z.object(httpEnvironmentShape(3003));
export type Env = z.infer<typeof envSchema>;

export function parseEnv(values: Environment): Env {
  return validateEnvironment(envSchema, {
    ...values,
    PORT: values.PORT ?? values.ANALYTICS_SERVICE_PORT ?? values.ANALYTICS_API_PORT,
  });
}

export function loadEnv(): Env {
  return parseEnv(loadEnvironment([
    new URL('../../../../.env', import.meta.url),
    new URL('../../.env', import.meta.url),
  ]));
}
