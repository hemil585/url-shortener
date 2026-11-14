# URL Shortener

An incremental TypeScript URL shortener project for demonstrating service isolation, distributed ID allocation, caching, asynchronous event processing, and containerized deployment.

The repository currently implements the repository and backend foundation. It does not create short links, redirect URLs, connect to infrastructure, or provide authentication or analytics.

## Stack

Node.js 24 LTS, pnpm 12, Turborepo, strict TypeScript 6, React 19, Vite 8, Tailwind CSS 4, Fastify 5, Zod 4, Vitest 5, and ESLint 9. TypeScript 6 is selected because the current TypeScript ESLint tooling does not support TypeScript 7. Exact direct dependencies and the lockfile provide reproducible installs.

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
  database/                   Future MongoDB client utilities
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
# Optional: defaults work without this file.
cp .env.example .env
pnpm dev
```

If Corepack is unavailable, install pnpm 12.18.0 using your preferred pnpm installation method. No MongoDB, Redis, Kafka, or ClickHouse setup is required.

## Local applications

| Application             | Default port | Check                          |
| ----------------------- | ------------ | ------------------------------ |
| Client                  | 3000         | `http://localhost:3000`        |
| Redirect Service        | 3001         | `http://localhost:3001/health` |
| Code Generation Service | 3002         | `http://localhost:3002/health` |
| Analytics Service       | 3003         | `http://localhost:3003/health` |

Backend configuration is validated by Zod before startup. Each service owns its schema in `src/config/env.ts`. Supported values are `NODE_ENV` (development/test/production; default development), `HOST` (default 0.0.0.0), `LOG_LEVEL` (fatal/error/warn/info/debug/trace/silent; default info), and `PORT` (integer 1–65535; defaults 3001/3002/3003 respectively). Invalid settings produce field names and validation reasons without printing supplied values.

Environment loading uses file URLs relative to each service module, so it works from the repository root, pnpm workspace commands, and direct compiled execution from another directory. Values merge in this order: optional root `.env`, optional `apps/<service>/.env`, then existing process environment. Files are not required and `process.env` is not mutated. A service's effective port is `PORT`, then its existing service-specific port variable (`REDIRECT_SERVICE_PORT`, `CODE_GENERATION_SERVICE_PORT`, or `ANALYTICS_SERVICE_PORT`), then its default. Analytics also supports `ANALYTICS_API_PORT` after `ANALYTICS_SERVICE_PORT`. Avoid globally setting `PORT` when using `pnpm dev`. Vite loads its standard client-local environment files and exposes variables prefixed with `VITE_` to browser code; change its port with `pnpm --filter @repo/client dev --port 3100`.

Analytics Service keeps Fastify setup in `app.ts` and process startup/shutdown in `index.ts`. Its `src/routes/`, `src/services/`, and `src/consumers/` modules separate HTTP handlers, service logic, and the background lifecycle. The consumer currently only logs startup/shutdown; Kafka processing, ClickHouse storage, and analytics query endpoints remain unimplemented. The HTTP server keeps the process alive, replacing the standalone worker’s idle timer.

All three services expose `GET /health` (200, process liveness, service name, and timestamp) and `GET /ready` (200 after initialization). Readiness becomes false during shutdown; Fastify rejects new requests with 503 where it can still respond. No endpoint queries external systems. Services drain active requests on SIGINT/SIGTERM with a ten-second deadline, ignore duplicate shutdown signals, and exit unsuccessfully on cleanup failure. Analytics stops its background lifecycle alongside HTTP. Use Ctrl+C to stop development.

Fastify's JSON logger includes the service and server-generated request ID. Every handled HTTP response includes `X-Request-ID`; client-provided IDs are ignored. Default request logs omit headers, bodies, and query strings. Unknown routes and HTTP errors use `{ error: { code, message, requestId } }`. Request validation errors return 400; unexpected errors return a sanitized 500 and are logged with request context. Infrastructure readiness and distributed tracing are deferred.

```sh
pnpm dev                # All four applications; builds shared dependencies first
pnpm build              # Shared packages and independent application builds
pnpm lint
pnpm typecheck
pnpm test               # Vitest: environment, HTTP conventions, health/readiness, shutdown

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
