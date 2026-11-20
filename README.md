# URL Shortener

An incremental TypeScript URL shortener project for demonstrating service isolation, distributed ID allocation, caching, asynchronous event processing, and containerized deployment.

The repository implements the backend foundation, Mongoose integration, distributed ID range allocation, secure six-character codes, and URL creation with custom aliases and fixed annual expiration. HTTP redirects with Redis fallback are implemented; Kafka-to-ClickHouse ingestion and enrichment are implemented; analytics query endpoints and exports are implemented; authentication and dashboards remain future phases.

## Stack

Node.js 24 LTS, pnpm 12, Turborepo, strict TypeScript 6, React 19, Vite 8, Tailwind CSS 4, Fastify 5, Mongoose 9, Zod 4, Vitest 5, and ESLint 9. TypeScript 6 is selected because the current TypeScript ESLint tooling does not support TypeScript 7. Exact direct dependencies and the lockfile provide reproducible installs.

## Repository

```text
apps/
  client/                     React homepage with Vite and Tailwind CSS
  redirect-service/           HTTP redirection with Redis cache-aside and health endpoints
  code-generation-service/    URL creation, aliases, expiration and code generation
  analytics-service/          Liveness/readiness and background consumer lifecycle
packages/
  config/                     Shared TypeScript, ESLint, and environment helpers
  types/                      Shared contracts
  utils/                      Base62, health, logging, request ID, and HTTP error utilities
  database/                   Mongoose singleton, URL/Counter models, and indexes
  cache/                      Optional Redis lifecycle and URL cache helpers
  messaging/                  Future Kafka client utilities
  analytics-db/               Managed ClickHouse client and schema initialization
infra/
  nginx/                      kafka/ clickhouse/ monitoring/ scripts/
docs/
  architecture.md
  implementation-plan.md
```

NGINX gateway configuration and a scoped backend Compose deployment are implemented. Kafka and ClickHouse infrastructure are implemented; optional Prometheus/Grafana operational monitoring is implemented. Applications never import code from other applications.

## Prerequisites and installation

Use Node.js 24 LTS (24.21.0 is pinned in `.nvmrc` and `.node-version`) and the pinned pnpm version. With nvm and Corepack available:

```sh
nvm install
nvm use
corepack enable
corepack prepare pnpm@12.18.0 --activate
pnpm install --frozen-lockfile
# If local files are missing, create them from the templates:
cp apps/redirect-service/.env.example apps/redirect-service/.env
cp apps/code-generation-service/.env.example apps/code-generation-service/.env
cp apps/analytics-service/.env.example apps/analytics-service/.env
cp apps/client/.env.example apps/client/.env
cp packages/database/.env.example packages/database/.env
# Fill the required values and set optional values or remove their blank lines.
# Configure the intended MongoDB target in both database-backed apps and packages/database.
pnpm db:init
pnpm dev
```

If Corepack is unavailable, install pnpm 12.18.0 using your preferred pnpm installation method. Redirect and Code Generation Services require an accessible MongoDB deployment (local or Atlas). Analytics uses MongoDB for session ownership; its Kafka/ClickHouse ingestion remains independent of MongoDB authorization availability. Redis is optional for Redirect Service; Kafka is optional for redirects. Analytics ingestion requires Kafka and an initialized ClickHouse table; HTTP liveness remains available when either dependency is down.

## Local applications

| Application             | Default port | Check                          |
| ----------------------- | ------------ | ------------------------------ |
| Client                  | 3000         | `http://localhost:3000`        |
| Redirect Service        | 3001         | `http://localhost:3001/health` |
| Code Generation Service | 3002         | `http://localhost:3002/health` |
| Analytics Service       | 3003         | `http://localhost:3003/health` |

Backend configuration is validated by Zod before startup. Each service owns its schema in `src/config/env.ts`. Supported values are `NODE_ENV` (development/test/production; default development), `HOST` (default 0.0.0.0), `LOG_LEVEL` (fatal/error/warn/info/debug/trace/silent; default info), and `PORT` (integer 1–65535; defaults 3001/3002/3003 respectively). Invalid settings produce field names and validation reasons without printing supplied values.

Environment loading uses file URLs relative to each service module, so it works from the repository root, pnpm workspace commands, and direct compiled execution from another directory. Each service loads only its own `apps/<service>/.env`; existing process environment overrides that file. The root `.env` is not loaded. Files are not required and `process.env` is not mutated. A service's effective port is `PORT`, then its existing service-specific port variable (`REDIRECT_SERVICE_PORT`, `CODE_GENERATION_SERVICE_PORT`, or `ANALYTICS_SERVICE_PORT`), then its default. Analytics also supports `ANALYTICS_API_PORT` after `ANALYTICS_SERVICE_PORT`. Avoid globally setting `PORT` when using `pnpm dev`. Vite loads its standard client-local environment files and exposes variables prefixed with `VITE_` to browser code; change its port with `pnpm --filter @repo/client dev --port 3100`.

MongoDB configuration is required only for Redirect and Code Generation Services. Set `MONGODB_URI` and `MONGODB_DB_NAME` explicitly. Optional settings are `MONGODB_MAX_POOL_SIZE=10`, `MONGODB_MIN_POOL_SIZE=0`, and `MONGODB_SERVER_SELECTION_TIMEOUT_MS=5000`. Pool sizes are integer values with maximum > 0 and 0 ≤ minimum ≤ maximum; the timeout must be a positive integer. Database names use 1–63 letters, digits, underscores, or hyphens. These defaults are intended for low traffic and are not performance guarantees.

`pnpm db:init` loads only `packages/database/.env` plus process overrides and requires an explicit `NODE_ENV`. Use an intentionally configured development/test target; setting `NODE_ENV=production` explicitly permits a production target. The command adds the required indexes and initializes `url-counter` to BSON Long zero with `$setOnInsert`, then closes its connection in `finally`. Re-running it preserves an existing counter. It never seeds URLs, resets counters, or drops collections/indexes. Existing duplicate codes or conflicting indexes cause failure. Services never initialize counters or indexes automatically, so run this command deliberately before generating codes. See [database package](packages/database/README.md) for lifecycle, model, and BigInt details.

Every application and shared package has a local `.env` and a tracked `.env.example` containing keys with empty values. Real `.env` files are ignored by Git. No credentials are provided: fill `MONGODB_URI` in the two database-backed services and `packages/database/.env` before starting them or initializing indexes. Shared libraries receive configuration from their consuming application and do not automatically load their package's file. The database package loads its own file only for `db:init`.

| Location | Variables |
| --- | --- |
| Redirect / Code Generation Services | `NODE_ENV`, `PORT`, `HOST`, `LOG_LEVEL`, `MONGODB_URI`, `MONGODB_DB_NAME`, `MONGODB_MAX_POOL_SIZE`, `MONGODB_MIN_POOL_SIZE`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS` |
| Code Generation Service only | `COUNTER_BLOCK_SIZE`, `COUNTER_PREFETCH_THRESHOLD`, `SHORT_CODE_LENGTH`, `SHORT_CODE_PERMUTATION_KEY`, `SHORT_URL_BASE` |
| Analytics Service | `NODE_ENV`, `PORT`, `HOST`, `LOG_LEVEL` |
| Database package initialization | `NODE_ENV` and the five `MONGODB_*` variables above |
| Client | `PORT`, `HOST`; `VITE_API_BASE_URL` sets the public gateway URL (default `http://localhost:8080`) |
| Redirect Service Redis cache | `REDIS_URL`, `REDIS_CONNECT_TIMEOUT_MS`, `REDIS_COMMAND_TIMEOUT_MS`, `URL_CACHE_TTL_SECONDS` |
| Redirect Kafka publisher | `KAFKA_BROKERS`, `KAFKA_CLIENT_ID`, `KAFKA_BATCH_SIZE`, `KAFKA_FLUSH_INTERVAL_MS`, `KAFKA_MAX_BUFFERED_EVENTS` |
| Analytics Kafka consumer | `KAFKA_BROKERS`, `KAFKA_CLIENT_ID`, `KAFKA_CONSUMER_GROUP` |
| Analytics DB package (future integration) | `CLICKHOUSE_URL`, `CLICKHOUSE_DATABASE`, `CLICKHOUSE_USERNAME`, `CLICKHOUSE_PASSWORD` |
| Config, Types, Utils packages | None; their environment files are empty |

The client dev server and build preview read `PORT` and `HOST` from `apps/client/.env`, with defaults of 3000 and 0.0.0.0. Process settings override file values; explicit Vite CLI flags can override the server settings. Both values are validated, and the config resolves the client directory independently of the shell directory. Backend HTTP and MongoDB variables are already consumed through each service’s validated environment object and the Mongoose connection options.

The client API URL is reserved for future frontend API calls; ClickHouse settings are consumed by Analytics Service. Kafka keys are now consumed by Redirect and Analytics Service. Redirect Service now consumes its Redis settings; shared cache configuration comes from the service, without loading the cache package’s `.env`. Templates intentionally contain no values. After copying a template, fill required keys and either set optional values or remove their blank entries so schema defaults apply. Keep the same intended MongoDB deployment and database name in both services and the database initialization package.

Analytics Service keeps Fastify setup in `app.ts` and process startup/shutdown in `index.ts`. Its `src/routes/`, `src/services/`, and `src/consumers/` modules separate HTTP handlers, service logic, and the background lifecycle. The consumer validates/enriches Kafka batches and persists them in ClickHouse before committing offsets; analytics query endpoints are implemented below. The HTTP server keeps the process alive, replacing the standalone worker’s idle timer.

All three services expose `GET /health` (200, process liveness, service name, and timestamp) and `GET /ready` (200 after required initialization). Redirect and Code Generation Services return 503 for known MongoDB disconnections; a failed initial connection prevents HTTP startup. Readiness becomes false during shutdown; Fastify rejects new requests with 503 where it can still respond. These endpoints do not query external systems; MongoDB readiness reads Mongoose connection state, which is not a guarantee that every operation will succeed. Services drain active requests on SIGINT/SIGTERM with a ten-second deadline, ignore duplicate shutdown signals, and exit unsuccessfully on cleanup failure. Analytics stops its background lifecycle alongside HTTP. Use Ctrl+C to stop development.

Fastify logs use structured JSON in every environment, including development. Records retain timestamps, log levels, service names, request IDs, HTTP methods and paths, response status and timing, and error details. Every handled HTTP response includes `X-Request-ID`; client-provided IDs are ignored. Default request logs omit headers, bodies, query strings, and IP addresses. Unknown routes and HTTP errors use `{ error: { code, message, requestId } }`. Request validation errors return 400; unexpected errors return a sanitized 500 and are logged with request context. MongoDB readiness uses connection state; readiness for other infrastructure and distributed tracing remain deferred.

```sh
pnpm dev                # All four applications; builds shared dependencies first
pnpm build              # Shared packages and independent application builds
pnpm lint
pnpm typecheck
pnpm test               # Vitest: HTTP, MongoDB, allocation, Base62, FF1; no live database

# Work on a single app, including building its dependencies first:
pnpm exec turbo run dev --filter=@repo/redirect-service

# After pnpm build, run one compiled backend or preview the client locally:
pnpm --filter @repo/redirect-service start
pnpm --filter @repo/client start

# Start the other compiled backend applications:
pnpm --filter @repo/code-generation-service start
pnpm --filter @repo/analytics-service start
```

Shared runtime packages export compiled `dist` code. Root development builds dependencies first; after changing shared sources, rebuild the package or restart `pnpm dev`. App source reloads through `tsx watch`; Vite provides React Fast Refresh. Build artifacts are cached by Turborepo. Apps can be built individually with `pnpm exec turbo run build --filter=@repo/redirect-service`, which includes transitive workspace dependencies.

The client builds to `apps/client/dist` for static hosting. `pnpm --filter @repo/client start` previews that build locally on port 3000. Client-visible environment variables use the `VITE_` prefix and must contain public values only.

Formatting is managed through your own VS Code settings; the repository does not prescribe a formatter or run formatting checks.

## Distributed IDs and short codes

Code Generation Service constructs one generator per application/process and exposes the internal `app.generateShortCode(): Promise<string>` function used by URL creation handlers. `services/counter.ts` reserves ranges using the existing connection and Counter model; `services/allocator.ts` owns local allocation; `services/permutation.ts` wraps FF1; `services/code.ts` composes them. A development-only endpoint also supports manual testing. Construction and health checks perform no counter operations; missing counters are reported when allocation is first requested.

To test generation, set `NODE_ENV=development` in `apps/code-generation-service/.env`, configure MongoDB and the permutation key, run `pnpm db:init` against the same database if not already initialized, and start the service with `pnpm exec turbo run dev --filter=@repo/code-generation-service`. Then call:

```sh
curl -X POST http://localhost:3002/test/short-code
# Example response: {"shortCode":"aB123Z"}
```

Each request consumes a real ID and returns a new six-character code. It does not save a URL mapping, so the code cannot redirect yet. The route only accepts POST and is absent (404) when `NODE_ENV` is `production` or `test`. Reservation failures use the existing sanitized HTTP error response; inspect service logs for the cause.

The counter stores the highest reserved ID. A single guarded `findOneAndUpdate` with `$inc`, `returnDocument: 'after'`, `upsert: false`, and majority/journaled write concern reserves each whole block. The filter requires a BSON Long in the valid range and prevents overflow in the same atomic operation. All counter arithmetic is bigint; `useBigInt64` preserves returned BSON Longs even when they fit in Number. Normal ID requests use memory only. No transaction or read-then-write sequence is used.

One in-flight promise serializes refills inside each process. Prefetch starts once per block at the configured remaining fraction; memory holds at most the current block and one pending/confirmed next block. A failed prefetch is logged without failing requests served from the current range; exhaustion triggers a fresh reservation. Shutdown drains HTTP work, closes the allocator and waits for pending reservations, then disconnects MongoDB. Unused and interrupted ranges are abandoned permanently.

MongoDB driver retryable writes may retry the same operation; application-level retries always make a fresh reservation. An unconfirmed response is never reconstructed from a counter read. Gaps are safe. Majority durability assumes a correctly configured replica set with journaling; a standalone development server does not provide replica failover guarantees. Never delete, reset, or restore the counter behind IDs already reserved, including IDs held by running replicas. Missing counters, corrupt values, and insufficient capacity intentionally share one error because distinguishing them would require another read. See [MongoDB retryable writes](https://www.mongodb.com/docs/manual/core/retryable-writes/).

| Setting | Validation / default |
| --- | --- |
| `COUNTER_BLOCK_SIZE` | Integer 1–56,800,235,584; default 10,000 |
| `COUNTER_PREFETCH_THRESHOLD` | Fraction 0–1; default 0.1; zero disables prefetch |
| `SHORT_CODE_LENGTH` | Fixed at 6; other values rejected |
| `SHORT_CODE_PERMUTATION_KEY` | Required 32-byte AES key encoded as exactly 64 hexadecimal characters |

Keep the secret in the service-local `.env` or deployment environment, never in Git or logs. Generate it once using a cryptographically secure random source, then distribute the same key to every replica using this counter and namespace. For example, run `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` locally and store its output securely. Environment validation checks encoding/length, not entropy. `.env.example` intentionally contains names with empty values only. Do not generate a new key at every startup.

`@repo/utils/base62` exports pure bigint encoding/decoding and six-character formatting with the fixed alphabet `0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ`. The numeric domain is 0–56,800,235,583. IDs 1–56,800,235,584 map to that domain by subtracting one, then undergo AES-256 FF1 with radix 62, six digits and an empty tweak before Base62 formatting. FF1 is a keyed bijection, so distinct IDs produce distinct codes under the same configuration. Padding never truncates an out-of-range value. With whole-block reservation, fewer than one block of IDs can remain unreserved at the upper limit; a smaller block size can use that tail. Failed or abandoned reservations also consume capacity.

Code generation uses pinned `@noble/ciphers@2.4.0`: ESM, TypeScript declarations, Node >=20.19 compatibility, no runtime dependencies, and maintained FF1 support. FF1 is specified by [NIST SP 800-38G](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-38G.pdf); this 56.8-billion-element domain also exceeds the million-element minimum in the [2025 revision draft](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-38Gr1.2pd.pdf). The library documents an independent Cure53 audit associated with v1.0.0 and subsequent self-reviews. The [audit report](https://cure53.de/audit-report_noble-crypto-libs.pdf) covers the earlier source, not the exact current version; [later changes](https://github.com/paulmillr/noble-ciphers/blob/main/CHANGELOG.md) include FF1 hardening. JavaScript AES/BigInt do not guarantee constant-time behavior. No custom cipher, truncated hash, or random-code fallback is used.

Six characters provide about 35.7 bits of address space: codes conceal neighboring IDs but are not authentication secrets, and valid links become easier to guess as the namespace fills. Tests include a NIST AES-256 vector, domain boundaries, inverse checks, and distinct outputs across 20,000 inputs; the uniqueness guarantee comes from the permutation, not that finite sample. Database tests exercise installed Mongoose/BSON casting with mocked I/O and simulated atomic reservations; they do not prove live replica failover or majority durability.

Treat the key, alphabet, length, FF1 algorithm and tweak as immutable for this namespace. Changing the key or configuration changes the permutation and can collide with codes generated previously, even if counter IDs never repeat. Do not rotate keys by rolling out a new environment value. A future rotation requires an explicit namespace or collision/migration strategy. Existing links must continue to resolve from their persisted short-code mappings, without decrypting or recomputing them. Key-rotation tooling remains future work.

## URL creation API

`POST /api/v1/urls` on Code Generation Service returns 201 with `id`, `shortCode`, `shortUrl`, `longUrl`, `createdAt`, server-assigned `expiresAt`, and `isCustomAlias`. Configure MongoDB and the permutation key, run `pnpm db:init` against the intended database to create the unique index and initial counter, then start the service. Set `SHORT_URL_BASE` in `apps/code-generation-service/.env` to the public redirect base. It defaults to `http://localhost:3000`, accepts an HTTP(S) URL without credentials/query/fragment, and removes trailing slashes; a path prefix is supported. The tracked template keeps its value blank, so fill it or remove the line to use the default.

```sh
curl -X POST http://localhost:3002/api/v1/urls \
  -H 'Content-Type: application/json' \
  -d '{"longUrl":"https://example.com/products/123"}'

curl -X POST http://localhost:3002/api/v1/urls \
  -H 'Content-Type: application/json' \
  -d '{"longUrl":"https://example.com/products/123","customAlias":"MyProduct"}'
```

`schemas/urls.ts` validates strict bodies: only `longUrl` and optional `customAlias` are accepted; client-supplied `expiresAt` is rejected with 400. Destinations must be absolute HTTP(S) URLs of at most 2048 characters, without embedded credentials, raw whitespace, controls or backslashes. Accepted destination text is preserved, including query encoding and fragments. Destinations are stored without being fetched. No metadata or availability checks run.

Aliases are case-sensitive, 4–32 ASCII letters/digits/hyphens/underscores, with a letter or digit at both ends. The centralized reserved list (`api`, `admin`, `login`, `logout`, `signup`, `register`, `dashboard`, `analytics`, `health`, `ready`, `metrics`, `favicon.ico`) is checked case-insensitively. Aliases bypass the counter entirely and share the unique short-code namespace with generated codes. Existing aliases remain unavailable even if expired or disabled. Future gateway routing must respect this policy.

Every new generated code and custom alias expires one calendar year after its server-side creation time in UTC. February 29 is clamped to February 28 of the following year, preserving the UTC time of day. The service persists both timestamps together and returns expiresAt. Existing records are never rewritten. Redirect Service continues enforcing stored expiration; no TTL deletion index or expiration worker is added.

`services/urls.ts` inserts through the existing Mongoose URL model, setting active/custom flags and allowing Mongoose to supply timestamps and ObjectId. No fake user ID is assigned. The normal creation path performs one insert with no existence lookup. Actual MongoDB duplicate-key errors on the `shortCode` index produce 409 `ALIAS_ALREADY_EXISTS` for aliases; generated-code conflicts are logged and retried with fresh IDs, up to three total attempts. Other duplicate indexes are not treated as alias conflicts. Failed insert IDs are never returned to the allocator. Exhausted collisions and unexpected failures return sanitized 500 responses. Known disconnections or driver network/server-selection failures return 503; ambiguous generator failures remain 500 when availability cannot be established. Clients must not assume a timed-out insert did not commit; this phase does not provide request idempotency.

Errors keep the existing `{ error: { code, message, requestId } }` format and `X-Request-ID`. Invalid bodies return 400 `VALIDATION_ERROR`. Private driver messages are not passed into API responses or URL-creation failure logs. `/health`, `/ready`, the development test endpoint, counter provisioning and graceful shutdown are preserved. The endpoint persists mappings; returned short URLs resolve through Redirect Service.

Tests use Fastify injection, the real allocator/permutation with controlled reservations, mocked model inserts, real Mongoose document/casting tests with collection I/O mocked, and actual driver error types for classification. They include 1,000 concurrent URL creations without a live database. Live persistence and server-enforced uniqueness require a separately configured test database.

## HTTP redirection

`GET /:code` on Redirect Service (default port 3001) resolves both six-character generated codes and 4–32 character custom aliases, preserving case. `schemas/redirect.ts` reuses the existing namespace grammar; `routes/redirect.ts` handles HTTP responses through the existing resolver. `/health` and `/ready` remain static endpoints.

```sh
curl -i http://localhost:3001/MyLink
# Active stored mapping: 302 Found, Location: <stored destination>, empty body
```

Create the mapping first with `POST http://localhost:3002/api/v1/urls`. The development `/test/short-code` endpoint generates codes without storing mappings, so those codes alone return 404. Redirect Service never contacts Code Generation Service to resolve a code.

The handler returns an empty 302 with `Location` and `Cache-Control: no-store` for valid active mappings. It validates the destination and rechecks expiration immediately before responding; it never decodes Base62 or decrypts codes. International destinations are converted to ASCII URI form for the header without double-encoding existing percent escapes. No destination is fetched. Invalid/corrupted stored mappings fail safely with sanitized 500 errors and no Location header.

Missing mappings return 404 `NOT_FOUND`; expired (including expiration exactly at server time) or disabled mappings return 410 `GONE`. Matching invalid code parameters return 400 `VALIDATION_ERROR`. Unmatched paths retain 404. Errors keep `{ error: { code, message, requestId } }` and `X-Request-ID`; 404/410 responses also use no-store. Known MongoDB disconnection or driver availability errors on cache misses return 503 `SERVICE_UNAVAILABLE`, while unexpected errors return 500. A valid cache hit can still redirect during a temporary MongoDB outage, although `/ready` continues reporting the required MongoDB state.

Best-effort invalidation and TTL provide eventual consistency, so an older active cache entry may remain usable until invalidated or expired. Immediate revocation across concurrent requests is not guaranteed. Expired/disabled documents are retained and codes are never reused. ClickHouse ingestion is implemented; analytics query endpoints are implemented below.

## Redis URL cache

Redirect Service now exposes internal `app.getUrlByCode(shortCode): Promise<UrlMapping | null>`. The HTTP `GET /:code` route uses this resolver. `services/urls.ts` validates the code, tries the cache, falls back to one indexed Mongoose `findOne({ shortCode }).select(...).lean()` query, and schedules best-effort cache population. `packages/cache/src/redis.ts` owns the per-process connection; `packages/cache/src/urls.ts` owns key naming, validation, TTL and invalidation helpers. MongoDB failures propagate; cache failures fall back to MongoDB.

| Redirect Service variable | Default |
| --- | --- |
| `REDIS_URL` | `redis://localhost:6379` (also supports `rediss://`, credentials and numeric database paths) |
| `REDIS_CONNECT_TIMEOUT_MS` | 1000; integer 1–60000 |
| `REDIS_COMMAND_TIMEOUT_MS` | 200; integer 1–60000 |
| `URL_CACHE_TTL_SECONDS` | 3600; positive integer up to 2147483647 |

Set these in `apps/redirect-service/.env`; process environment overrides the file. The `.env.example` contains variable names with blank values; fill values or remove blank lines to use defaults. The cache package's file documents the same names but is never loaded automatically. No Redis variables are required by Analytics or Code Generation Service. Negative caching is not implemented, so there is no negative TTL setting.

Redis is optional at startup and for readiness. Startup waits for MongoDB, then attempts Redis within its configured connection deadline. Official `redis@6.3.1` owns reconnection with five bounded retries and backoff capped at 2000 ms plus jitter. Once retries are exhausted, the cache stays offline until an explicit service/lifecycle restart. Health checks never query Redis, and Redis-only failures never produce readiness 503. Shutdown drains HTTP, closes Redis with a bounded drain/forced destroy, and closes MongoDB even if cache cleanup fails.

Commands disable offline queuing and cap the native queue at 128. Native command timeout/abort only cancels unsent commands, so an additional caller deadline bounds response waits too. Already-written operations may finish later; the queue cap limits retained work and late rejections are handled. Operation warnings are rate-limited and exclude raw driver errors/Redis URLs. See [node-redis command options](https://github.com/redis/node-redis/blob/master/docs/command-options.md) and [client configuration](https://github.com/redis/node-redis/blob/master/docs/client-configuration.md).

Cache entries use `url:<shortCode>` and JSON containing only `longUrl`, `expiresAt` (ISO string or null), and `isActive`. Code case is preserved. Bad JSON, unexpected shapes, unsupported destination URLs, and oversized values are misses. Expired or disabled cached entries also fall back to MongoDB. An unknown MongoDB record returns null; an expired or disabled record returns its state without being cached, so the redirect handler distinguishes it from a nonexistent record.

TTL is `min(default TTL, floor(remaining lifetime in seconds))`. Expired, disabled, or less-than-one-second mappings are not populated. Redis SET uses absolute millisecond expiration (`PXAT`) so a delayed command cannot extend the URL lifetime. Cache expiration is independent of the stored URL's expiration, which is checked again by the redirect handler at response time. Service/Redis clocks should be synchronized. No MongoDB TTL index or deletion is added.

Concurrent lookups for the same code share one in-flight promise in each process. Promises are removed on success or rejection. The coalescing map is limited to 1024 active keys; additional keys bypass coalescing. Completed mappings are not retained in process memory. This reduces stampedes within one replica, without coordinating replicas or introducing distributed locks.

`invalidateUrl(shortCode)` issues idempotent DEL for exactly the corresponding key; no broad flush or key scanning is used. Future URL changes must invalidate their entries. Best-effort invalidation and bounded TTL provide eventual consistency: a concurrent read can repopulate stale data after deletion, so DEL alone does not guarantee immediate revocation. Creation remains MongoDB-only; cache warming is intentionally omitted.

For Redis running directly on your host with LFU:

```sh
redis-server --bind 127.0.0.1 --port 6379 --maxmemory 128mb --maxmemory-policy allkeys-lfu --save "" --appendonly no
```

`allkeys-lfu` evicts less frequently used keys when memory is constrained; TTL still governs each entry's expiry. These are [Redis server settings](https://redis.io/docs/latest/develop/reference/eviction/), never application CONFIG SET calls. Managed providers may expose different configuration controls. Full Docker deployment remains deferred. Tests mock Redis and MongoDB I/O; they do not require or modify a live Redis database.

## NGINX gateway and container networking

`compose.yaml` runs the three backend apps, a custom gateway image based on `nginx:1.30.6-alpine` with the React frontend bundled in, and private `redis:8.4.8-alpine`. Only gateway port 8080 is published for backend HTTP, bound to loopback by default; Kafka also has a loopback-only host development listener on port 9094. app ports 3001/3002/3003 stay on an unpublished Docker bridge. Outbound access is enabled for Atlas/external Redis. This is not a Docker `internal: true` network, which would block required external connectivity. Kafka now runs privately in KRaft mode with a persistent volume; its host listener binds only to loopback. ClickHouse runs on the private network with a persistent volume. There are no fixed container names, MongoDB or frontend containers. Production serves the React build directly from NGINX. Development keeps Vite on host port 3000 behind the same gateway using compose.dev.yaml.

`infra/Dockerfile` builds a selected app through Turborepo, uses pnpm deploy with production dependencies, and runs compiled output as the Node image's non-root user. Backend package `files: ["dist"]` ensures compiled output survives deployment packaging. `.dockerignore` excludes real environment files, credentials, dependencies and host build artifacts. Runtime configuration is injected from each service's ignored local `.env` through Compose `env_file`. Compose forces production mode, 0.0.0.0 and fixed internal ports, and reads creation's `SHORT_URL_BASE` from its service-local .env (default `http://localhost:3000`). No root `.env` is needed.

Before starting, configure Atlas/the intended MongoDB URI and database in both database-backed service files and `packages/database/.env`, and use the same permutation key for all Code Generation replicas. `localhost` in a container means that container: use a reachable external MongoDB hostname. Compose overrides Redirect Service’s REDIS_URL with `redis://redis:6379`, using Docker service DNS. Host development still uses `redis://localhost:6379` from the service-local environment. Do not expose stateful service ports to solve container connectivity. Run explicit database initialization against the same target before persistence.

```sh
pnpm db:init
docker compose config --quiet
docker compose build
docker compose up -d
docker compose exec gateway nginx -t
curl -i http://localhost:8080/gateway/health
curl -i -X POST http://localhost:8080/api/v1/urls \
  -H 'Content-Type: application/json' \
  -d '{"longUrl":"https://example.com","customAlias":"MyLink"}'
curl -i http://localhost:8080/MyLink
docker compose logs --tail=50 gateway
docker compose down
```

| Gateway route | Target / behavior |
| --- | --- |
| `/gateway/health` GET/HEAD | NGINX-only liveness; does not indicate backend readiness |
| `/api/v1/urls` and `/api/v1/urls/*` | Code Generation Service, URI/method/query/body preserved; no upstream retries |
| `/api/v1/analytics` and descendants | Session-protected Analytics Service routes and exports |
| Other `/api` paths and reserved system paths | Gateway 404, never interpreted as short codes |
| `/`, `/index.html`, `/assets/*` | Bundled frontend in production; Vite on the host in development |
| Other GET/HEAD paths | Directly to Redirect Service; 302/Location and 410 preserved, missing/invalid short links return 404 |

Direct backend `/health` and `/ready` remain unchanged but are not exposed publicly through NGINX. Use `docker compose exec redirect-service node -e "fetch('http://localhost:3001/ready').then(async r=>console.log(r.status,await r.text()))"` for an internal readiness check. Unsupported methods receive 405 where configured; unknown management routes remain backend 404s.

NGINX round-robin upstreams use shared zones, Docker DNS `127.0.0.11`, `resolve`, and a five-second DNS validity. Open-source dynamic resolution requires NGINX >=1.27.3; the pinned version supports it. No sticky sessions are used. Scale independently with:

```sh
docker compose up -d --scale redirect-service=3 --scale code-generation-service=2
```

New/changed replica addresses are discovered after DNS refresh, not instantly. Passive failure detection uses one failure and a five-second fail timeout; there are no active upstream health probes. Redirect, creation and analytics routes disable retries entirely to avoid duplicate click events or writes. If no usable upstream remains, NGINX returns 502/504; it never reroutes to another application. Connect timeout is 2s; upstream read/send and client body/header timeouts are 10s. Read/send timeouts bound inactivity, not total response duration. Keep-alive is enabled; gateway response caching and proxy Location rewriting are disabled.

Creation POSTs are limited per observed client IP to 2/s with burst 5 (`nodelay`, excess gets 429). Analytics has a separate 20/s, burst 20 limit. Redirects are deliberately unlimited initially for viral-link traffic. Edit the zones/bursts in `infra/nginx/nginx.conf` to tune these development defaults. Limits are shared by workers of one gateway, not globally across independent gateways. No remaining-request counts are fabricated. Body size is limited to 16 KB; oversized creation bodies get 413. NGINX version disclosure is disabled and nosniff is added.

This configuration assumes NGINX is the public HTTP edge. Rate limits use `$remote_addr`; incoming X-Forwarded-For/X-Real-IP/Proto are overwritten, and the standardized Forwarded header is removed. Host and the original request URI are preserved. Do not put an unconfigured proxy/CDN in front and trust its arbitrary forwarded headers: explicitly configure trusted upstream addresses/TLS termination first. Docker Desktop or other NAT layers may collapse client addresses; verify the address observed by this deployment before choosing limits.

Fastify generates canonical backend request IDs and ignores inbound IDs. NGINX logs both IDs for correlation. Redirect Service trusts only the immediate peer addresses resolved from TRUSTED_GATEWAY_HOST, and only one hop; other services retain their existing proxy policy. NGINX overwrites forwarded IP headers at the edge. IPs are used transiently for GeoIP, not as visitor identities, and are omitted from normal structured request/access logs. The narrow gateway trust set refreshes in the background every 30 seconds, never during a redirect. Failed lookups remove stale trust and retry without breaking redirects.

CORS is owned only by NGINX, with explicit development origin `http://localhost:3000`, GET/HEAD/POST/OPTIONS, Content-Type/Authorization request headers, and X-Request-ID exposure. Allowed API preflights get 204; other origins get no allow-origin header. No credentials mode or wildcard origin is enabled. Edit the origin map for a different frontend origin; update the CORS method list when future management endpoints are implemented. CORS is a browser policy, not authentication. Direct local dev commands remain available without gateway CORS.

NGINX dynamic resolution behavior is documented in the [upstream module](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve). The production gateway includes the built frontend. Configure the public domain and TLS as described below before exposing it to the internet.

## Kafka click events

Kafka is optional for redirection. `packages/messaging` exports the Zod/TypeScript version-1 `UrlClickEvent`, KafkaJS client configuration and a bounded batching publisher. Redirect Service creates one publisher in `index.ts`; `services/analytics.ts` captures metadata and submits it synchronously to the memory queue after URL state/destination validation. The HTTP route never awaits Kafka. Analytics Service runs the existing `consumers/click-events.ts` lifecycle alongside Fastify; it never becomes a redirect dependency.

Events contain a server-generated UUID `eventId`, case-sensitive `shortCode`, millisecond UTC `timestamp`, and `source`. `?src=qr` means QR-attributed, otherwise source is link (including invalid or repeated source values). This is client-controlled attribution, not proof of a physical QR scan. Tracking query parameters never modify the stored destination or its query string. Events describe GET redirect responses being generated, not destination page loads; HEAD and failed/expired/disabled requests produce no clicks.

Referrer metadata is reduced to an HTTP(S) origin, at most 256 characters, with credentials, paths, query strings and fragments excluded. Inputs over 2048 characters are omitted. No raw IP, authorization, cookies, destination URL, MongoDB record or client-provided event ID is published. Only validated derived country metadata is published. User-Agent is captured as bounded ASCII (first 256 characters) for asynchronous classification; raw User-Agent remains in Kafka only under its existing retention policy and is not stored in ClickHouse. Redirects now populate nullable HMAC visitor IDs when explicitly enabled and derive country through local in-memory GeoLite2 lookup. No fingerprints, network GeoIP requests or browser parsing run on redirects.

| Variable | Default / use |
| --- | --- |
| `KAFKA_BROKERS` | Comma-separated host:port list; host default `localhost:9094`, Compose overrides `kafka:9092` |
| `KAFKA_CLIENT_ID` | Application identity; Compose uses redirect-service / analytics-service |
| `KAFKA_BATCH_SIZE` | Redirect only; 100 (1–1000) |
| `KAFKA_FLUSH_INTERVAL_MS` | Redirect only; 250 (10–60000) |
| `KAFKA_MAX_BUFFERED_EVENTS` | Redirect only; 5000 (1–100000), including in-flight batch |
| `KAFKA_CONSUMER_GROUP` | Analytics only; url-clicks-validation |

Values come from each consuming service's `.env`, with process overrides; examples contain names and blank values only. The messaging package's `.env` is not loaded automatically. Code Generation Service requires no Kafka settings. This local integration uses plaintext listeners without credentials; authenticated/encrypted cluster configuration must be added before connecting to infrastructure that requires it. Broker validation currently supports DNS/IPv4 hostnames and ports, not IPv6 literals.

The publisher has one in-flight connect/send operation, at most one batch, and a bounded memory queue. Enqueue is not delivery acknowledgment. Full queues drop newest events; invalid events are also dropped. Flush/connect failures increment metrics; failed/ambiguous sent batches are dropped rather than requeued at application level. KafkaJS has two bounded retries, 500ms connection timeout and 1000ms request/send timeouts. Remaining queued events may be sent after recovery; the interval retries connection through the same managed producer. Each batch uses `acks=-1`; event UUIDs are Kafka message keys with the default KafkaJS partitioner, distributing one viral link's clicks across partitions instead of ordering them by short code. Enqueued/acknowledged/dropped/failure/depth metrics stay internal; drop warnings are aggregated at most once per 30 seconds. Shutdown stops enqueues, attempts a three-second drain, then bounds disconnect to one second and abandons remaining memory events. Crash losses and duplicate events after ambiguous retries are possible; exactly-once delivery is not claimed. Future ingestion should deduplicate by stable eventId.

The Analytics consumer now persists enriched batches in ClickHouse before explicit offset commits. See ClickHouse ingestion below for batching, poison-message discard, replay/deduplication and ingestion readiness behavior.

```sh
docker compose up -d kafka redis
# Explicit and repeatable; preserves existing topics/events:
docker compose run --rm kafka-init
docker compose up -d --build
docker compose exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:9092 --describe --topic url.clicks
docker compose logs --tail=50 analytics-service
```

`infra/kafka/init-topics.sh` creates `url.clicks` only if absent: six partitions, replication one, retention seven days. Auto topic creation is disabled. The init service is in the tools profile and does not run automatically at every app startup; rerunning initialization never deletes records or changes existing topic configuration. Use explicit Kafka administration for future retention/partition changes. Kafka data is stored in the `kafka-data` volume; do not use `docker compose down -v` when preserving events. Single-broker `acks=all` has no replica redundancy. Production needs a deliberately configured replicated cluster, listener security, retention/capacity policies and independent failure testing.

KafkaJS 2.2.4 can emit Node 24 `TimeoutNegativeWarning` during request-queue scheduling (an upstream timer computes an already-elapsed delay). This was observed during live verification; message delivery, consumer processing, broker-outage redirects and restart recovery all passed. Warnings are not globally suppressed and KafkaJS internals are not patched.

## ClickHouse ingestion

Analytics Service now persists enriched `url.clicks` batches using official `@clickhouse/client`. It also exposes the analytics API and exports described below; the dashboard remains deferred. Redirect and Code Generation Services do not depend on ClickHouse. The existing Kafka event contract and redirect publisher are unchanged.

`packages/analytics-db/src/clickhouse.ts` owns one explicitly initialized HTTP client per process, with pooled connections and request timeouts. `services/ingestion.ts` processes bounded Kafka chunks (default 500) without a second event queue. It validates and enriches valid records, waits for synchronous JSONEachRow insertion, rechecks ownership and commits the next Kafka offset explicitly. Automatic batch resolution and auto-commit are disabled. Heartbeats continue during writes/backoff; partition concurrency is one. Stale/stopped/aborted batches do not commit, and commit failures leave records replayable. A crash after database acknowledgment but before offset commit can insert duplicates on replay.

Temporary writes retry with exponential backoff from 500ms to 5s, continuing only while the batch is owned and the consumer is running. No later chunk advances past a failed earlier write. Errors set readiness false and produce rate-limited warnings; recovery restores it. Kafka initial startup first verifies the table and retries unavailable dependencies after five seconds. `/health` remains independent of ingestion availability; `/ready` now reflects consumer/ingestion state. Shutdown stops the consumer, allows a bounded batch drain, aborts unfinished work, disconnects Kafka, closes ClickHouse, then closes HTTP. An interrupted write may have persisted and will be safely replayed.

Poison policy: deterministic invalid JSON/schema/version/metadata and oversized/null records are **explicitly discarded**, counted in invalid/discarded metrics, and warned with partition/offset metadata only. Their offsets advance only after valid records in the same chunk persist. No raw payload or IP is logged. There is no DLQ in this phase; discarded invalid data cannot be recovered through this consumer group after commit. Consumed/valid/invalid/discarded/write-failure/batch counts and last successful ingestion time are summarized every 30 seconds. Counts describe processing attempts and may include replays; durable analytics must use deduplicated stored events.

`infra/clickhouse/init.sql` creates `url_clicks` with eventId, shortCode, UTC DateTime64(3) timestamp/ingestedAt, nullable visitorId, country/referrer/device/browser/os/source and eventVersion. The ReplacingMergeTree partitions monthly and sorts by shortCode/time/eventId for future filtering. There is no automatic data deletion TTL. Background merges may collapse identical sorting keys eventually; neither ordinary reads nor inserts enforce eventId uniqueness. Future analytics must deduplicate **by eventId before filtering/counting**, for example:

```sql
WITH deduplicated AS (
  SELECT eventId,
    argMax(tuple(shortCode, timestamp, visitorId, country, referrer, device, browser, os, source), ingestedAt) AS row
  FROM url_clicks GROUP BY eventId
)
SELECT count() AS clicks,
  uniqExactIf(row.3, isNotNull(row.3)) AS identified_visitors,
  countIf(row.9 = 'qr') AS qr_opens,
  max(row.2) AS last_click
FROM deduplicated WHERE row.1 = {code:String}
```

Apply future time filters to `row.2`. Missing visitor IDs are excluded, not counted as unique people; QR opens are a subset of total clicks. Global query-time deduplication is deliberately more expensive but correct for the low-traffic project. `FINAL` handles identical sort keys only and cannot generally deduplicate conflicting eventIds across partitions. Aggregates/materialized views must not count raw replayed rows.

`services/enrichment.ts` classifies supplied User-Agent with maintained `ua-parser-js@2.0.10` (AGPL-3.0-or-later; review its license for your distribution). Only normalized browser/OS/device categories are stored, never full UA strings. Referrers are reduced to hostnames with leading www removed; missing values become `Direct / Unknown`. The redirect publisher captures User-Agent; missing, malformed, truncated/unrecognized clients can still produce Unknown classifications. Historical rows created before capture was enabled cannot be reconstructed. Source, nullable HMAC visitorId and validated country are preserved; historical metadata is never reconstructed.

Country is determined in Redirect Service before publishing, without sending raw IPs to Kafka. Analytics Service preserves the validated code or Unknown while continuing User-Agent/referrer enrichment. It does not read the MMDB. Historical Unknown values remain unchanged. See the visitor/GeoIP setup below.

| Analytics Service / analytics-db variable | Default |
| --- | --- |
| `CLICKHOUSE_URL` | `http://localhost:8123`; Compose overrides `http://clickhouse:8123` |
| `CLICKHOUSE_DATABASE` | `url_analytics` (safe identifier) |
| `CLICKHOUSE_USERNAME` | `analytics` |
| `CLICKHOUSE_PASSWORD` | Empty for explicitly unsecured local servers; generated local files use a random secret |
| `CLICKHOUSE_REQUEST_TIMEOUT_MS` | 5000 (100–60000) |
| `CLICKHOUSE_BATCH_SIZE` | Analytics only, 500 (1–1000) |
| `GEOIP_DB_PATH` | Redirect Service only; local licensed Country MMDB path, mounted by Compose |

Each process reads its own `.env` or process overrides; examples remain names with empty values. Container bootstrap reads the Analytics Service file and maps its username/database to the official image variables; use the same password in `packages/analytics-db/.env` for host initialization. Secrets never enter images or source control. Existing ClickHouse credentials/data are not reset by schema initialization.

```sh
docker compose up -d clickhouse kafka redis
docker compose build analytics-service analytics-db-init
docker compose run --rm analytics-db-init
docker compose up -d analytics-service
# Host development, optional loopback-only ClickHouse listener:
docker compose -f compose.yaml -f compose.host.yaml up -d clickhouse
pnpm analytics:db:init
```

ClickHouse uses pinned official `clickhouse/clickhouse-server:25.8.33.6`, a persistent volume, private bridge networking, a 1 GB container memory limit and bounded server pools under `infra/clickhouse/config.xml`. Default Compose publishes no ClickHouse ports; the optional host override binds only 127.0.0.1:8123. The initialization command is explicit and idempotent; normal startup never creates, drops, truncates or seeds tables. Do not remove the named volume to resolve startup errors or rotate credentials implicitly. Official client insert behavior is documented [here](https://clickhouse.com/docs/integrations/javascript); Kafka batch/commit ownership behavior is documented [here](https://kafka.js.org/docs/consuming).

## Planned features and phases

Future phases will add URL management and deactivation, authentication and a dashboard, and CI and operations tooling. Each Code Generation Service instance owns its allocated ID range; the counter is not a separate microservice. Analytics failures must not block redirects.

See [architecture](docs/architecture.md) for decisions and [implementation plan](docs/implementation-plan.md) for phase boundaries. The initial deployment target is one affordable Linux host with separate containers, with only the gateway requiring public backend exposure. No performance or production-readiness claims have been validated in this phase.

Redis container configuration lives in `infra/redis/redis.conf`: `maxmemory 128mb`, `maxmemory-policy allkeys-lfu`, and persistence disabled for this disposable cache. Port 6379 is not published and authentication is disabled only within the private Compose network; do not expose this configuration publicly. The 128 MB setting limits Redis cache memory, not total container RSS. `docker compose up -d redis redirect-service` starts Redis and recreates Redirect Service with its container address; application availability still falls back to MongoDB if Redis fails. Confirm with `docker compose exec redis redis-cli CONFIG GET maxmemory maxmemory-policy` and `docker compose logs --tail=30 redirect-service`. Restart Redirect Service after a prolonged Redis outage if its bounded reconnect attempts have been exhausted.

## Analytics API

The existing Analytics Service serves session-protected endpoints at `/api/v1/analytics/:code/{overview,timeseries,countries,referrers,devices,browsers,operating-systems,sources,export}` through NGINX. Every metrics/export request validates the HTTP-only session cookie and verifies MongoDB URL ownership before querying ClickHouse. Missing/invalid sessions return 401; unowned or unknown codes return 404 without revealing ownership. Owned links with zero clicks return zero/empty data.

All endpoints accept `range=24h|7d|30d|90d|all` (default `30d`). Relative windows use one captured UTC reference instant and `[from,to)` boundaries. All-time applies no date restriction. Top-country/referrer/browser/OS endpoints accept `limit=1..50` (default 10); percentages use all filtered clicks, including omitted categories. Devices always return desktop/mobile/tablet/unknown; sources return link/qr. QR opens are a subset of total clicks. Overview `uniqueVisitors` counts exact distinct non-null supplied identifiers, not people; `unidentifiedClicks` exposes incomplete coverage.

Queries share global eventId deduplication via argMax before code/time filtering, preserving replay correctness across differing sort keys/partitions. ClickHouse performs aggregations; Node fills only empty time buckets. This global scan prioritizes correctness for low traffic and should be profiled before scaling. Relative hourly/daily series include calendar-aligned partial first/last buckets, counting only clicks inside the exact window. Empty all-time series returns no buckets. Long all-time series uses epoch-aligned multi-day buckets and at most 366 buckets.

Exports accept `format=csv|json` (default csv), return logical deduplicated events and omit event/visitor identifiers. CSV quotes fields and neutralizes spreadsheet formulas. `ANALYTICS_EXPORT_MAX_ROWS` defaults to 10000, accepts 1–10000, and is listed without a value in Analytics Service's `.env.example`. Oversized exports return 400 `EXPORT_LIMIT_EXCEEDED` before sending partial data; buffered responses remain bounded. Shared database reads allow one simultaneous API query per process, leaving a pooled connection available for ingestion, and enforce five-second execution, one thread, 128 MiB and 10001 result-row limits. Saturation, dependency errors and malformed/unsafe numeric results return sanitized 503 errors with the existing request ID. Counts above JavaScript's safe integer range fail explicitly rather than lose precision. No read cache is introduced. Responses use no-store and export download headers.

For example: `curl 'http://localhost:8080/api/v1/analytics/Ab123Z/overview?range=7d'` or `curl -OJ 'http://localhost:8080/api/v1/analytics/Ab123Z/export?range=30d&format=csv'`. Existing Kafka ingestion, liveness/readiness and graceful shutdown continue in the same process. Country and UA/visitor coverage retain the limitations described above. NGINX routing and rate limits are unchanged.

## Client dashboard

`apps/client` uses React/Vite/Tailwind. The supported development entry point is now http://localhost:8080; Vite still runs on port 3000 for HMR. APIs use relative /api URLs in both environments. VITE_API_BASE_URL is only the gateway target used by the optional direct-Vite proxy, not the public short-link domain. No secrets belong in Vite variables.

The Shortlist dashboard creates URLs with optional aliases and server-assigned annual expiration, shows created links, copies/opens URLs, generates QR codes with `src=qr`, downloads QR SVGs, and opens an analytics drawer. The drawer reads overview, UTC time series, country/referrer/device/source/browser/OS breakdowns and CSV/JSON exports from the existing API. Requests are sequential to respect query capacity; range changes cancel obsolete requests. Loading, zero-click, error and retry states are explicit. Analytics and exports require the owning session; known visitor identifiers still do not imply exact people counts.

Link history is fetched from GET /api/v1/urls using the active anonymous session, with cursor pagination and a Load more action. localStorage is no longer read or written as an ownership source. Only the obsolete shortlist.links.v1 key is removed on startup; old links are not adopted into a new session. Legacy unowned URL records remain publicly redirectable but have no anonymous management owner. Losing or ending a session loses access to its history; no recovery/account system or URL-deletion endpoint is introduced. Active URLs still show no validity countdown. Copy/share/open, frontend QR generation and analytics charts are preserved.

Custom alias availability: `GET /api/v1/urls/alias-availability?alias=MyAlias` returns `{alias,available:true}` or `{alias,available:false,reason:"ALREADY_EXISTS"}`. It shares creation's strict alias/reserved-name validation (invalid input: 400), preserves case, and reads only MongoDB's unique-indexed shortCode using an existence query with a two-second database limit. Expired and disabled records continue reserving their aliases. Responses use no-store and expose no destinations, owners or IDs. NGINX applies a dedicated five-requests/second per-client-IP limit with burst five; backend ports remain private and existing creation/analytics rate limits are unchanged. Reload the gateway and restart/rebuild Code Generation Service to activate the endpoint in an already-running deployment.

The client debounces valid nonempty aliases for 450 ms, cancels previous checks, ignores late responses and shows compact checking/available/taken/unavailable feedback below the field. Known-taken aliases disable creation until edited. Network/check failures do not prevent submission. Checks never reserve names: creation still validates aliases and the existing MongoDB unique index resolves races, returning 409 with inline alias feedback. Generated codes bypass availability checks, and the fixed calendar-year expiration policy is unchanged.

Public short URLs are returned by Code Generation Service using SHORT_URL_BASE; the frontend preserves that configured URL instead of replacing its origin. Set SHORT_URL_BASE independently from VITE_API_BASE_URL. Production serves the frontend and short links on the same public domain.

Vite's short-links.ts remains only for optional direct access on port 3000 and development 404 rendering. Requests entering NGINX for short links bypass Vite entirely. Production contains no Vite/Node.js frontend server. The only current frontend route is /; future React routes must be explicitly reserved and routed before adding them, to avoid stealing existing aliases. There is no blanket SPA fallback. /assets/ is a static namespace; the valid alias /assets itself still resolves through Redirect Service. /404 redirects home. HTML missing/invalid short links render the existing React not-found view with HTTP 404; JSON clients receive an error. Expired links retain 410, and unavailable upstreams retain 502/504 or the backend's 503.

## Gateway frontend deployment

infra/nginx/Dockerfile builds @repo/client with Node 24, pnpm 12.18.0, the frozen workspace lockfile and Turborepo. Only dist/ is copied into nginx:1.30.6-alpine at /usr/share/nginx/html. The generated 404.html uses the same React bundle with the existing missing-link marker. No environment files enter the Docker build context. The runtime contains one NGINX process tree and no Node.js frontend process. frontend.conf serves production files; compose.dev.yaml replaces only that include with frontend.dev.conf, preserving the shared API/security/rate-limit configuration.

Development (two terminals; existing service .env files must be populated):

```sh
pnpm --filter @repo/client dev
docker compose -f compose.yaml -f compose.dev.yaml up -d --build
# Open http://localhost:8080
```

The development override configures SESSION_ORIGIN for Code Generation and Analytics Service, and SHORT_URL_BASE, to http://localhost:8080. NGINX reaches the host's Vite server using host.docker.internal with the Linux host-gateway mapping. Vite must listen on 0.0.0.0:3000 (the default HOST); set VITE_ALLOWED_HOSTS in apps/client/.env to a comma-separated list of any additional development hostnames you control. /__vite_hmr upgrades through NGINX, and Vite advertises port 8080. Use the same Compose file pair for later development up/down commands. Direct port-3000 access remains useful for isolated frontend work; authenticated end-to-end use should enter port 8080.

Production: in apps/code-generation-service/.env set SHORT_URL_BASE=https://short.example.com and SESSION_ORIGIN=https://short.example.com. Set the identical SESSION_ORIGIN in apps/analytics-service/.env. These are runtime backend settings, not frontend build arguments; never put database credentials or session secrets into VITE_ variables. For local HTTP smoke testing, both settings can use http://localhost:8080. Base Compose does not override these settings with localhost values.

```sh
docker compose up -d --build
# No host-side pnpm build, Vite preview, or frontend container is needed.
docker compose config --quiet
docker compose -f compose.yaml -f compose.dev.yaml config --quiet
node --test infra/nginx/gateway.test.mjs
```

Development flow: browser → NGINX → Vite for the homepage/assets/HMR; browser → NGINX → Fastify for APIs. Production flow: browser → NGINX static files for the homepage/assets; browser → NGINX → Fastify for APIs. In both environments short links take browser → NGINX → Redirect Service → Redis/MongoDB → 302, with asynchronous Kafka publishing unchanged. Redirects never pass through frontend middleware and are never retried by NGINX.

For HTTPS with an existing trusted TLS terminator, proxy the public domain to gateway port 8080 and restrict that port to the terminator (for a same-host proxy, bind Compose's published port to 127.0.0.1). Configure NGINX real-IP handling only for that terminator's exact trusted addresses before relying on per-client rate limits. Existing forwarded-header sanitization remains in place; arbitrary incoming X-Forwarded-* headers are not trusted. SESSION_ORIGIN and SHORT_URL_BASE still use the public HTTPS origin, so session cookies stay Secure. Alternatively terminate TLS directly here: add listen 443 ssl to the existing server, mount certificates read-only, configure ssl_certificate/ssl_certificate_key, publish 443, and redirect public HTTP to HTTPS. Do not bake private keys into the image. Follow the [NGINX HTTPS documentation](https://nginx.org/en/docs/http/configuring_https_servers.html).

The Docker gateway test uses isolated HTTP fixtures and does not access MongoDB, Kafka or ClickHouse. It covers built homepage/assets, API forwarding and cookies, direct short links including valid boundary aliases, 404/410/502 behavior, reserved routes, health, and rate limits. To test real development HMR after starting the development pair, run GATEWAY_DEV_ORIGIN=http://localhost:8080 node --test infra/nginx/gateway.test.mjs. Existing application tests cover backend session/ownership behavior separately.

Gateway JSON access logs include duration ($request_time), upstreamDuration ($upstream_response_time), path and upstream address. Run docker compose logs -f gateway redirect-service, then curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://localhost:8080/YOUR_CODE. Short-link logs must show the :3001 upstream; frontend development requests show :3000, and production static files have no upstream. This distinguishes paths without adding instrumentation to redirects. Compare warmed requests on the same machine/load; these timings are measurements, not a zero-overhead guarantee. See [NGINX error handling](https://nginx.org/en/docs/http/ngx_http_core_module.html#error_page) and [Vite reverse-proxy/HMR configuration](https://vite.dev/config/server-options.html#server-hmr).


## Anonymous sessions and ownership

Code Generation Service owns POST/GET/DELETE /api/v1/session. POST requires JSON {}, reuses valid cookies without rotation, and otherwise issues a server-generated 256-bit random opaque secret. GET returns only authenticated:false and sessionActive. DELETE requires a trusted Origin, revokes the session and clears the cookie; URL records remain intact. Raw secrets appear only in HTTP-only cookies and are never returned in JSON, persisted in MongoDB or logged. MongoDB sessions store SHA-256 token hashes, creation/absolute expiration dates and separate ObjectId identities. A unique tokenHash index and session-only TTL index are added through pnpm db:init. Expiration is always checked during authentication even before asynchronous TTL cleanup. URL sessionId ownership is server-assigned, optional for legacy records, and indexed with createdAt/_id for newest-first bounded pagination. No short-code array is stored on sessions.

Both Code Generation and Analytics Service now require the same MongoDB deployment/database and the same SESSION_ORIGIN. SESSION_TTL_DAYS defaults to 30 (1–365); SESSION_ORIGIN defaults to http://localhost:3000. Non-loopback origins require HTTPS. HTTPS origins use __Host-session with Secure, HttpOnly, SameSite=Lax, Path=/ and no Domain. Local loopback HTTP uses an unprefixed session cookie with HttpOnly/Lax/Path=/ so local Compose can run without TLS; never use that configuration for a public HTTP deployment. Cookie lifetime and stored expiry are absolute, independent of one-year URL expiration. No implicit renewal or ownership restoration occurs after expiry.

Frontend requests use relative /api URLs and credentials:same-origin. Vite dev/preview proxy /api to the gateway configured by VITE_API_BASE_URL, preserving Cookie, Set-Cookie and Origin. The production NGINX gateway serves the frontend and /api on the same public origin. Do not make production rely on cross-site cookies. Set SESSION_ORIGIN to the exact public frontend origin on both services, including any tunnel origin, then restart them. State-changing session/creation operations reject missing or mismatched Origin and cross-site Fetch Metadata; JSON creation is required. SameSite and CORS are additional controls, not substitutes for server Origin checks. Services remain independently deployable and share no in-memory sessions or sticky routing.

NGINX routes the session API to Code Generation Service, retains cookies/request IDs and existing alias/analytics limits, and limits session POST/DELETE to 1 request/second with burst 2 per observed client IP. URL creation is limited to 2/second with burst 5. Body limits remain 16 KiB; link lists default to 20 and cap at 50. Existing alias validation/availability, unique shortCode enforcement, fixed-year expiry and public redirects remain unchanged. Analytics checks cookie/session and URL ownership on each request, including CSV/JSON exports; Kafka ingestion never performs session checks. Ownership MongoDB failures return sanitized 503 errors and affect analytics readiness while liveness and Kafka retry/ingestion continue. All session/list/analytics responses use no-store.

To create a session manually for local testing, send POST http://localhost:8080/api/v1/session with Origin:http://localhost:8080, Content-Type:application/json and body {}. Use a cookie jar for subsequent requests; never put a secret in a query string or browser storage. Existing local history cannot prove ownership and is not migrated. Ending a session is irreversible for anonymous management access; the public URLs continue to redirect until their own expiration.


## Unique visitors and country analytics

The existing GeoLite2-Country.mmdb was moved to infra/geoip/GeoLite2-Country.mmdb without downloading or replacing it. Existing *.mmdb ignore rules exclude it from Git and Docker builds. See [GeoIP setup and licensing](infra/geoip/README.md). New clones must obtain their own licensed database and put it there. Compose mounts the directory read-only at /app/data in Redirect Service, with GEOIP_DB_PATH pointing to the file. A directory mount supports replacing the file atomically; restart Redirect Service afterward, without rebuilding the image. Missing/corrupt files produce a sanitized warning and Unknown; there is no automatic download/update job.

Redirect Service uses maxmind to open the database once during initialization. Only public IPv4/IPv6 addresses are looked up. Private, loopback, link-local, documentation, invalid and unmatched addresses yield Unknown. Lookups are in memory; no MMDB file read, external HTTP request, MongoDB visitor lookup, additional Redis lookup or Kafka acknowledgement is awaited per click. Country metadata is independent of visitor-cookie configuration. Redis-first cache-aside, URL expiry, aliases, generator, session authentication and ClickHouse schema are unchanged.

Redirect Service settings (in its own .env; names-only .env.example updated):

| Setting | Behavior |
| --- | --- |
| GEOIP_DB_PATH | Absolute MMDB path for host development; Compose uses /app/data/GeoLite2-Country.mmdb |
| TRUSTED_GATEWAY_HOST | Empty by default; Compose resolves gateway, trusts only those immediate peers, and refreshes every 30 seconds outside requests |
| VISITOR_TRACKING_ENABLED | false by default; explicit true permits analytics cookies, subject to deployment privacy obligations |
| VISITOR_ID_HMAC_SECRET | Dedicated 64 hex characters (32 random bytes); keep stable across replicas/restarts; absent secret disables identifiers with a warning |
| VISITOR_COOKIE_SECURE | true by default; use false only for local HTTP development, true for public HTTPS/tunnels |
| VISITOR_COOKIE_MAX_AGE_DAYS | 90 by default, maximum 365; fixed lifetime, not renewed on every click |

Generate your own HMAC key once using node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))', then store it only in Redirect Service's ignored .env or deployment secret configuration. Never put it in VITE_ settings or commit it. Rotating the key makes the same browsers count as new identifiers. Remove unused blank optional keys from copied templates. Keep VISITOR_TRACKING_ENABLED=false until the deployment owner decides enabling analytics tracking is appropriate; configuration is not user consent. No consent banner, component, page or third-party platform is added. DNT:1 and Sec-GPC:1 also suppress visitor identification.

When enabled, successful GET redirects validate the separate vid cookie or create a cryptographically random 256-bit token. The cookie is host-only, Path=/, HttpOnly, SameSite=Lax, Max-Age=90 days, and Secure when configured for HTTPS. The published identifier is HMAC-SHA256(cookie token, dedicated secret), encoded as 64 lowercase hex characters. Raw tokens are never persisted server-side or published. With tracking disabled/unavailable, visitorId is null, existing visitor cookies are ignored and no cookie is created or renewed. HEAD, failed, missing, expired and inactive redirects do not create visitor cookies or successful click events. Creator session cookies remain separate and do not grant or influence visitor IDs.

Country detection is provider independent. NGINX uses its socket peer for direct traffic. If a reverse proxy/load balancer is present, configure only its exact addresses/CIDRs in TRUSTED_PROXY_CIDRS, using the gateway's own ignored infra/nginx/.env (copy the names-only example). Space/comma-separated IPv4 and IPv6 addresses/CIDRs are supported; empty means trust nobody. The gateway entrypoint generates set_real_ip_from directives at startup. Unrestricted /0 ranges and unsafe input are rejected; NGINX validates the remaining address syntax. Recreate the gateway after changing settings. No provider-specific IP/country headers are read.

The standard X-Forwarded-For chain is processed right-to-left using real_ip_recursive, selecting the last non-trusted address instead of trusting an arbitrary first entry. Only explicitly trusted peers may supply it. NGINX then overwrites X-Forwarded-For/X-Real-IP with that single sanitized client address. Redirect Service accepts it only from its configured immediate gateway, then performs the local GeoLite2 lookup. Custom country headers are never used to assign geography. Direct client spoofing cannot replace its socket IP. See the [NGINX real-IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html).

Local proxy development with the bundled React build now uses the normal startup command:

```sh
docker compose up -d --build
```

Base Compose binds 127.0.0.1:8080 by default. With no TRUSTED_PROXY_CIDRS entry, this loopback mode trusts only the Docker host's exact default gateway address, resolved at startup. The local gateway .env can explicitly set TRUSTED_PROXY_CIDRS=docker-host to persist that policy; an explicitly empty value disables forwarding trust. No additional Compose override is required, so plain docker compose up does not silently discard the working GeoIP configuration. Only authorized local processes may proxy to this loopback origin. Any local reverse proxy that correctly supplies X-Forwarded-For can use it. Direct localhost/private-IP visits still correctly show Unknown.

compose.dev.yaml applies the same loopback-only policy while retaining Vite/HMR. For public production binding, set GATEWAY_BIND_ADDRESS to the desired host address (for example 0.0.0.0) and set TRUSTED_PROXY_CIDRS explicitly empty for direct visitors, or to the exact trusted load-balancer addresses. A public binding with docker-host trust is rejected at startup. Export GATEWAY_BIND_ADDRESS in the shell, or configure it in infra/nginx/.env and start with docker compose --env-file infra/nginx/.env up -d --build so Compose uses that file for port interpolation too. No root .env is required. Restrict proxy-backed origin access to the trusted proxy. Keep the existing public SHORT_URL_BASE/SESSION_ORIGIN correct and VISITOR_COOKIE_SECURE=true for HTTPS. Header configuration alone cannot recover a public IP from local/private traffic or from a proxy that supplies no trustworthy forwarding information; those visits remain Unknown. Existing historical Unknown rows are never rewritten.

Kafka keeps the existing url.clicks topic and event version 1. Its strict schema accepts nullable visitorId and country=Unknown or an ISO 3166-1 alpha-2 code, retaining UA/referrer/source fields while rejecting raw-IP/token fields. Deploy the compatible Analytics consumer before the updated Redirect producer during rolling upgrades. ClickHouse reuses nullable visitorId and country columns; ingestion batching, offsets and retries are unchanged. The existing overview query deduplicates by eventId and uses uniqExactIf(visitorId, isNotNull(visitorId)); countries use the same deduplicated, time-filtered rows and percentages against every click, including Unknown. Session ownership still guards all analytics and exports, which do not expose visitor IDs.

React shows real API unique counts with a small explanatory tooltip, and country names from Intl.DisplayNames, Unicode flags, clicks, percentages and existing progress bars. Empty states, range changes, responsiveness and error handling are preserved. MaxMind attribution appears with the countries. Country is approximate network geography; VPNs/proxies can change it. Cookie deletion, blocked cookies, private browsing and key rotation affect unique-browser estimates. Parallel first-ever requests can mint different IDs before a browser receives its cookie; identifiers do not count exact people. Historical Unknown/null rows remain as recorded.

A focused before/after benchmark used serial Fastify injection, memory Redis/no-op publisher stubs, the real MMDB, an existing visitor cookie and five alternating rounds of 3,000 cache hits. Observed median mean latency was about 20.1 microseconds before versus 33.7 with HMAC/GeoIP enabled (+13.6 microseconds), with zero MongoDB reads. This isolates process overhead and excludes network, real Redis and Kafka throughput; it is not a production latency guarantee. Optional enrichment still fails open, and Kafka remains bounded/nonblocking.


## Monitoring (optional Compose profile)

The normal application needs no monitoring containers or monitoring credentials:

```sh
docker compose up -d
docker compose ps
```

Set `GF_SECURITY_ADMIN_USER` and a strong `GF_SECURITY_ADMIN_PASSWORD` in the ignored `infra/monitoring/.env` (see its names-only `.env.example`). If the file is missing, copy the example and fill both credential values; otherwise read the existing file locally to sign in. Never commit this file. Grafana seeds credentials on its first start; changing the file does not reset an existing Grafana account.

```sh
docker compose --profile monitoring up -d
docker compose --profile monitoring ps
# Stop only monitoring, keeping the application running:
docker compose stop prometheus grafana redis-exporter kafka-exporter
# Remove those stopped containers, retaining monitoring data:
docker compose rm -f prometheus grafana redis-exporter kafka-exporter
```

Prometheus: http://127.0.0.1:9090 (Targets, Graph, Alerts). Grafana: http://127.0.0.1:3005, dashboard **URL Shortener → URL Shortener Operations**. Both UIs bind only to loopback, use the existing internal Docker network and are never proxied through the public gateway. Exporters and backend HTTP ports are not published. For host development, keep backend HOST/port bindings private too. The Vite/HMR development setup is unchanged.

Only Prometheus, Grafana, Redis Exporter and Kafka Exporter have `profiles: [monitoring]`. Application services never depend on them. A plain `up` does not stop monitoring containers already running from a previous profiled start; use the stop command above. `prometheus-data` and `grafana-data` named volumes survive container removal and normal `docker compose down`. Avoid `down -v`: it deletes volumes, including application data.

Prometheus scrapes every 15 seconds with a 5-second timeout. Docker DNS discovers individual backend replicas. Data retention defaults to 15 days and a 2GB TSDB size limit (WAL/head data can add overhead). Override `PROMETHEUS_RETENTION_TIME` / `PROMETHEUS_RETENTION_SIZE` in the shell, or use `docker compose --env-file infra/monitoring/.env --profile monitoring up -d`; no root .env is needed. Grafana provisions its internal Prometheus datasource and dashboard automatically from read-only configuration files.

| Metrics | Meaning |
| --- | --- |
| `http_requests_total`, `http_request_duration_seconds` | Completed requests and server processing time; normalized route templates, status and method only; scrapes excluded |
| `url_redirects_total`, `url_redirect_duration_seconds` | Success, missing, expired, inactive and error outcomes; server time, not browser navigation time |
| `url_cache_operations_total`, `url_cache_operation_duration_seconds`, `url_mongodb_fallback_total` | Actual get/set/invalidate outcomes; unavailable Redis is an error; one fallback per actual coalesced MongoDB query |
| `url_creations_total`, `url_creation_duration_seconds`, `url_alias_checks_total` | Creation/validation/conflict outcomes and alias availability checks |
| `session_operations_total`, `counter_range_allocations_total`, `counter_reservation_duration_seconds` | Aggregate session API results and actual atomic range reservations |
| `kafka_events_*_total`, `kafka_publish_failures_total`, `kafka_publish_queue_size` | Existing process-local asynchronous publisher counters and bounded queue; snapshotted on scrape |
| `kafka_event_validation_failures_total`, `kafka_consumer_insert_failures_total`, `kafka_consumer_interruptions_total`, `kafka_batches_processed_total`, `analytics_batch_size` | Consumer progress, redeliveries, failures, committed batches and current in-memory rows |
| `clickhouse_inserts_total`, `clickhouse_insert_duration_seconds`, `clickhouse_insert_batch_size` | Actual insert attempts, including retries; no verification queries added |
| `mongodb_session_operations_total`, `mongodb_session_operation_duration_seconds` | Actual session lookup, creation, revocation and ownership-store outcomes, including failures |
| `mongodb_connection_up`, `service_ready`, default Node metrics | Local driver/readiness state, process CPU, RSS, event loop and GC; no database probe queries |

Redis Exporter reports Redis-wide memory, clients, evictions, commands and keyspace hits/misses; these differ from application URL cache outcomes. Kafka Exporter filters the existing `url.clicks` topic and `url-clicks-validation` group, reporting committed offset lag; adjust the filter if you change that group's configuration. ClickHouse exposes its native private `:9363/metrics` endpoint through the existing resource config. Historical analytics tables and ingestion semantics are unchanged.

Metrics record bounded, in-process aggregates without URLs, codes, visitor/session IDs, cookies, IPs or request IDs. No Prometheus connection, extra Redis/MongoDB command or Kafka acknowledgment is added to a redirect. Redis timeouts, fail-open fallback and asynchronous publishing remain intact even when monitoring is stopped. Dashboard counters start at zero on process restart; latency panels need traffic and at least two scrapes.

Alerts live in `infra/monitoring/prometheus/alerts.yml`: backend down (1m), HTTP 5xx over 5% at more than 1 req/s (5m), redirect p95 over 250ms at more than 1 req/s (5m), Redis failure (1m), consumer lag over 1000 (5m), and sustained insert failures (5m). Edit those thresholds for your measured workload. Rules appear in Prometheus; notification delivery/Alertmanager is not configured.

MongoDB Atlas server metrics require separate Atlas access and are not scraped here. cAdvisor is intentionally omitted because reliable host container metrics require sensitive host mounts/privileges; dashboard CPU/memory panels describe Node processes, not whole containers. No Docker socket, privileged monitor, cleanup worker or scheduled cleanup job is introduced. Operational metrics complement ClickHouse click analytics; they do not replace it.

Validate configuration with:

```sh
docker compose config --quiet
docker compose --profile monitoring config --quiet
docker compose --profile monitoring run --rm --no-deps --entrypoint /bin/promtool prometheus check config /etc/prometheus/prometheus.yml
```

Monitoring overhead check (serial Fastify injection, memory Redis/no-op publisher, tracking disabled; 1,000 warmups plus five alternating rounds of 5,000 cache hits, median round results):

| | Before | With monitoring |
| --- | ---: | ---: |
| p50 | 22.60µs | 30.26µs |
| p95 | 30.57µs | 38.83µs |
| p99 | 65.11µs | 160.27µs |
| Serial throughput | 31,583 req/s | 24,429 req/s |

Both runs made zero MongoDB reads. These local microbenchmarks include injection/GC noise and concurrent Docker build activity; they isolate in-process overhead and exclude real Redis/network/browser latency, exporter scraping load and Kafka throughput. They demonstrate measurable overhead, not a production performance guarantee. Recheck under deployment load before tuning alerts.
