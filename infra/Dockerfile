FROM node:24.21.0-bookworm-slim AS build
WORKDIR /workspace
RUN npm install --global pnpm@12.18.0
COPY . .
RUN pnpm install --frozen-lockfile
ARG APP
RUN pnpm exec turbo run build --filter=@repo/${APP}
RUN pnpm --filter=@repo/${APP} deploy --prod /out

FROM node:24.21.0-bookworm-slim AS runtime
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /out/ ./
USER node
CMD ["node", "dist/index.js"]
