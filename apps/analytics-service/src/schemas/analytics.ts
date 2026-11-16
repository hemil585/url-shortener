import { z } from '@repo/config/env';
export const codeSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$/);
export const querySchema = z.strictObject({
  range: z.enum(['24h', '7d', '30d', '90d', 'all']).default('30d'),
});
export const groupSchema = querySchema.extend({ limit: z.coerce.number().int().min(1).max(50).default(10) });
export const exportSchema = querySchema.extend({ format: z.enum(['csv', 'json']).default('csv') });
export type Range = z.infer<typeof querySchema>['range'];
