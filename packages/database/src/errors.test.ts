import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { isDatabaseUnavailable, isShortCodeConflict } from './errors.js';

describe('MongoDB error classification', () => {
  it('only recognizes shortCode duplicate-key errors', () => {
    expect(isShortCodeConflict(new mongoose.mongo.MongoServerError({ code: 11000, keyPattern: { shortCode: 1 } }))).toBe(true);
    for (const error of [
      { code: 11000, keyPattern: { shortCode: 1 } },
      new mongoose.mongo.MongoServerError({ code: 11000, keyPattern: { _id: 1 } }),
      new mongoose.mongo.MongoServerError({ code: 11000 }),
      new mongoose.mongo.MongoServerError({ code: 11000, keyPattern: { shortCode: 1, userId: 1 } }),
      new mongoose.mongo.MongoServerError({ code: 123, keyPattern: { shortCode: 1 } }),
      null,
    ]) expect(isShortCodeConflict(error)).toBe(false);
  });

  it('recognizes driver network/selection errors without classifying every failure as unavailability', () => {
    expect(isDatabaseUnavailable(new mongoose.mongo.MongoNetworkError('private connection'))).toBe(true);
    expect(isDatabaseUnavailable(new mongoose.Error.MongooseServerSelectionError('private connection'))).toBe(true);
    expect(isDatabaseUnavailable(new Error('ordinary failure'))).toBe(false);
    expect(isDatabaseUnavailable(new mongoose.mongo.MongoServerError({ code: 11000 }))).toBe(false);
  });
});
