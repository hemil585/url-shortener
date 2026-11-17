import { sessionEnvironmentShape } from '@repo/config/session';
import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import { mongoDBEnvironmentShape, validMongoDBPool } from '@repo/config/mongodb';
import type { Environment } from '@repo/config/env';
import { SHORT_CODE_CAPACITY, SHORT_CODE_LENGTH } from '@repo/utils/base62';

export const permutationKeySchema = z.string().regex(/^[0-9a-fA-F]{64}$/);

export const envSchema = z.object({
  ...httpEnvironmentShape(3002),
  ...mongoDBEnvironmentShape,
  ...sessionEnvironmentShape,
  COUNTER_BLOCK_SIZE: z.coerce.number().int().min(1).max(Number(SHORT_CODE_CAPACITY)).default(10000),
  COUNTER_PREFETCH_THRESHOLD: z.coerce.number().min(0).max(1).default(0.1),
  SHORT_CODE_LENGTH: z.coerce.number().pipe(z.literal(SHORT_CODE_LENGTH)).default(SHORT_CODE_LENGTH),
  SHORT_CODE_PERMUTATION_KEY: permutationKeySchema,
  SHORT_URL_BASE: z.string().min(1).refine(value => {
    if (/[\s\\]/u.test(value) || !/^https?:\/\/[^/]/i.test(value) ||
        Array.from(value).some(character => character.charCodeAt(0) < 32 || (character.charCodeAt(0) >= 127 && character.charCodeAt(0) <= 159))) return false;
    try {
      const url = new URL(value);
      return !!url.hostname && !url.username && !url.password && !value.includes('@') &&
        !value.includes('?') && !value.includes('#');
    } catch { return false; }
  }, 'Short URL base must be an HTTP(S) URL without credentials, query or fragment')
    .transform(value => value.replace(/\/+$/, ''))
    .default('http://localhost:3000'),
}).refine(validMongoDBPool, {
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
