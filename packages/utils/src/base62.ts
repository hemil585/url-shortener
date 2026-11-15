export const BASE62_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const SHORT_CODE_LENGTH = 6;
export const SHORT_CODE_CAPACITY = 62n ** BigInt(SHORT_CODE_LENGTH);

export function encodeBase62(value: bigint): string {
  if (typeof value !== 'bigint' || value < 0n) throw new RangeError('Base62 requires a nonnegative bigint');
  let result = '';
  do {
    result = BASE62_ALPHABET[Number(value % 62n)] + result;
    value /= 62n;
  } while (value > 0n);
  return result;
}

export function decodeBase62(value: string): bigint {
  if (!value.length) throw new RangeError('Base62 input must not be empkty');
  let result = 0n;
  for (const character of value) {
    const digit = BASE62_ALPHABET.indexOf(character);
    if (digit < 0) throw new RangeError('Invalid Base62 character');
    result = result * 62n + BigInt(digit);
  }
  return result;
}

export function formatBase62(value: bigint): string {
  if (value >= SHORT_CODE_CAPACITY) throw new RangeError('Value exceeds six-character Base62 capacity');
  return encodeBase62(value).padStart(SHORT_CODE_LENGTH, '0');
}

export function decodeShortCode(value: string): bigint {
  if (value.length !== SHORT_CODE_LENGTH) throw new RangeError('Short codes must contain exactly six characters');
  return decodeBase62(value);
}
