import { describe, expect, it } from 'vitest';
import { SHORT_CODE_CAPACITY, formatBase62 } from '@repo/utils/base62';
import { parseEnv } from '../config/env.js';
import { createCodeGenerator } from './code.js';
import { createPermutation } from './permutation.js';

const values = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test',
  SHORT_CODE_PERMUTATION_KEY: '01'.repeat(32),
  COUNTER_BLOCK_SIZE: '100', COUNTER_PREFETCH_THRESHOLD: '0',
};

describe('short code generation', () => {
  it('composes allocation, permutation and encoding across concurrent replicas', async () => {
    let highest = 0n;
    const reserve = async (size: bigint) => {
      const start = highest + 1n;
      highest += size;
      return { start, end: highest };
    };
    const env = parseEnv(values);
    const first = createCodeGenerator(env, reserve);
    const second = createCodeGenerator(env, reserve);
    const codes = await Promise.all(Array.from({ length: 2000 }, (_, index) => (index % 2 ? first : second).generateShortCode()));
    expect(new Set(codes).size).toBe(2000);
    expect(codes.every(code => /^[0-9a-zA-Z]{6}$/.test(code))).toBe(true);
    await Promise.all([first.close(), second.close()]);
    await expect(first.generateShortCode()).rejects.toThrow('closed');
  });

  it('maps the first and last reserved IDs onto both numeric domain boundaries', async () => {
    const env = parseEnv({ ...values, COUNTER_BLOCK_SIZE: '1' });
    const permute = createPermutation(env.SHORT_CODE_PERMUTATION_KEY);
    for (const id of [1n, SHORT_CODE_CAPACITY]) {
      const generator = createCodeGenerator(env, async () => ({ start: id, end: id }));
      expect(await generator.generateShortCode()).toBe(formatBase62(permute(id - 1n)));
      await generator.close();
    }
  });

  it('validates every setting and preserves safe defaults and secret-free errors', () => {
    expect(parseEnv({ ...values, COUNTER_BLOCK_SIZE: undefined, COUNTER_PREFETCH_THRESHOLD: undefined })).toMatchObject({
      COUNTER_BLOCK_SIZE: 10000, COUNTER_PREFETCH_THRESHOLD: 0.1, SHORT_CODE_LENGTH: 6,
    });
    for (const overrides of [
      { COUNTER_BLOCK_SIZE: '0' }, { COUNTER_BLOCK_SIZE: '1.5' }, { COUNTER_BLOCK_SIZE: String(SHORT_CODE_CAPACITY + 1n) },
      { COUNTER_PREFETCH_THRESHOLD: '-0.1' }, { COUNTER_PREFETCH_THRESHOLD: '1.1' }, { COUNTER_PREFETCH_THRESHOLD: 'NaN' },
      { SHORT_CODE_LENGTH: '5' }, { SHORT_CODE_LENGTH: '7' }, { SHORT_CODE_PERMUTATION_KEY: undefined },
      { SHORT_CODE_PERMUTATION_KEY: 'super-private-invalid-value' },
    ]) {
      expect(() => parseEnv({ ...values, ...overrides })).toThrow('Invalid environment configuration');
    }
    try { parseEnv({ ...values, SHORT_CODE_PERMUTATION_KEY: 'super-private-invalid-value' }); }
    catch (error) {
      expect(String(error)).toContain('SHORT_CODE_PERMUTATION_KEY');
      expect(String(error)).not.toContain('super-private-invalid-value');
    }
  });
});
