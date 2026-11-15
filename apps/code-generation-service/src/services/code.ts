import { formatBase62 } from '@repo/utils/base62';
import type { Env } from '../config/env.js';
import { createAllocator } from './allocator.js';
import type { ReserveRange } from './allocator.js';
import { createPermutation } from './permutation.js';

export function createCodeGenerator(env: Env, reserve: ReserveRange, onPrefetchFailure?: () => void) {
  const permute = createPermutation(env.SHORT_CODE_PERMUTATION_KEY);
  const allocator = createAllocator(reserve, BigInt(env.COUNTER_BLOCK_SIZE), env.COUNTER_PREFETCH_THRESHOLD, onPrefetchFailure);
  return {
    async generateShortCode(): Promise<string> {
      // IDs 1..capacity cover the entire FF1 input domain 0..capacity-1 exactly once.
      return formatBase62(permute((await allocator.nextId()) - 1n));
    },
    close: allocator.close,
  };
}
