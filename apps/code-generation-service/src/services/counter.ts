import { URL_COUNTER_ID } from '@repo/database';
import type { getCounterModel } from '@repo/database';
import { SHORT_CODE_CAPACITY } from '@repo/utils/base62';

export interface IdRange { start: bigint; end: bigint }

export async function reserveRange(blockSize: bigint, counter: ReturnType<typeof getCounterModel>): Promise<IdRange> {
  if (typeof blockSize !== 'bigint' || blockSize < 1n || blockSize > SHORT_CODE_CAPACITY) {
    throw new RangeError('Invalid counter block size');
  }

  // A guarded $inc is one atomic operation. Never upsert on the reservation path.
  // Reserve only whole blocks; a tail smaller than blockSize remains unreserved.
  let result;
  try {
    result = await counter.findOneAndUpdate(
      { _id: URL_COUNTER_ID, value: { $type: 'long', $gte: 0n, $lte: SHORT_CODE_CAPACITY - blockSize } },
      { $inc: { value: blockSize } },
      {
        returnDocument: 'after', upsert: false, projection: { value: 1 },
        // Prevent the driver from promoting small BSON Long results to Number.
        useBigInt64: true,
        writeConcern: { w: 'majority', j: true, wtimeout: 5000 },
      },
    ).exec();
  } catch {
    // A timeout/network error may have committed. Never infer its range or read it back.
    // A later call is a new reservation; driver-level retryable writes retain their identity.
    throw new Error('Counter reservation unconfirmed; no IDs were issued');
  }
  if (!result) throw new Error('URL counter missing, invalid, or insufficient capacity for this block');
  const end = result.value;
  if (typeof end !== 'bigint' || end < blockSize || end > SHORT_CODE_CAPACITY) {
    throw new Error('Invalid counter reservation result; no IDs were issued');
  }
  return { start: end - blockSize + 1n, end };
}
