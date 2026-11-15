import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUrlSchema, RESERVED_ALIASES } from './urls.js';
import { parseEnv } from '../config/env.js';

afterEach(() => { vi.useRealTimers(); });
const valid = { longUrl: 'https://example.com/a%2Fb?q=a%20b#fragment' };

describe('URL creation validation', () => {
  it('preserves accepted destinations and case-sensitive aliases', () => {
    for (const longUrl of [valid.longUrl, 'http://localhost:8080/path', 'https://例え.jp/path', 'HTTPS://EXAMPLE.COM']) {
      expect(createUrlSchema.parse({ longUrl }).longUrl).toBe(longUrl);
    }
    for (const customAlias of ['Ab12', 'A_b-c', 'a'.repeat(32)]) {
      expect(createUrlSchema.parse({ ...valid, customAlias }).customAlias).toBe(customAlias);
    }
    expect(createUrlSchema.parse(valid).expiresAt).toBeUndefined();
  });

  it('rejects malformed destinations, credentials, controls and unsupported protocols', () => {
    for (const longUrl of [
      '', 'not-a-url', '/relative', 'https://', 'https:///example.com',
      'javascript:alert(1)', 'data:text/plain,a', 'file:///a', 'ftp://example.com', 'mailto:a@b.com',
      'https://user:password@example.com', 'https://@example.com', 'https://user@example.com',
      ' https://example.com', 'https://example.com ', 'https://exa\nmple.com',
      'https://example.com/\u0000', 'https://example.com/\u007f', 'https://example.com/\u0085',
      'https:\\example.com', 'https://example.com\\path', 'https://example.com/' + 'a'.repeat(2048),
    ]) expect(createUrlSchema.safeParse({ longUrl }).success, longUrl).toBe(false);
    expect(createUrlSchema.safeParse({}).success).toBe(false);
    expect(createUrlSchema.safeParse({ longUrl: 123 }).success).toBe(false);
  });

  it('rejects invalid and reserved aliases case-insensitively', () => {
    for (const customAlias of ['', 'abc', 'a'.repeat(33), '-abcd', 'abcd-', '_abcd', 'abcd_', 'ab/cd', 'ab cd', 'ab.cd', 'ab%2fcd', 'éabc', ...RESERVED_ALIASES, ...Array.from(RESERVED_ALIASES, value => value.toUpperCase())]) {
      expect(createUrlSchema.safeParse({ ...valid, customAlias }).success, customAlias).toBe(false);
    }
  });

  it('requires a valid future date with an explicit timezone', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    for (const expiresAt of ['2030-01-01T00:00:01Z', '2030-01-01T06:00:00+05:30']) {
      expect(createUrlSchema.parse({ ...valid, expiresAt }).expiresAt).toBeInstanceOf(Date);
    }
    for (const expiresAt of ['invalid', '', '2029-12-31T23:59:59Z', '2030-01-01T00:00:00Z', '2031-01-01', '2031-01-01T00:00:00', '2031-02-30T00:00:00Z', null, 123]) {
      expect(createUrlSchema.safeParse({ ...valid, expiresAt }).success).toBe(false);
    }
  });

  it('rejects all unknown and internal fields', () => {
    for (const key of ['_id', 'createdAt', 'updatedAt', 'isActive', 'userId', 'shortCode', 'unknown']) {
      expect(createUrlSchema.safeParse({ ...valid, [key]: 'untrusted' }).success).toBe(false);
    }
    for (const body of [null, [], 'text', { ...valid, customAlias: null }, { ...valid, expiresAt: null }]) {
      expect(createUrlSchema.safeParse(body).success).toBe(false);
    }
  });

  it('normalizes the configured short URL base and rejects ambiguous configuration', () => {
    const env = { MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB_NAME: 'unit_test', SHORT_CODE_PERMUTATION_KEY: '01'.repeat(32) };
    expect(parseEnv(env).SHORT_URL_BASE).toBe('http://localhost:3001');
    expect(parseEnv({ ...env, SHORT_URL_BASE: 'https://sho.rt/links///' }).SHORT_URL_BASE).toBe('https://sho.rt/links');
    for (const base of ['', '/relative', 'ftp://example.com', 'https://user:secret@example.com', 'https://example.com/?q=1', 'https://example.com/#frag', ' https://example.com', 'https://example.com/\n']) {
      expect(() => parseEnv({ ...env, SHORT_URL_BASE: base })).toThrow('SHORT_URL_BASE');
    }
  });
});
