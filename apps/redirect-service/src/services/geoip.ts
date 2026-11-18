import { BlockList, isIP } from 'node:net';
import { open } from 'maxmind';
import type { CountryResponse } from 'maxmind';
import { countryCodeSchema } from '@repo/messaging';

const privateAddresses = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['192.88.99.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) privateAddresses.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) privateAddresses.addSubnet(address, prefix, 'ipv6');

export function normalizeIp(ip: string): string {
  ip = ip.toLowerCase();
  return ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
}
export function isPublicIp(value: string): boolean {
  const ip = normalizeIp(value); const version = isIP(ip);
  if (version === 4) return !privateAddresses.check(ip, 'ipv4');
  return version === 6 && /^[23]/i.test(ip) && !privateAddresses.check(ip, 'ipv6');
}

type Reader = { get(ip: string): CountryResponse | null };
export function createGeoIP(log: { warn(message: string): void; info(message: string): void }, load: (path: string) => Promise<Reader> = path => open<CountryResponse>(path, { watchForUpdates: false })) {
  let reader: Reader | undefined;
  let initialization: Promise<void> | undefined;
  return {
    initialize(path: string): Promise<void> {
      initialization ??= (async () => {
        if (!path) { log.warn('GeoIP unavailable: configure GEOIP_DB_PATH'); return; }
        try { reader = await load(path); log.info('GeoIP database initialized'); }
        catch { log.warn('GeoIP database unavailable; country will be Unknown'); }
      })();
      return initialization;
    },
    getCountry(ip?: string): string {
      if (!ip || !isPublicIp(ip) || !reader) return 'Unknown';
      try {
        const country = countryCodeSchema.safeParse(reader.get(normalizeIp(ip))?.country?.iso_code);
        return country.success ? country.data : 'Unknown';
      } catch { return 'Unknown'; }
    },
  };
}
