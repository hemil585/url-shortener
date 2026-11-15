import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from 'redis';
import { Redis, redis } from './redis.js';

vi.mock('redis', () => ({ createClient: vi.fn() }));
const config = { REDIS_URL: 'redis://localhost:6379', REDIS_CONNECT_TIMEOUT_MS: 1000, REDIS_COMMAND_TIMEOUT_MS: 200 };

function setup() {
  const client = Object.assign(new EventEmitter(), {
    isOpen: false, isReady: false,
    connect: vi.fn(async () => {}), close: vi.fn(async () => {}), destroy: vi.fn(),
    get: vi.fn<(key: string) => Promise<string | null>>(async () => null),
    set: vi.fn(async () => 'OK'), del: vi.fn(async () => 1), withCommandOptions: vi.fn(),
  });
  client.connect.mockImplementation(async () => { client.isOpen = true; client.isReady = true; client.emit('ready'); });
  client.close.mockImplementation(async () => { client.isOpen = false; client.isReady = false; });
  client.destroy.mockImplementation(() => { client.isOpen = false; client.isReady = false; });
  client.withCommandOptions.mockReturnValue(client);
  vi.mocked(createClient).mockReturnValue(client as unknown as ReturnType<typeof createClient>);
  const log = { info: vi.fn(), warn: vi.fn() };
  redis.initialize(config, log);
  return { client, log };
}

afterEach(async () => { await redis.disconnect(); vi.useRealTimers(); vi.resetAllMocks(); });

describe('Redis process lifecycle', () => {
  it('reuses a singleton and shares concurrent connection attempts without connecting on import/init', async () => {
    const { client } = setup();
    expect(Redis.getInstance()).toBe(redis);
    expect(createClient).not.toHaveBeenCalled();
    const first = redis.connect();
    expect(redis.connect()).toBe(first);
    await first;
    await redis.connect();
    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(createClient).toHaveBeenCalledTimes(1);
    await redis.get('url:MyLink');
    await redis.set('url:MyLink', '{}', 12345);
    await redis.del('url:MyLink');
    expect(client.set).toHaveBeenCalledWith('url:MyLink', '{}', { PXAT: 12345 });
    expect(client.get).toHaveBeenCalledWith('url:MyLink');
    expect(client.del).toHaveBeenCalledWith('url:MyLink');
    expect(client.withCommandOptions).toHaveBeenCalledWith({ abortSignal: expect.any(AbortSignal), timeout: 200 });
  });

  it('disables offline queues, caps queue length and bounds the native reconnect strategy', async () => {
    setup();
    await redis.connect();
    const options = vi.mocked(createClient).mock.calls[0]![0]!;
    expect(options).toMatchObject({ disableOfflineQueue: true, commandsQueueMaxLength: 128, commandOptions: { timeout: 200 }, socket: { connectTimeout: 1000 } });
    const strategy = options.socket?.reconnectStrategy;
    if (typeof strategy !== 'function') throw new Error('Expected bounded native reconnect callback');
    expect(strategy(0, new Error('private'))).toBeGreaterThanOrEqual(100);
    expect(strategy(4, new Error('private'))).toBeLessThanOrEqual(2100);
    expect(strategy(5, new Error('private'))).toBe(false);
  });

  it('bounds startup even when connect never settles and allows background native recovery', async () => {
    vi.useFakeTimers();
    const { client } = setup();
    client.connect.mockImplementation(() => { client.isOpen = true; return new Promise(() => {}); });
    const result = redis.connect().catch(error => error as Error);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBeInstanceOf(Error);
    expect(redis.isReady()).toBe(false);
    expect(await redis.get('url:MyLink')).toBeNull();
    expect(client.get).not.toHaveBeenCalled();
    client.isReady = true;
    client.emit('ready');
    expect(redis.isReady()).toBe(true);
    await redis.disconnect();
    expect(client.close).toHaveBeenCalledTimes(1);
  });

  it('handles error/reconnect events without leaking secrets or repeatedly logging outages', async () => {
    const { client, log } = setup();
    await redis.connect();
    client.isReady = false;
    for (let i = 0; i < 20; i++) { client.emit('error', new Error('redis://secret:password@private')); client.emit('reconnecting'); }
    expect(log.warn).toHaveBeenCalledTimes(1);
    client.isReady = true;
    client.emit('ready');
    expect(log.info).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('password');
    client.get.mockRejectedValue(new Error('private URL'));
    await redis.get('url:MyLink');
    await redis.get('url:MyLink');
    expect(log.warn).toHaveBeenCalledTimes(2);
  });

  it('bounds written-command reply waits and handles late rejections', async () => {
    vi.useFakeTimers();
    const { client, log } = setup();
    await redis.connect();
    let reject!: (error: Error) => void;
    client.get.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const response = redis.get('url:MyLink');
    await vi.advanceTimersByTimeAsync(200);
    expect(await response).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(1);
    const options = client.withCommandOptions.mock.calls.at(-1)?.[0] as { abortSignal: AbortSignal };
    expect(options.abortSignal.aborted).toBe(true);
    reject(new Error('late private error'));
    await Promise.resolve();
  });

  it('sanitizes initial failures and refuses conflicting configuration', async () => {
    const { client, log } = setup();
    client.connect.mockRejectedValueOnce(new Error('redis://password@private'));
    await expect(redis.connect()).rejects.toThrow('Redis connection unavailable');
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(() => redis.initialize({ ...config, REDIS_URL: 'redis://other:6379' })).toThrow('different settings');
    expect(await redis.get('url:MyLink')).toBeNull();
  });

  it('shares shutdown, closes healthy clients, and force-destroys a stalled drain', async () => {
    vi.useFakeTimers();
    const { client } = setup();
    await redis.connect();
    client.close.mockImplementation(() => { client.isOpen = false; return new Promise(() => {}); });
    const closing = redis.disconnect();
    expect(redis.disconnect()).toBe(closing);
    expect(redis.isReady()).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await closing;
    expect(client.destroy).toHaveBeenCalledTimes(1);
    await redis.disconnect();
    expect(client.destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys a reconnecting client and handles a late error during shutdown', async () => {
    const { client } = setup();
    await redis.connect();
    client.isReady = false;
    await redis.disconnect();
    expect(client.destroy).toHaveBeenCalledTimes(1);
    expect(() => client.emit('error', new Error('late error'))).not.toThrow();
    await expect(redis.connect()).rejects.toThrow('initialized');
  });
});
