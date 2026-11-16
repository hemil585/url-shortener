import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import type { Environment } from '@repo/config/env';
import { kafkaEnvironmentShape } from '@repo/messaging';

export const envSchema = z.object({ ...httpEnvironmentShape(3003), ...kafkaEnvironmentShape,
  KAFKA_CONSUMER_GROUP: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).default('url-clicks-validation'),
});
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
