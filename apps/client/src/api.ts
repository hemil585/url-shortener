export interface Link {
  id?: string; shortCode: string; shortUrl: string; longUrl: string;
  createdAt: string; expiresAt: string | null; isCustomAlias: boolean;
}
export type Range = '24h' | '7d' | '30d' | '90d' | 'all';
export interface Overview { totalClicks: number; uniqueVisitors: number; unidentifiedClicks: number; qrScans: number; qrPercentage: number; lastClick: string | null }
export interface Series { interval: string; data: { timestamp: string; clicks: number }[] }
export interface Breakdown { data: { clicks: number; percentage: number; country?: string; referrer?: string; device?: string; browser?: string; operatingSystem?: string; source?: string }[] }
const base = ''; // Same-origin API proxy keeps the session cookie on the client origin.
export function safeUrl(value: string): boolean {
  try { const url = new URL(value); return /^https?:\/\//i.test(value) && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !/[\s\\]/.test(value) && !!value.slice(value.indexOf('://') + 3).split(/[/?#]/, 1)[0] && ![...value].some(char => char.charCodeAt(0) < 32 || (char.charCodeAt(0) >= 127 && char.charCodeAt(0) <= 159)); } catch { return false; }
}
export function validateDestination(value: string): string {
  const url = value.trim();
  if (!url) return 'Enter a destination URL.';
  if (url.length > 2048) return 'Use a URL with 2,048 characters or fewer.';
  return safeUrl(url) ? '' : 'Enter a valid http:// or https:// URL without spaces or credentials.';
}
export function validateAlias(value: string): string {
  const alias = value.trim();
  if (!alias) return '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$/.test(alias)) return 'Use 4–32 letters, numbers, hyphens or underscores; start and end with a letter or number.';
  return ['api', 'admin', 'login', 'logout', 'signup', 'register', 'dashboard', 'analytics', 'health', 'ready', 'metrics', 'favicon.ico'].includes(alias.toLowerCase()) ? 'This alias is reserved. Choose another.' : '';
}
export class ApiError extends Error {
  constructor(message: string, public readonly code?: string) { super(message); this.name = 'ApiError'; }
}
export function isLink(value: unknown): value is Link {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<Link>;
  return (row.id === undefined || typeof row.id === 'string') && typeof row.shortCode === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$/.test(row.shortCode) && typeof row.shortUrl === 'string' && safeUrl(row.shortUrl) && typeof row.longUrl === 'string' && safeUrl(row.longUrl) && typeof row.createdAt === 'string' && Number.isFinite(Date.parse(row.createdAt)) && (row.expiresAt === null || typeof row.expiresAt === 'string' && Number.isFinite(Date.parse(row.expiresAt))) && typeof row.isCustomAlias === 'boolean';
}
async function checked(response: Response): Promise<Response> {
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { error?: { message?: string; requestId?: string; code?: string } } | null;
    throw new ApiError(error?.error?.message ? `${error.error.message}${error.error.requestId ? ` (request ${error.error.requestId})` : ''}` : `Request failed (${response.status}). Try again.`, error?.error?.code);
  }
  return response;
}
function publicLink(link: Link): Link {
  return typeof window === 'undefined' ? link : { ...link, shortUrl: new URL('/' + link.shortCode, window.location.origin).href };
}
export async function createLink(input: { longUrl: string; customAlias?: string }): Promise<Link> {
  const response = await checked(await fetch(`${base}/api/v1/urls`, { credentials: 'same-origin', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(15000) }));
  const value: unknown = await response.json(); if (!isLink(value)) throw new Error('The server returned an invalid link.'); return publicLink(value);
}
export async function metric<T>(code: string, kind: string, range: Range, signal: AbortSignal): Promise<T> {
  return (await checked(await fetch(`${base}/api/v1/analytics/${encodeURIComponent(code)}/${kind}?range=${range}`, { credentials: 'same-origin', signal }))).json() as Promise<T>;
}
export async function exportData(code: string, range: Range, format: 'csv' | 'json'): Promise<void> {
  const response = await checked(await fetch(`${base}/api/v1/analytics/${encodeURIComponent(code)}/export?range=${range}&format=${format}`, { credentials: 'same-origin', signal: AbortSignal.timeout(15000) }));
  const url = URL.createObjectURL(await response.blob()); const anchor = document.createElement('a');
  anchor.href = url; anchor.download = `analytics-${code}-${range}.${format}`; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
let initialization: Promise<void> | undefined;
export function ensureSession(): Promise<void> {
  if (initialization) return initialization;
  initialization = (async () => {
    const response = await checked(await fetch('/api/v1/session', { credentials: 'same-origin', signal: AbortSignal.timeout(10000) }));
    const session = await response.json() as { sessionActive?: boolean };
    if (session.sessionActive !== true) await checked(await fetch('/api/v1/session', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10000) }));
  })().finally(() => { initialization = undefined; });
  return initialization;
}
export async function listLinks(cursor?: string): Promise<{ items: Link[]; nextCursor: string | null }> {
  const response = await checked(await fetch('/api/v1/urls?limit=20' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { credentials: 'same-origin', signal: AbortSignal.timeout(10000) }));
  const page = await response.json() as { items?: unknown; nextCursor?: unknown };
  if (!Array.isArray(page.items) || !page.items.every(isLink) || !(page.nextCursor === null || typeof page.nextCursor === 'string')) throw new Error('The server returned an invalid link list.');
  return { items: page.items.map(publicLink), nextCursor: page.nextCursor };
}
export function relative(value: string, now = Date.now()): string {
  const minutes = Math.round((Date.parse(value) - now) / 60000);
  if (Math.abs(minutes) < 1) return 'just now';
  const unit = Math.abs(minutes) < 60 ? 'minute' : Math.abs(minutes) < 1440 ? 'hour' : 'day';
  return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(Math.round(minutes / (unit === 'minute' ? 1 : unit === 'hour' ? 60 : 1440)), unit);
}

export async function shareShortUrl(url: string): Promise<string | null> {
  try {
    if (navigator.share) { await navigator.share({ title: 'Short link', url }); return 'Link shared.'; }
    await navigator.clipboard.writeText(url); return 'Short link copied to clipboard.';
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return null;
    return 'Sharing failed. Select and copy the short URL instead.';
  }
}

export type AliasStatus = 'idle' | 'checking' | 'available' | 'taken' | 'error';
export interface AliasResult { alias: string; available: boolean }
export async function aliasAvailability(alias: string, signal: AbortSignal): Promise<AliasResult> {
  const response = await checked(await fetch(`${base}/api/v1/urls/alias-availability?alias=${encodeURIComponent(alias)}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) }));
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object' || !('alias' in value) || value.alias !== alias || !('available' in value) || typeof value.available !== 'boolean') throw new Error('Invalid availability response');
  return { alias, available: value.available };
}
// One cancellable debounce per input value; late responses cannot publish after cleanup.
export function watchAlias(alias: string, update: (status: AliasStatus) => void,
  query: (alias: string, signal: AbortSignal) => Promise<AliasResult> = aliasAvailability): () => void {
  const controller = new AbortController(); let active = true;
  if (!alias || validateAlias(alias)) { update('idle'); return () => { active = false; controller.abort(); }; }
  update('checking');
  const timer = setTimeout(() => {
    void query(alias, controller.signal).then(result => { if (active) update(result.available ? 'available' : 'taken'); })
      .catch(() => { if (active) update('error'); });
  }, 450);
  return () => { active = false; clearTimeout(timer); controller.abort(); };
}
