import { z } from '@repo/config/env';
import { isValidShortCode } from '@repo/cache';

// Reuse the namespace grammar: generated Base62 codes and case-sensitive aliases.
export const redirectParamsSchema = z.object({ code: z.string().refine(isValidShortCode) });
