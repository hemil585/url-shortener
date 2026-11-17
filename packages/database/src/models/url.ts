import { Schema } from 'mongoose';
import type { Connection, InferSchemaType, Model } from 'mongoose';

export const urlSchema = new Schema({
  shortCode: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
  longUrl: { type: String, required: true, trim: true, minlength: 1, maxlength: 8192 },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session' },
  userId: { type: String, trim: true, minlength: 1, maxlength: 256 },
  expiresAt: { type: Date },
  isActive: { type: Boolean, default: true },
  isCustomAlias: { type: Boolean, default: false },
}, {
  collection: 'urls', timestamps: true,
  autoIndex: false, autoCreate: false, bufferCommands: false,
});

urlSchema.index({ shortCode: 1 }, { unique: true });
urlSchema.index({ sessionId: 1, createdAt: -1, _id: -1 });
urlSchema.index({ userId: 1, createdAt: -1 });

export type UrlRecord = InferSchemaType<typeof urlSchema>;

export function getUrlModel(connection: Connection): Model<UrlRecord> {
  return (connection.models.Url as Model<UrlRecord> | undefined) ?? connection.model<UrlRecord>('Url', urlSchema);
}
