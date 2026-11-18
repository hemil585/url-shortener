import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGatewayTrust } from './proxies.js';

afterEach(() => { vi.useRealTimers(); });
describe('gateway peer trust', () => {
  it('trusts only resolved immediate peers and refreshes addresses outside requests', async () => {
    vi.useFakeTimers();const resolve = vi.fn().mockResolvedValueOnce([{ address: '172.20.0.2' }]).mockResolvedValue([{ address: '172.20.0.9' }]);
    const trust = createGatewayTrust('gateway', { warn: vi.fn() }, resolve);
    try {
      await trust.start();expect(trust.isTrusted('::ffff:172.20.0.2', 0)).toBe(true);expect(trust.isTrusted('172.20.0.2', 1)).toBe(false);expect(trust.isTrusted('172.20.0.5', 0)).toBe(false);
      for (let i = 0; i < 1000; i++) trust.isTrusted('172.20.0.2', 0);
      expect(resolve).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30000);expect(trust.isTrusted('172.20.0.2', 0)).toBe(false);expect(trust.isTrusted('172.20.0.9', 0)).toBe(true);
    } finally { await trust.close(); }
    expect(vi.getTimerCount()).toBe(0);expect(trust.isTrusted('172.20.0.9', 0)).toBe(false);
  });
  it('fails closed on lookup failure and recovers without a restart', async () => {
    vi.useFakeTimers();const resolve = vi.fn().mockRejectedValueOnce(new Error('private DNS failure')).mockResolvedValueOnce([{ address: '172.20.0.2' }]).mockRejectedValue(new Error('offline'));
    const log = { warn: vi.fn() };const trust = createGatewayTrust('gateway', log, resolve);
    try {
      await trust.start();expect(trust.isTrusted('172.20.0.2', 0)).toBe(false);expect(log.warn).toHaveBeenCalledExactlyOnceWith('Trusted gateway resolution failed; forwarded visitor IPs will be ignored');
      await vi.advanceTimersByTimeAsync(30000);expect(trust.isTrusted('172.20.0.2', 0)).toBe(true);
      await vi.advanceTimersByTimeAsync(30000);expect(trust.isTrusted('172.20.0.2', 0)).toBe(false);
    } finally { await trust.close(); }
  });
  it('makes no lookup without a host and never installs late results after shutdown', async () => {
    const resolve = vi.fn(async () => [{ address: '127.0.0.1' }]);
    const direct = createGatewayTrust('', { warn: vi.fn() }, resolve);await direct.start();expect(resolve).not.toHaveBeenCalled();await direct.close();
    let release!: (value: { address: string }[]) => void;
    const trust = createGatewayTrust('gateway', { warn: vi.fn() }, () => new Promise(done => { release = done; }));
    const start = trust.start();const close = trust.close();release([{ address: '127.0.0.1' }]);await Promise.all([start, close]);expect(trust.isTrusted('127.0.0.1', 0)).toBe(false);
  });
});
