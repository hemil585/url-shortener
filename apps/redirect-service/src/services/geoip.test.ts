import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CountryResponse } from 'maxmind';
import { describe, expect, it, vi } from 'vitest';
import { createGeoIP } from './geoip.js';

function setup() {
  const get = vi.fn((ip: string) => ({ country: { iso_code: ip.includes(':') ? 'JP' : 'IN' } }) as CountryResponse);
  const load = vi.fn(async () => ({ get }));const log = { warn: vi.fn(), info: vi.fn() };
  return { get, load, log, geoip: createGeoIP(log, load) };
}
describe('local country lookup', () => {
  it('opens once and looks up public IPv4/IPv6 without repeated file reads', async () => {
    const { geoip, load, get } = setup();await Promise.all([geoip.initialize('local.mmdb'), geoip.initialize('local.mmdb')]);
    expect(load).toHaveBeenCalledTimes(1);expect(geoip.getCountry('8.8.8.8')).toBe('IN');expect(geoip.getCountry('2606:4700:4700::1111')).toBe('JP');expect(geoip.getCountry('::ffff:8.8.8.8')).toBe('IN');expect(get).toHaveBeenCalledTimes(3);
  });
  it('never geolocates private, reserved, invalid or missing addresses', async () => {
    const { geoip, get } = setup();await geoip.initialize('local.mmdb');
    for (const ip of [undefined, '', 'not-ip', '127.0.0.1', '192.168.1.10', '10.2.3.4', '172.20.0.5', '100.64.0.1', '169.254.1.1', '192.0.2.1', '224.0.0.1', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '2001:db8::1']) expect(geoip.getCountry(ip)).toBe('Unknown');
    expect(get).not.toHaveBeenCalled();
  });
  it('handles missing matches, invalid countries and lookup failures without leaking IPs', async () => {
    const { geoip, get, log } = setup();await geoip.initialize('local.mmdb');
    get.mockReturnValueOnce(null as unknown as CountryResponse);expect(geoip.getCountry('8.8.8.8')).toBe('Unknown');
    get.mockReturnValueOnce({ country: { iso_code: 'ZZ' } } as CountryResponse);expect(geoip.getCountry('8.8.8.8')).toBe('Unknown');
    get.mockImplementationOnce(() => { throw new Error('8.8.8.8'); });expect(geoip.getCountry('8.8.8.8')).toBe('Unknown');expect(JSON.stringify(log.warn.mock.calls)).not.toContain('8.8.8.8');
  });
  it('fails open for missing and corrupt MMDB files with sanitized one-time initialization warnings', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'geoip-check-'));
    try {
      await writeFile(join(directory, 'corrupt.mmdb'), 'invalid');
      for (const path of ['', join(directory, 'missing.mmdb'), join(directory, 'corrupt.mmdb')]) {
        const log = { warn: vi.fn(), info: vi.fn() };const geoip = createGeoIP(log);
        await geoip.initialize(path);await geoip.initialize(path);expect(geoip.getCountry('8.8.8.8')).toBe('Unknown');expect(log.warn).toHaveBeenCalledTimes(1);expect(JSON.stringify(log.warn.mock.calls)).not.toContain(directory);
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
