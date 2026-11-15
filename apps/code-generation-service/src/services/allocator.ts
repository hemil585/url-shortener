import { SHORT_CODE_CAPACITY } from '@repo/utils/base62';
import type { IdRange } from './counter.js';

export type ReserveRange = (blockSize: bigint) => Promise<IdRange>;

export function createAllocator(
  reserve: ReserveRange,
  blockSize: bigint,
  prefetchThreshold = 0.1,
  onPrefetchFailure: () => void = () => { },
) {
  if (typeof blockSize !== 'bigint' || blockSize < 1n || blockSize > SHORT_CODE_CAPACITY) throw new RangeError('Invalid counter block size');
  if (!Number.isFinite(prefetchThreshold) || prefetchThreshold < 0 || prefetchThreshold > 1) throw new RangeError('Invalid prefetch threshold');
  const prefetchRemaining = BigInt(Math.floor(Number(blockSize) * prefetchThreshold));
  let current: { next: bigint; end: bigint } | undefined;
  let standby: IdRange | undefined;
  let refill: Promise<void> | undefined;
  let prefetchAttempted = false;
  let highestReserved = 0n;
  let closed = false;

  function refillBlock(): Promise<void> {
    if (refill) return refill;
    refill = Promise.resolve().then(() => {
      if (closed) throw new Error('ID allocator is closed');
      return reserve(blockSize);
    }).then(range => {
      if (closed) return; // Abandon even a confirmed block if shutdown began while waiting.
      if (typeof range.start !== 'bigint' || typeof range.end !== 'bigint' ||
        range.start <= highestReserved || range.end > SHORT_CODE_CAPACITY ||
        range.end - range.start + 1n !== blockSize) {
        throw new Error('Invalid or overlapping counter range');
      }
      highestReserved = range.end;
      standby = { ...range };
    }).finally(() => { refill = undefined; });
    return refill;
  }

  async function nextId(): Promise<bigint> {
    for (; ;) {
      if (closed) throw new Error('ID allocator is closed');
      if (current && current.next <= current.end) {
        // There is no await between checking and claiming an ID in this process.
        const id = current.next++;
        if (prefetchThreshold > 0 && !prefetchAttempted && !standby && !refill &&
          current.end - current.next + 1n <= prefetchRemaining) {
          prefetchAttempted = true;
          // Failed speculative work must not reject a request using a confirmed block.
          void refillBlock().catch(() => { if (!closed) onPrefetchFailure(); });
        }
        return id;
      }
      if (standby) {
        current = { next: standby.start, end: standby.end };
        standby = undefined;
        prefetchAttempted = false;
        continue;
      }
      await refillBlock();
    }
  }

  async function close(): Promise<void> {
    closed = true;
    current = undefined;
    standby = undefined;
    await refill?.catch(() => { });
  }

  return { nextId, close };
}
