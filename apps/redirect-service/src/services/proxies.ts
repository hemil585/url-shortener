import { lookup } from 'node:dns/promises';
import { within } from '@repo/messaging';
import { normalizeIp } from './geoip.js';

// DNS refresh stays outside the request path; failures remove stale trust entries.
export function createGatewayTrust(host: string, log: { warn(message: string): void },
  resolve: (host: string) => Promise<{ address: string }[]> = host => lookup(host, { all: true }),
) {
  const addresses = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let pending: Promise<void> | undefined;
  let closed = false;
  let unavailable = false;
  function refresh(): Promise<void> {
    if (pending) return pending;
    pending = (async () => {
      try {
        const peers = await within(resolve(host), 2000);
        if (closed) return;
        addresses.clear();
        for (const peer of peers) addresses.add(normalizeIp(peer.address));
        unavailable = false;
      } catch {
        addresses.clear();
        if (!closed && !unavailable) log.warn('Trusted gateway resolution failed; forwarded visitor IPs will be ignored');
        unavailable = true;
      }
    })().finally(() => { pending = undefined; });
    return pending;
  }
  return {
    isTrusted(address: string, hop: number): boolean { return hop === 0 && addresses.has(normalizeIp(address)); },
    async start(): Promise<void> {
      if (!host || closed || timer) return;
      await refresh();
      if (!closed) { timer = setInterval(() => { void refresh(); }, 30000); timer.unref(); }
    },
    async close(): Promise<void> {
      closed = true; clearInterval(timer); addresses.clear(); await pending;
    },
  };
}
