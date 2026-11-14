import { z } from './env.js';

export const mongoDBEnvironmentShape = {
  MONGODB_URI: z.string().trim().regex(/^mongodb(?:\+srv)?:\/\/[^\s]+$/),
  MONGODB_DB_NAME: z.string().trim().min(1).max(63).regex(/^[a-zA-Z0-9_-]+$/),
  MONGODB_MAX_POOL_SIZE: z.coerce.number().int().min(1).default(10),
  MONGODB_MIN_POOL_SIZE: z.coerce.number().int().min(0).default(0),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(1).default(5000),
};

export function validMongoDBPool(config: { MONGODB_MIN_POOL_SIZE: number; MONGODB_MAX_POOL_SIZE: number }): boolean {
  return config.MONGODB_MIN_POOL_SIZE <= config.MONGODB_MAX_POOL_SIZE;
}

export const mongoDBEnvSchema = z.object(mongoDBEnvironmentShape).refine(validMongoDBPool, {
  path: ['MONGODB_MIN_POOL_SIZE'], message: 'Minimum pool size must not exceed maximum',
});

export type MongoDBConfig = z.infer<typeof mongoDBEnvSchema>;
