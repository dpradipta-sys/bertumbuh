# Multi-stage production Dockerfile for Bertumbuh (Node 22 + better-sqlite3)
FROM node:22-bookworm-slim AS build

WORKDIR /app

# Native build deps for better-sqlite3 (if prebuild unavailable)
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.server.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY server ./server

RUN npm run build

# Production runtime image
FROM node:22-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000
ENV APP_TIMEZONE=Asia/Jakarta
ENV DATABASE_PATH=/app/data/bertumbuh.sqlite
ENV PRIVATE_UPLOAD_DIR=/app/storage/private

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && apt-get purge -y --auto-remove python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/server/db/migrations ./dist-server/db/migrations
COPY scripts ./scripts

RUN mkdir -p /app/data /app/storage/private /app/backups

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/index.js"]
