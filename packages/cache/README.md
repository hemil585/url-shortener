# @repo/cache

Optional Redis connection management and URL cache helpers. MongoDB remains authoritative. This package contains no Mongoose queries and opens no sockets during import.

`redis` is the per-process singleton returned by `Redis.getInstance()`. Call `initialize(validatedServiceConfig, logger)`, then `connect()`, and `disconnect()` during shutdown. Configuration is supplied by the consuming service; this library never reads `.env`. Redirect Service uses it; Code Generation and Analytics do not depend on Redis in this phase.

The official `redis@6.3.1` client uses one managed connection, `disableOfflineQueue: true`, a 128-command queue limit, native queued-command timeout/abort, and a caller deadline covering written-command replies too. Defaults: connect 1000 ms, command 200 ms. Native reconnection allows five retries, backoff capped at 2000 ms plus up to 99 ms jitter. Startup returns after the configured deadline while native reconnection may continue. After retries are exhausted, Redis remains unavailable until an explicit lifecycle restart; commands do not create clients or start reconnect loops. Redis errors/reconnects are handled and logged without raw errors, credentials, keys or payloads. Outage warnings are emitted on state changes and command warnings at most once per 30 seconds.

`connect()` shares simultaneous attempts. `disconnect()` closes healthy clients, destroys reconnecting clients, and force-destroys a drain exceeding the command timeout. The error listener stays attached to handle late events. Commands on unavailable/closing clients return misses or complete without writing. A caller deadline cannot undo a command already sent; the native command queue is bounded, and late completions/rejections remain handled. Delayed SET commands use `PXAT` to avoid extending expiration.

Exports:

- `getCachedUrl(code)`: validated active/unexpired mapping or null. Bad JSON, unexpected fields, unsupported destinations and oversized payloads are misses.
- `setCachedUrl(code, mapping, ttlSeconds)`: best-effort write of only `longUrl`, ISO `expiresAt` (or null), and `isActive`, under `url:<case-sensitive-code>`.
- `invalidateUrl(code)`: best-effort, idempotent `DEL` of exactly that key.
- `createUrlCache(store)`: the same helpers with an explicit store for isolated tests.
- `cacheTtl(mapping, defaultSeconds)`: floor of the smaller default TTL and remaining lifetime; zero for inactive, expired or subsecond lifetimes.

Keys accept six-character generated codes or the existing 4–32 character alias grammar. Expiration is checked on reads and writes. No negative cache or client-side L1 cache is implemented. Disabled/expired mappings are not cached as valid. Cache misses do not log at info level.

Invalidation is eventual consistency. A concurrent MongoDB read can refill a key after DEL, and failed invalidation leaves old data until TTL/eviction. A cache delete alone does not guarantee immediate security-sensitive revocation. Future updates/deactivation/deletion must call the helper and define stronger consistency if required. Current URL creation does not warm the cache or depend on Redis.

Local testing, with Redis installed:

```sh
redis-server --bind 127.0.0.1 --port 6379 --maxmemory 128mb --maxmemory-policy allkeys-lfu --save "" --appendonly no
```

LFU and maxmemory are Redis server settings. Applications never run CONFIG SET and need no administrative permissions. Configure managed providers through their supported controls. For redirect lookup settings and consistency limits, see the root README. Unit tests use controlled clients/stores and never flush a real database.
