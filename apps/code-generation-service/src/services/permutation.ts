import { FF1 } from '@noble/ciphers/ff1.js';
import { BASE62_ALPHABET, decodeBase62, formatBase62 } from '@repo/utils/base62';
import { permutationKeySchema } from '../config/env.js';

export function createPermutation(key: string): (value: bigint) => bigint {
  if (!permutationKeySchema.safeParse(key).success) throw new Error('Invalid short code permutation key');
  // Protocol constants: AES-256 FF1, radix 62, six digits, empty tweak.
  // Keep these and the key identical for every replica throughout this namespace's lifetime.
  const cipher = FF1(62, Buffer.from(key, 'hex'));
  return value => {
    const digits = Array.from(formatBase62(value), character => BASE62_ALPHABET.indexOf(character));
    const encrypted = cipher.encrypt(digits);
    return decodeBase62(encrypted.map(digit => BASE62_ALPHABET[digit]).join(''));
  };
}
