import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env.js';
import { mongoDBEnvSchema } from './mongodb.js';

const values = { MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test' };

describe('MongoDB configuration', () => {
  it('requires an explicit target and supplies small-pool defaults', () => {
    expect(validateEnvironment(mongoDBEnvSchema, values)).toEqual({
      ...values, MONGODB_MAX_POOL_SIZE: 10, MONGODB_MIN_POOL_SIZE: 0, MONGODB_SERVER_SELECTION_TIMEOUT_MS: 5000,
    });
    expect(validateEnvironment(mongoDBEnvSchema, { ...values, MONGODB_MAX_POOL_SIZE: '2', MONGODB_MIN_POOL_SIZE: '2' }).MONGODB_MIN_POOL_SIZE).toBe(2);
    expect(() => validateEnvironment(mongoDBEnvSchema, {})).toThrow('MONGODB_URI');
  });

  it('rejects invalid targets and pool settings without leaking credentials', () => {
    for (const override of [
      { MONGODB_URI: 'https://secret-password' }, { MONGODB_DB_NAME: '' }, { MONGODB_DB_NAME: 'invalid/name' },
      { MONGODB_MAX_POOL_SIZE: '0' }, { MONGODB_MIN_POOL_SIZE: '-1' }, { MONGODB_MIN_POOL_SIZE: '11' },
      { MONGODB_MAX_POOL_SIZE: '1.5' }, { MONGODB_SERVER_SELECTION_TIMEOUT_MS: '0' },
    ]) {
      expect(() => validateEnvironment(mongoDBEnvSchema, { ...values, ...override })).toThrow('Invalid environment configuration');
      try { validateEnvironment(mongoDBEnvSchema, { ...values, ...override }); } catch (error) {
        expect((error as Error).message).not.toContain('secret-password');
      }
    }
  });
});
