# syntax=docker/dockerfile:1

# ---- build: install everything, build the web app ----
FROM oven/bun:1.4 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

# ---- runtime: server source, built web assets, production deps only ----
FROM oven/bun:1.4-slim
WORKDIR /app
ENV NODE_ENV=production \
    ATLAS_PORT=8080 \
    ATLAS_DATA_DIR=/data
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && rm -rf /root/.bun/install/cache
COPY server/src ./server/src
COPY drizzle ./drizzle
COPY host/atlas-ctl ./host/atlas-ctl
COPY --from=build /app/web/dist ./web/dist
# The release workflow passes the tag.
ARG ATLAS_VERSION=dev
ENV ATLAS_VERSION=$ATLAS_VERSION
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 8080 8443
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.ATLAS_PORT ?? 8080) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["bun", "server/src/main.ts"]
