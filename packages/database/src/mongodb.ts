import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { validateEnvironment } from '@repo/config/env';
import { mongoDBEnvSchema } from '@repo/config/mongodb';
import type { MongoDBConfig } from '@repo/config/mongodb';

interface Logger {
  info(message: string): void;
  warn(message: string): void;
}

export class MongoDB {
  private static readonly instance = new MongoDB();
  private config: MongoDBConfig | undefined;
  private connection: Connection | undefined;
  private pending: Promise<Connection> | undefined;
  private closing: Promise<void> | undefined;
  private opened = false;
  private cleanupFailed = false;
  private log: Logger | undefined;
  private removeListeners: (() => void) | undefined;

  private constructor() {}

  static getInstance(): MongoDB {
    return MongoDB.instance;
  }

  initialize(config: MongoDBConfig, log?: Logger): void {
    const parsed = validateEnvironment(mongoDBEnvSchema, config);
    if (this.closing) throw new Error('MongoDB is shutting down');
    if (this.config && JSON.stringify(this.config) !== JSON.stringify(parsed)) {
      throw new Error('MongoDB is already initialized with different settings');
    }
    this.config = parsed;
    if (log) this.log = log;
  }

  connect(): Promise<Connection> {
    if (this.closing) return Promise.reject(new Error('MongoDB is shutting down'));
    if (this.cleanupFailed) return Promise.reject(new Error('MongoDB cleanup must complete before reconnecting'));
    if (!this.config) return Promise.reject(new Error('MongoDB must be initialized before connecting'));
    if (this.pending) return this.pending;
    if (this.opened) {
      // After a successful connection, the driver owns reconnection and its existing pool.
      return this.isConnected() ? Promise.resolve(this.getConnection()) :
        Promise.reject(new Error('MongoDB is temporarily disconnected'));
    }

    const config = this.config;
    const connection = mongoose.createConnection();
    this.connection = connection;
    const disconnected = () => {
      if (this.opened && !this.closing) this.log?.warn('MongoDB disconnected');
    };
    const reconnected = () => { this.log?.info('MongoDB reconnected'); };
    const connectionError = () => {
      // Initial failures are reported through connect(); never log driver errors or URIs.
      if (this.opened && !this.closing) this.log?.warn('MongoDB connection error');
    };
    connection.on('disconnected', disconnected);
    connection.on('reconnected', reconnected);
    connection.on('error', connectionError);
    this.removeListeners = () => {
      connection.off('disconnected', disconnected);
      connection.off('reconnected', reconnected);
      connection.off('error', connectionError);
    };

    this.pending = Promise.resolve().then(() => connection.openUri(config.MONGODB_URI, {
      dbName: config.MONGODB_DB_NAME,
      maxPoolSize: config.MONGODB_MAX_POOL_SIZE,
      minPoolSize: config.MONGODB_MIN_POOL_SIZE,
      serverSelectionTimeoutMS: config.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
      autoIndex: false,
      autoCreate: false,
      bufferCommands: false,
    })).then(() => {
      this.opened = true;
      this.log?.info('MongoDB initialized');
      return connection;
    }).catch(async () => {
      this.opened = false;
      try {
        await connection.close();
        this.removeListeners?.();
        this.removeListeners = undefined;
        this.connection = undefined;
        this.config = undefined;
      } catch {
        // Retain the lifecycle so an explicit disconnect can retry cleanup safely.
        this.cleanupFailed = true;
      }
      throw new Error('MongoDB connection failed');
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  getConnection(): Connection {
    if (!this.connection) throw new Error('MongoDB has no managed connection');
    return this.connection;
  }

  getState(): number {
    return this.connection?.readyState ?? 0;
  }

  isConnected(): boolean {
    return this.opened && !this.closing && this.getState() === 1;
  }

  disconnect(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = Promise.resolve().then(async () => {
      // An initial connection attempt must settle before its pool can be closed.
      await this.pending?.catch(() => undefined);
      await this.connection?.close();
      this.removeListeners?.();
      this.removeListeners = undefined;
      this.connection = undefined;
      this.config = undefined;
      this.opened = false;
      this.cleanupFailed = false;
      this.log = undefined;
    }).catch(() => { this.cleanupFailed = true; throw new Error('MongoDB disconnect failed'); })
      .finally(() => { this.closing = undefined; });
    return this.closing;
  }
}

// The module cache and private constructor provide one manager per Node.js process.
// Importing the package does not create a managed connection or open network connections.
export const mongodb = MongoDB.getInstance();
