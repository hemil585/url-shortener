import { UAParser } from 'ua-parser-js';
import type { UrlClickEvent } from '@repo/messaging';
import type { ClickRow } from '@repo/analytics-db';

export function enrichEvent(event: UrlClickEvent): ClickRow {
  let browser = 'Unknown', os = 'Unknown';
  let device: ClickRow['device'] = 'unknown';
  if (event.userAgent) {
    const parsed = new UAParser(event.userAgent).getResult();
    browser = parsed.browser.name?.slice(0, 64) || 'Unknown';
    os = parsed.os.name?.slice(0, 64) || 'Unknown';
    const type = parsed.device.type;
    device = type === 'mobile' || type === 'tablet' ? type : !type && parsed.os.name && parsed.browser.name ? 'desktop' : 'unknown';
  }
  let referrer = 'Direct / Unknown';
  if (event.referrer) {
    try { const url = new URL(event.referrer); if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) referrer = url.hostname.replace(/^www\./, '').slice(0, 253); }
    catch { /* Malformed optional metadata stays unknown. */ }
  }
  return {
    eventId: event.eventId, shortCode: event.shortCode, timestamp: event.timestamp,
    visitorId: event.visitorId ?? null, country: event.country ?? 'Unknown', referrer, device, browser, os,
    source: event.source, eventVersion: event.version, ingestedAt: new Date().toISOString()
  };
}
