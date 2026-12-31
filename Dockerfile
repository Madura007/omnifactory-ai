# OmniFactory AI — Multi-stage Production Dockerfile
# Node 24/26 includes built-in `node:sqlite` (DatabaseSync, requires Node >= 22.5),
# so no native C++ addons (e.g., better-sqlite3) are needed on Alpine.

# ---------- Stage 1: Build workspace packages ----------
FROM node:24-alpine AS builder

WORKDIR /app

# Copy workspace manifests first to leverage Docker layer caching
COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/server/package.json packages/server/tsconfig.json ./packages/server/
COPY packages/web/package.json packages/web/tsconfig.json ./packages/web/

RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

# Copy package source trees
COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
COPY packages/web ./packages/web

# Build shared -> server -> web
RUN npm run build -w @omnifactory/shared \
    && npm run build -w @omnifactory/server \
    && npm run build -w @omnifactory/web

# ---------- Stage 2: Production runtime ----------
FROM node:24-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV DB_PATH=/app/packages/server/data/omnifactory.db

# Install production dependencies only
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
COPY packages/web/package.json ./packages/web/

RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi \
    && npm cache clean --force

# Copy built artifacts (Express serves built SPA from packages/web/dist)
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/server/dist ./packages/server/dist
COPY --from=builder /app/packages/web/dist ./packages/web/dist

# Ensure SQLite volume directory exists and is writable by non-root `node` user
RUN mkdir -p /app/packages/server/data && chown -R node:node /app

VOLUME ["/app/packages/server/data"]

USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/workspace').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "packages/server/dist/index.js"]
