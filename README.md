# URL Shortener

An incremental TypeScript URL shortener project for demonstrating service isolation, distributed ID allocation, caching, asynchronous event processing, and containerized deployment.

The repository implements the repository/backend foundation and Mongoose integration for MongoDB. It does not yet create short links, redirect URLs, or provide authentication or analytics.

## Stack

Node.js 24 LTS, pnpm 12, Turborepo, strict TypeScript 6, React 19, Vite 8, Tailwind CSS 4, Fastify 5, Mongoose 9, Zod 4, Vitest 5, and ESLint 9. TypeScript 6 is selected because the current TypeScript ESLint tooling does not support TypeScript 7. Exact direct dependencies and the lockfile provide reproducible installs.

## Repository

```text
apps/
  client/                     React homepage with Vite and Tailwind CSS
  redirect-service/           Liveness/readiness endpoints (future redirects)
  code-generation-service/    Liveness/readiness endpoints (future URL management)
  analytics-service/          Liveness/readiness and background consumer lifecycle
packages/
  config/                     Shared TypeScript, ESLint, and environment helpers
  types/                      Shared contracts
  utils/                      Health, logging, request ID, and HTTP error utilities
  database/                   Mongoose singleton, URL/Counter models, and indexes
  cache/                      Future Redis client utilities
  messaging/                  Future Kafka client utilities
  analytics-db/               Future ClickHouse client utilities
infra/
  nginx/                      kafka/ clickhouse/ monitoring/ scripts/
docs/
  architecture.md
  implementation-plan.md
```

Infrastructure directories are reserved with `.gitkeep`; no infrastructure servers or deployment configuration are implemented. Applications never import code from other applications.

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

If Corepack is unavailable, install pnpm 12.18.0 using your preferred pnpm installation method. Redirect and Code Generation Services require an accessible MongoDB deployment (local or Atlas). Analytics and the client can run without MongoDB. Redis, Kafka, and ClickHouse are not required.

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

`pnpm db:init` loads only `packages/database/.env` plus process overrides and requires an explicit `NODE_ENV`. Use an intentionally configured development/test target; setting `NODE_ENV=production` explicitly permits a production target. The command adds the required indexes and closes its connection in `finally`. It never seeds URLs, resets the counter, or drops collections/indexes. Existing duplicate codes or conflicting indexes cause failure. Services never create indexes automatically, so run this command deliberately before using persistence. See [database package](packages/database/README.md) for lifecycle, model, and BigInt details.

Every application and shared package has a local `.env` and a tracked `.env.example` containing keys with empty values. Real `.env` files are ignored by Git. No credentials are provided: fill `MONGODB_URI` in the two database-backed services and `packages/database/.env` before starting them or initializing indexes. Shared libraries receive configuration from their consuming application and do not automatically load their package's file. The database package loads its own file only for `db:init`.

| Location | Variables |
| --- | --- |
| Redirect / Code Generation Services | `NODE_ENV`, `PORT`, `HOST`, `LOG_LEVEL`, `MONGODB_URI`, `MONGODB_DB_NAME`, `MONGODB_MAX_POOL_SIZE`, `MONGODB_MIN_POOL_SIZE`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS` |
| Analytics Service | `NODE_ENV`, `PORT`, `HOST`, `LOG_LEVEL` |
| Database package initialization | `NODE_ENV` and the five `MONGODB_*` variables above |
| Client | `PORT`, `HOST`; `VITE_API_BASE_URL` is reserved for future API calls |
| Cache package (future integration) | `REDIS_URL` |
| Messaging package (future integration) | `KAFKA_BROKERS`, `KAFKA_CLIENT_ID`, `KAFKA_GROUP_ID` |
| Analytics DB package (future integration) | `CLICKHOUSE_URL`, `CLICKHOUSE_DATABASE`, `CLICKHOUSE_USERNAME`, `CLICKHOUSE_PASSWORD` |
| Config, Types, Utils packages | None; their environment files are empty |

The client dev server and build preview read `PORT` and `HOST` from `apps/client/.env`, with defaults of 3000 and 0.0.0.0. Process settings override file values; explicit Vite CLI flags can override the server settings. Both values are validated, and the config resolves the client directory independently of the shell directory. Backend HTTP and MongoDB variables are already consumed through each service’s validated environment object and the Mongoose connection options.

The client API URL and Redis/Kafka/ClickHouse keys are naming suggestions for deferred integrations; current application code does not consume them. Templates intentionally contain no values. After copying a template, fill required keys and either set optional values or remove their blank entries so schema defaults apply. Keep the same intended MongoDB deployment and database name in both services and the database initialization package.

Analytics Service keeps Fastify setup in `app.ts` and process startup/shutdown in `index.ts`. Its `src/routes/`, `src/services/`, and `src/consumers/` modules separate HTTP handlers, service logic, and the background lifecycle. The consumer currently only logs startup/shutdown; Kafka processing, ClickHouse storage, and analytics query endpoints remain unimplemented. The HTTP server keeps the process alive, replacing the standalone worker’s idle timer.

All three services expose `GET /health` (200, process liveness, service name, and timestamp) and `GET /ready` (200 after required initialization). Redirect and Code Generation Services return 503 for known MongoDB disconnections; a failed initial connection prevents HTTP startup. Readiness becomes false during shutdown; Fastify rejects new requests with 503 where it can still respond. These endpoints do not query external systems; MongoDB readiness reads Mongoose connection state, which is not a guarantee that every operation will succeed. Services drain active requests on SIGINT/SIGTERM with a ten-second deadline, ignore duplicate shutdown signals, and exit unsuccessfully on cleanup failure. Analytics stops its background lifecycle alongside HTTP. Use Ctrl+C to stop development.

With `NODE_ENV=development`, Fastify logs print only their `msg` text. Production/test logs remain structured JSON containing the service and server-generated request ID. Every handled HTTP response includes `X-Request-ID`; client-provided IDs are ignored. Default request logs omit headers, bodies, and query strings. Unknown routes and HTTP errors use `{ error: { code, message, requestId } }`. Request validation errors return 400; unexpected errors return a sanitized 500 and are logged with request context. MongoDB readiness uses connection state; readiness for other infrastructure and distributed tracing remain deferred.

```sh
pnpm dev                # All four applications; builds shared dependencies first
pnpm build              # Shared packages and independent application builds
pnpm lint
pnpm typecheck
pnpm test               # Vitest: environment, HTTP, MongoDB lifecycle/models/indexes; no live database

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

## Planned features and phases

Future phases will add MongoDB-backed URL creation with atomic ID range allocation and Base62 codes; aliases, expiration and deactivation; Redis-backed redirects; Kafka events and ClickHouse analytics; authentication and a dashboard; and NGINX, Docker Compose, CI, and operations tooling. Each Code Generation Service instance will own its allocated ID range; the counter will not be a separate microservice. Analytics failures must not block redirects.

See [architecture](docs/architecture.md) for decisions and [implementation plan](docs/implementation-plan.md) for phase boundaries. The initial deployment target is one affordable Linux host with separate containers, with only the gateway requiring public backend exposure. No performance or production-readiness claims have been validated in this phase.
