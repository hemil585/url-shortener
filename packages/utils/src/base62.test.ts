import { describe, expect, it } from 'vitest';
import { BASE62_ALPHABET, SHORT_CODE_CAPACITY, encodeBase62, decodeBase62, formatBase62, decodeShortCode } from './base62.js';

describe('Base62', () => {
  it('uses the fixed case-sensitive alphabet and preserves bigint round trips', () => {
    expect(BASE62_ALPHABET).toBe('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');
    for (const value of [0n, 1n, 9n, 10n, 35n, 36n, 61n, 62n, 62n ** 5n, SHORT_CODE_CAPACITY - 2n, SHORT_CODE_CAPACITY - 1n, 9007199254740993n, (1n << 63n) - 1n]) {
      expect(decodeBase62(encodeBase62(value))).toBe(value);
    }
    expect(encodeBase62(62n)).toBe('10');
    expect(decodeBase62('a')).toBe(10n);
    expect(decodeBase62('A')).toBe(36n);
  });

  it('formats the complete six-character domain without truncation', () => {
    expect(SHORT_CODE_CAPACITY).toBe(56800235584n);
    expect(formatBase62(0n)).toBe('000000');
    expect(formatBase62(SHORT_CODE_CAPACITY - 1n)).toBe('ZZZZZZ');
    for (let value = 0n; value < 5000n; value++) {
      const code = formatBase62(value);
      expect(code).toHaveLength(6);
      expect(decodeShortCode(code)).toBe(value);
    }
    expect(() => formatBase62(SHORT_CODE_CAPACITY)).toThrow('capacity');
    expect(() => formatBase62(1n << 63n)).toThrow('capacity');
  });

  it('rejects negative, empty, malformed, and incorrectly sized inputs', () => {
    expect(() => encodeBase62(-1n)).toThrow();
    expect(() => formatBase62(-1n)).toThrow();
    for (const value of ['', 'abc-def', 'ab_cd', 'abc def', '123\n', 'é', '😃']) {
      expect(() => decodeBase62(value)).toThrow();
    }
    for (const value of ['', 'abc', '0000000', '00000!']) expect(() => decodeShortCode(value)).toThrow();
  });
});
