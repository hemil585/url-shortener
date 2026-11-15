import { describe, expect, it } from 'vitest';
import { FF1 } from '@noble/ciphers/ff1.js';
import { BASE62_ALPHABET, SHORT_CODE_CAPACITY, decodeBase62, formatBase62 } from '@repo/utils/base62';
import { createPermutation } from './permutation.js';

// Public NIST FF1 sample #7 test key, never used by application configuration.
const key = '2B7E151628AED2A6ABF7158809CF4F3CEF4359D8D580AA4F7F036D6F04FC6A94';

describe('FF1 permutation', () => {
  it('matches the published AES-256 NIST known-answer vector', () => {
    // https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Standards-and-Guidelines/documents/examples/FF1samples.pdf
    const cipher = FF1(10, Buffer.from(key, 'hex'));
    expect(cipher.encrypt([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([6, 6, 5, 7, 6, 6, 7, 0, 0, 9]);
  });

  it('is deterministic between replicas and produces distinct outputs for 20000 sampled inputs', () => {
    const permute = createPermutation(key);
    const replica = createPermutation(key);
    const inverse = FF1(62, Buffer.from(key, 'hex'));
    const seen = new Set<bigint>();
    for (let value = 0n; value < 20000n; value++) {
      const output = permute(value);
      seen.add(output);
      if (value % 100n === 0n) {
        expect(replica(value)).toBe(output);
        const digits = Array.from(formatBase62(output), character => BASE62_ALPHABET.indexOf(character));
        expect(decodeBase62(inverse.decrypt(digits).map(digit => BASE62_ALPHABET[digit]).join(''))).toBe(value);
      }
    }
    expect(seen.size).toBe(20000);
    // This regression sample is not a proof: uniqueness follows from FF1's permutation.
  });

  it('covers both boundaries, changes with the key, and obscures neighboring IDs', () => {
    const permute = createPermutation(key);
    const differentKey = createPermutation('ab'.repeat(32));
    const inverse = FF1(62, Buffer.from(key, 'hex'));
    const outputs = [0n, 1n, 2n, 3n, SHORT_CODE_CAPACITY - 2n, SHORT_CODE_CAPACITY - 1n].map(value => {
      const output = permute(value);
      expect(output).toBeGreaterThanOrEqual(0n);
      expect(output).toBeLessThan(SHORT_CODE_CAPACITY);
      expect(formatBase62(output)).toMatch(/^[0-9a-zA-Z]{6}$/);
      expect(differentKey(value)).not.toBe(output);
      const digits = Array.from(formatBase62(output), character => BASE62_ALPHABET.indexOf(character));
      expect(decodeBase62(inverse.decrypt(digits).map(digit => BASE62_ALPHABET[digit]).join(''))).toBe(value);
      return output;
    });
    expect(new Set(outputs).size).toBe(outputs.length);
    expect(outputs[1]! - outputs[0]!).not.toBe(1n);
    expect(outputs[2]! - outputs[1]!).not.toBe(1n);
    // Lock the public protocol against accidental alphabet/tweak/length changes.
    expect([0n, 1n, 2n, SHORT_CODE_CAPACITY - 1n].map(value => formatBase62(permute(value))))
      .toEqual(['d7vCkS', 'e4HEo3', '9wi1kN', 'xRjhN2']);
    expect(() => permute(-1n)).toThrow();
    expect(() => permute(SHORT_CODE_CAPACITY)).toThrow();
  });

  it('rejects missing, non-hex, and incorrectly sized keys without exposing them', () => {
    for (const invalid of ['', 'private-key', '00'.repeat(16), '00'.repeat(33), 'gg'.repeat(32), ` ${key}`]) {
      expect(() => createPermutation(invalid)).toThrow('Invalid short code permutation key');
    }
  });
});
