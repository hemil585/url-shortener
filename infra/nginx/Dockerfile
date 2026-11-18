FROM node:24.21.0-bookworm-slim AS build
WORKDIR /workspace
RUN npm install --global pnpm@12.18.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/client/package.json ./apps/client/package.json
COPY packages/config/package.json ./packages/config/package.json
RUN pnpm install --frozen-lockfile --filter @repo/client...
COPY turbo.json ./
COPY apps/client/ ./apps/client/
COPY packages/config/ ./packages/config/
RUN pnpm exec turbo run build --filter=@repo/client
# The same React entry renders the missing-link page; it keeps an HTTP 404 status.
RUN sed 's/<html /<html data-short-link-status="404" /' apps/client/dist/index.html > apps/client/dist/404.html

FROM nginx:1.30.6-alpine AS runtime
COPY --from=build /workspace/apps/client/dist/ /usr/share/nginx/html/
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/frontend.conf /etc/nginx/frontend.conf
COPY --chmod=755 infra/nginx/15-trusted-proxies.sh /docker-entrypoint.d/15-trusted-proxies.sh
