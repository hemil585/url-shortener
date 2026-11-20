import { createClient } from 'redis';
import type { RedisClientType } from 'redis';
import { z, validateEnvironment } from '@repo/config/env';

export const redisEnvironmentShape = {
  REDIS_URL: z.string().refine(value => {
    if (/\s/u.test(value)) return false;
    try {
      const url = new URL(value);
      return ['redis:', 'rediss:'].includes(url.protocol) && !!url.hostname &&
        !url.search && !url.hash && /^\/(?:\d+)?$/.test(url.pathname || '/');
    } catch { return false; }
  }).default('redis://localhost:6379'),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1).max(60000).default(1000),
  REDIS_COMMAND_TIMEOUT_MS: z.coerce.number().int().min(1).max(60000).default(200),
  URL_CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(2147483647).default(3600),
};

const connectionSchema = z.object({
  REDIS_URL: redisEnvironmentShape.REDIS_URL,
  REDIS_CONNECT_TIMEOUT_MS: redisEnvironmentShape.REDIS_CONNECT_TIMEOUT_MS,
  REDIS_COMMAND_TIMEOUT_MS: redisEnvironmentShape.REDIS_COMMAND_TIMEOUT_MS,
});

export type RedisConfig = z.infer<typeof connectionSchema>;
interface Logger { info(message: string): void; warn(message: string): void }

// A caller deadline also covers replies for commands already written to the socket.
// Native node-redis command timeout/abort only cancel commands not yet written.
async function deadline<T>(operation: Promise<T>, milliseconds: number, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { onTimeout?.(); reject(new Error('Redis operation timed out')); }, milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

export class Redis {
  private static readonly instance = new Redis();
  private config: RedisConfig | undefined;
  private client: RedisClientType | undefined;
  private pending: Promise<void> | undefined;
  private closing: Promise<void> | undefined;
  private log: Logger | undefined;
  private state: 'initial' | 'ready' | 'unavailable' | 'closed' = 'initial';
  private lastCommandWarning = -Infinity;

  private constructor() { }
  static getInstance(): Redis { return Redis.instance; }

  initialize(config: RedisConfig, log?: Logger): void {
    const parsed = validateEnvironment(connectionSchema, config);
    if (this.closing) throw new Error('Redis is shutting down');
    if (this.config && JSON.stringify(this.config) !== JSON.stringify(parsed)) throw new Error('Redis is already initialized with different settings');
    this.config = parsed;
    if (log) this.log = log;
  }

  private unavailable(): void {
    if (this.state !== 'unavailable' && this.state !== 'closed') this.log?.warn('Redis unavailable; using MongoDB fallback');
    if (this.state !== 'closed') this.state = 'unavailable';
  }

  connect(): Promise<void> {
    if (this.closing) return Promise.reject(new Error('Redis is shutting down'));
    if (!this.config) return Promise.reject(new Error('Redis must be initialized before connecting'));
    if (this.pending) return this.pending;
    if (this.client) return this.client.isReady ? Promise.resolve() : Promise.reject(new Error('Redis is unavailable'));
    const config = this.config;
    const client = createClient({
      url: config.REDIS_URL,
      disableOfflineQueue: true,
      commandsQueueMaxLength: 128,
      commandOptions: { timeout: config.REDIS_COMMAND_TIMEOUT_MS },
      socket: {
        connectTimeout: config.REDIS_CONNECT_TIMEOUT_MS,
        // Native reconnection only: five retries, capped backoff and jitter.
        reconnectStrategy: retries => retries >= 5 ? false : Math.min(100 * 2 ** retries, 2000) + Math.floor(Math.random() * 100),
      },
    });
    this.client = client;
    this.state = 'initial';
    client.on('error', () => { this.unavailable(); });
    client.on('reconnecting', () => { this.unavailable(); });
    client.on('ready', () => {
      if (this.state === 'closed') return;
      if (this.state !== 'ready') this.log?.info('Redis ready');
      this.state = 'ready';
      this.lastCommandWarning = -Infinity;
    });
    // Retain the error listener even through destroy so late errors stay handled.
    const connection = client.connect().then(() => { }).catch(() => {
      this.unavailable();
      throw new Error('Redis connection failed');
    });
    this.pending = deadline(connection, config.REDIS_CONNECT_TIMEOUT_MS).catch(() => {
      this.unavailable();
      throw new Error('Redis connection unavailable; using MongoDB fallback');
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  isReady(): boolean { return !this.closing && this.client?.isReady === true; }

  private async command<T>(run: (client: RedisClientType) => Promise<T>): Promise<T | undefined> {
    if (!this.isReady() || !this.client || !this.config) return undefined;
    const controller = new AbortController();
    try {
      const client = this.client.withCommandOptions({ abortSignal: controller.signal, timeout: this.config.REDIS_COMMAND_TIMEOUT_MS });
      return await deadline(Promise.resolve().then(() => run(client)), this.config.REDIS_COMMAND_TIMEOUT_MS, () => { controller.abort(); });
    } catch {
      // Never log raw errors: they may contain URLs, credentials, keys or payloads.
      if (Date.now() - this.lastCommandWarning >= 30000) {
        this.lastCommandWarning = Date.now();
        this.log?.warn('Redis cache operation failed; using MongoDB fallback');
      }
      return undefined;
    }
  }

  async getResult(key: string): Promise<{ ok: boolean; value: string | null }> {
    const value = await this.command(client => client.get(key));
    return { ok: value !== undefined, value: value ?? null };
  }
  async setResult(key: string, value: string, expiresAt: number): Promise<boolean> {
    return await this.command(client => client.set(key, value, { PXAT: expiresAt })) !== undefined;
  }
  async delResult(key: string): Promise<boolean> { return await this.command(client => client.del(key)) !== undefined; }
  async get(key: string): Promise<string | null> { return (await this.getResult(key)).value; }
  async set(key: string, value: string, expiresAt: number): Promise<void> {
    await this.setResult(key, value, expiresAt);
  }
  async del(key: string): Promise<void> { await this.delResult(key); }

  disconnect(): Promise<void> {
    if (this.closing) return this.closing;
    this.state = 'closed';
    this.closing = Promise.resolve().then(async () => {
      const client = this.client;
      if (client) {
        if (client.isReady) {
          try { await deadline(client.close(), this.config?.REDIS_COMMAND_TIMEOUT_MS ?? 200); }
          catch { client.destroy(); }
        } else client.destroy();
      }
      await this.pending?.catch(() => { });
      this.client = undefined;
      this.config = undefined;
      this.log = undefined;
      this.lastCommandWarning = -Infinity;
    }).finally(() => { this.closing = undefined; });
    return this.closing;
  }
}

export const redis = Redis.getInstance();
