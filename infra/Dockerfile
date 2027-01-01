FROM oven/bun:1.4.2 AS workspace
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY apps/poller/package.json apps/poller/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --frozen-lockfile --ignore-scripts

COPY packages/shared/src packages/shared/src
RUN mkdir -p /data && chown bun:bun /data

FROM workspace AS web-build
COPY apps/web apps/web
COPY apps/api/panel-contract.ts apps/api/panel-contract.ts
RUN bun run build

FROM workspace AS api
COPY apps/api/src apps/api/src
COPY --from=web-build /app/apps/web/dist apps/web/dist
WORKDIR /app/apps/api
USER bun
CMD ["bun", "src/index.ts"]

FROM workspace AS poller
COPY apps/poller/src apps/poller/src
WORKDIR /app/apps/poller
USER bun
CMD ["bun", "src/index.ts"]
