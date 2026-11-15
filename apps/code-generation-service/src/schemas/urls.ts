import { z } from '@repo/config/env';

export const RESERVED_ALIASES: ReadonlySet<string> = new Set([
  'api', 'admin', 'login', 'logout', 'signup', 'register', 'dashboard',
  'analytics', 'health', 'ready', 'metrics', 'favicon.ico',
]);

const destination = z.string().min(1).max(2048).refine(value => {
  // Reject characters WHATWG parsing would silently discard or reinterpret.
  if (!/^https?:\/\//i.test(value) || /[\s\\]/u.test(value) ||
      Array.from(value).some(character => character.charCodeAt(0) < 32 || (character.charCodeAt(0) >= 127 && character.charCodeAt(0) <= 159))) return false;
  try {
    const url = new URL(value);
    const authority = value.slice(value.indexOf('://') + 3).split(/[/?#]/, 1)[0]!;
    return !!authority && ['http:', 'https:'].includes(url.protocol) && !!url.hostname &&
      !url.username && !url.password && !authority.includes('@');
  } catch { return false; }
}, 'Destination must be an HTTP(S) URL without credentials, whitespace or control characters');

export const createUrlSchema = z.strictObject({
  // Preserve accepted destination text, including query encoding and fragments.
  longUrl: destination,
  customAlias: z.string().min(4).max(32)
    .regex(/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])$/)
    .refine(value => !RESERVED_ALIASES.has(value.toLowerCase()), 'Alias is reserved')
    .optional(),
  expiresAt: z.iso.datetime({ offset: true })
    .transform(value => new Date(value))
    .refine(value => Number.isFinite(value.getTime()) && value.getTime() > Date.now(), 'Expiration must be in the future')
    .optional(),
});

export type CreateUrlInput = z.output<typeof createUrlSchema>;
