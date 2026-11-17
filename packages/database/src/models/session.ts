import { Schema } from 'mongoose';
import type { Connection, InferSchemaType, Model } from 'mongoose';
export const sessionSchema = new Schema({
  tokenHash: { type: String, required: true, match: /^[a-f0-9]{64}$/, select: false },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
}, { collection: 'sessions', autoIndex: false, autoCreate: false, bufferCommands: false });
sessionSchema.index({ tokenHash: 1 }, { unique: true });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export type SessionRecord = InferSchemaType<typeof sessionSchema>;
export function getSessionModel(connection: Connection): Model<SessionRecord> {
  return (connection.models.Session as Model<SessionRecord> | undefined) ?? connection.model<SessionRecord>('Session', sessionSchema);
}
