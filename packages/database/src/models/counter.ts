import { Schema } from 'mongoose';
import type { Connection, InferSchemaType, Model } from 'mongoose';

const maxCounter = (1n << 63n) - 1n;
export const URL_COUNTER_ID = 'url-counter';

export const counterSchema = new Schema({
  _id: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
  value: {
    type: Schema.Types.BigInt,
    required: true,
    // Reject numbers before Mongoose can cast values that have already lost precision.
    cast: (value: unknown) => {
      if (typeof value === 'number') throw new TypeError('Counter values must not use JavaScript Number');
      return Schema.Types.BigInt.cast()(value) as bigint | null | undefined;
    },
    validate: {
      validator: (value: bigint) => value >= 0n && value <= maxCounter,
      message: 'Counter value must fit a nonnegative signed BSON 64-bit integer',
    },
  },
}, {
  collection: 'counters',
  versionKey: false,
  autoIndex: false,
  autoCreate: false,
  bufferCommands: false,
});

export type CounterRecord = InferSchemaType<typeof counterSchema>;

export function getCounterModel(connection: Connection): Model<CounterRecord> {
  return (connection.models.Counter as Model<CounterRecord> | undefined) ?? connection.model<CounterRecord>('Counter', counterSchema);
}

// Explicit provisioning only. Re-running this operation never changes an existing value.
export async function initializeCounter(connection: Connection): Promise<void> {
  await getCounterModel(connection).updateOne(
    { _id: URL_COUNTER_ID },
    { $setOnInsert: { value: 0n } },
    { upsert: true, writeConcern: { w: 'majority', j: true, wtimeout: 5000 } },
  ).exec();
}
