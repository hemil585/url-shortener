import type { Connection } from 'mongoose';
import { getSessionModel } from './models/session.js';
import { getUrlModel } from './models/url.js';

export async function initializeIndexes(connection: Connection): Promise<void> {
  // createIndexes is additive/idempotent; it never synchronizes or drops indexes.
  await getUrlModel(connection).createIndexes();
  await getSessionModel(connection).createIndexes();
  // MongoDB creates the Counter collection's _id index when the collection is first created.
}
