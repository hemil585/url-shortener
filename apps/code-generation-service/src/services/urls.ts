import { isDatabaseUnavailable, isShortCodeConflict } from '@repo/database';
import type { getUrlModel } from '@repo/database';
import type { CreateUrlResponse } from '@repo/types';
import { HttpError } from '@repo/utils/http';
import type { CreateUrlInput } from '../schemas/urls.js';

// Clamp leap-day anniversaries to February 28, preserving UTC time of day.
export function oneYearAfter(createdAt: Date): Date {
  const result = new Date(createdAt);
  result.setUTCFullYear(result.getUTCFullYear() + 1);
  if (result.getUTCMonth() !== createdAt.getUTCMonth()) result.setUTCDate(0);
  return result;
}

export async function createUrl(
  input: CreateUrlInput,
  dependencies: {
    sessionId: string;
    model: () => ReturnType<typeof getUrlModel>;
    generateShortCode: () => Promise<string>;
    isConnected: () => boolean;
    shortUrlBase: string;
    warn: (message: string) => void;
  },
): Promise<CreateUrlResponse> {
  const { model, generateShortCode, isConnected, shortUrlBase, warn } = dependencies;
  const unavailable = () => new HttpError(503, 'SERVICE_UNAVAILABLE', 'URL storage is temporarily unavailable');
  if (!isConnected()) throw unavailable();
  const isCustomAlias = input.customAlias !== undefined;
  for (let attempt = 0; attempt < (isCustomAlias ? 1 : 3); attempt++) {
    let shortCode: string;
    try {
      shortCode = input.customAlias ?? await generateShortCode();
    } catch (error) {
      if (!isConnected() || isDatabaseUnavailable(error)) throw unavailable();
      // Raw generator/dependency exceptions must never contain connection details in logs.
      throw new Error('Short code generation failed');
    }
    try {
      const createdAt = new Date();
      const document = await model().create({
        sessionId: dependencies.sessionId, shortCode, longUrl: input.longUrl, isActive: true, isCustomAlias,
        createdAt, expiresAt: oneYearAfter(createdAt),
      });
      return {
        id: document._id.toString(), shortCode: document.shortCode,
        shortUrl: `${shortUrlBase}/${document.shortCode}`, longUrl: document.longUrl,
        createdAt: document.createdAt.toISOString(),
        expiresAt: document.expiresAt?.toISOString() ?? null,
        isCustomAlias: document.isCustomAlias,
      };
    } catch (error) {
      if (isShortCodeConflict(error)) {
        if (isCustomAlias) throw new HttpError(409, 'ALIAS_ALREADY_EXISTS', 'This custom alias is already taken');
        warn('Generated short code collision; retrying with a fresh ID if attempts remain');
        continue;
      }
      if (!isConnected() || isDatabaseUnavailable(error)) throw unavailable();
      throw new Error('URL persistence failed');
    }
  }
  throw new Error('Short code collision retry limit exhausted');
}

export async function aliasExists(alias: string, model: () => ReturnType<typeof getUrlModel>, isConnected: () => boolean): Promise<boolean> {
  if (!isConnected()) throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'URL storage is temporarily unavailable');
  try {
    // The unique shortCode index covers this read; expired/disabled records still reserve names.
    return (await model().exists({ shortCode: alias }).maxTimeMS(2000).exec()) !== null;
  } catch (error) {
    if (!isConnected() || isDatabaseUnavailable(error)) throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'URL storage is temporarily unavailable');
    throw new Error('Alias availability lookup failed');
  }
}
