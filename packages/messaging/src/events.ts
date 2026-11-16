import { z } from '@repo/config/env';

export const CLICK_TOPIC = 'url.clicks';
export const clickEventSchema = z.strictObject({
  version: z.literal(1), eventId: z.uuid(),
  shortCode: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$/),
  timestamp: z.iso.datetime({ precision: 3 }), source: z.enum(['link', 'qr']),
  visitorId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  referrer: z.string().max(256).refine(value => {
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && url.origin === value; }
    catch { return false; }
  }).optional(),
  userAgent: z.string().max(256).regex(/^[\u0020-\u007e]*$/).optional(),
  country: z.string().regex(/^[A-Z]{2}$/).optional(),
});
export type UrlClickEvent = z.infer<typeof clickEventSchema>;
