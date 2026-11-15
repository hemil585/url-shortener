import { isDatabaseUnavailable, isShortCodeConflict } from '@repo/database';
import type { getUrlModel } from '@repo/database';
import type { CreateUrlResponse } from '@repo/types';
import { HttpError } from '@repo/utils/http';
import type { CreateUrlInput } from '../schemas/urls.js';

export async function createUrl(
  input: CreateUrlInput,
  dependencies: {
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
  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Expiration must be in the future');
  }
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
    if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Expiration must be in the future');
    }
    try {
      const document = await model().create({
        shortCode, longUrl: input.longUrl, isActive: true, isCustomAlias,
        ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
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
