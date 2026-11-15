import mongoose from 'mongoose';

export function isShortCodeConflict(error: unknown): boolean {
  return error instanceof mongoose.mongo.MongoServerError && error.code === 11000 &&
    typeof error.keyPattern === 'object' && error.keyPattern !== null &&
    Object.keys(error.keyPattern).length === 1 && error.keyPattern.shortCode === 1;
}

export function isDatabaseUnavailable(error: unknown): boolean {
  return error instanceof mongoose.mongo.MongoNetworkError ||
    error instanceof mongoose.mongo.MongoServerSelectionError ||
    error instanceof mongoose.Error.MongooseServerSelectionError;
}
