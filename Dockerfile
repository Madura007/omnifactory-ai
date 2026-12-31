# OmniFactory AI — Hardened Multi-Stage Production Dockerfile
# Node.js 24 LTS Alpine includes built-in `node:sqlite` (DatabaseSync, requires Node >= 22.5.0).
# For production releases, pin the base image to an immutable digest, e.g.:
#   FROM node:24-alpine@sha256:<verified-digest>

ARG NODE_IMAGE=node:24-alpine
ARG APP_VERSION=1.0.0
ARG VCS_REF=unknown

# ---------- Stage 1: Build all workspace packages ----------
FROM ${NODE_IMAGE} AS builder

WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/server/package.json packages/server/tsconfig.json ./packages/server/
COPY packages/web/package.json packages/web/tsconfig.json ./packages/web/

RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
COPY packages/web ./packages/web

RUN npm run build -w @omnifactory/shared \
    && npm run build -w @omnifactory/server \
    && npm run build -w @omnifactory/web

# ---------- Stage 2: Production runtime (shared + server deps ONLY) ----------
FROM ${NODE_IMAGE} AS runner

ARG APP_VERSION
ARG VCS_REF

LABEL org.opencontainers.image.title="OmniFactory AI" \
      org.opencontainers.image.description="Composable Industrial Ledger & Governance Workbench (Single-Plant MTO Pilot)" \
      org.opencontainers.image.source="https://github.com/Madura007/omnifactory-ai" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV DB_PATH=/app/packages/server/data/omnifactory.db
ENV TZ=Asia/Shanghai

# Copy root & ONLY backend/shared manifests; trim `packages/web` from workspaces
# so the production image NEVER installs frontend runtime dependencies.
COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/

RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));p.workspaces=['packages/shared','packages/server'];fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n');" \
    && npm install --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# Copy compiled backend/shared outputs, built SPA static bundle, and ops scripts
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/server/dist ./packages/server/dist
COPY --from=builder /app/packages/web/dist ./packages/web/dist
COPY scripts ./scripts

# Writable data directory for SQLite WAL (volume mount point) owned by non-root `node`
RUN mkdir -p /app/packages/server/data /backups \
    && chown -R node:node /app/packages/server/data /backups

VOLUME ["/app/packages/server/data"]

USER node

EXPOSE 3001

# Pure liveness probe (zero database query)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "packages/server/dist/index.js"]
