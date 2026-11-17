import type { Connection } from 'mongoose';
import { getSessionModel } from './models/session.js';
import { getUrlModel } from './models/url.js';
export interface Session { id: string; expiresAt: Date }
export interface SessionStore {
  find(hash: string, now: Date): Promise<Session | null>;
  create(hash: string, expiresAt: Date, now: Date): Promise<Session>;
  revoke(hash: string): Promise<void>;
  owns(sessionId: string, code: string): Promise<boolean>;
}
export function createSessionStore(connection: () => Connection): SessionStore {
  return {
    async find(tokenHash, now) {
      const row = await getSessionModel(connection()).findOne({ tokenHash, expiresAt: { $gt: now } }).select({ _id: 1, expiresAt: 1 }).maxTimeMS(2000).lean().exec();
      return row ? { id: row._id.toString(), expiresAt: row.expiresAt } : null;
    },
    async create(tokenHash, expiresAt, createdAt) {
      const row = await getSessionModel(connection()).create({ tokenHash, expiresAt, createdAt });
      return { id: row._id.toString(), expiresAt: row.expiresAt };
    },
    async revoke(tokenHash) { await getSessionModel(connection()).deleteOne({ tokenHash }).maxTimeMS(2000).exec(); },
    async owns(sessionId, shortCode) { return await getUrlModel(connection()).exists({ sessionId, shortCode }).maxTimeMS(2000).exec() !== null; },
  };
}
