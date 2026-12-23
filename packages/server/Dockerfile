# syntax=docker/dockerfile:1
# ---------- Build stage ----------
FROM node:24-alpine AS build
WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json package-lock.json ./
COPY packages/engine-core/package.json packages/engine-core/
COPY packages/monopoly-engine/package.json packages/monopoly-engine/
COPY packages/catan-engine/package.json packages/catan-engine/
COPY packages/scotland-yard-engine/package.json packages/scotland-yard-engine/
COPY packages/night-of-the-ninja-engine/package.json packages/night-of-the-ninja-engine/
COPY packages/cluedo-engine/package.json packages/cluedo-engine/
COPY packages/ticket-to-ride-engine/package.json packages/ticket-to-ride-engine/
COPY packages/splendor-engine/package.json packages/splendor-engine/
COPY packages/ai/package.json packages/ai/
COPY packages/server/package.json packages/server/
COPY packages/web-client/package.json packages/web-client/

RUN npm ci

# Copy workspace sources; every @packages/* package compiles to dist/ so the
# server's plain CommonJS runtime can require them under Node without tsx.
COPY tsconfig.json ./
COPY packages/engine-core ./packages/engine-core
COPY packages/monopoly-engine ./packages/monopoly-engine
COPY packages/catan-engine ./packages/catan-engine
COPY packages/scotland-yard-engine ./packages/scotland-yard-engine
COPY packages/night-of-the-ninja-engine ./packages/night-of-the-ninja-engine
COPY packages/cluedo-engine ./packages/cluedo-engine
COPY packages/ticket-to-ride-engine ./packages/ticket-to-ride-engine
COPY packages/splendor-engine ./packages/splendor-engine
COPY packages/ai ./packages/ai
COPY packages/server ./packages/server

# Compile every workspace package to dist/ and build the server bundle
RUN npm run build

# ---------- Runtime stage ----------
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

# Copy manifests, compiled workspace packages (package.json + dist) and install
# production dependencies only. Workspace links resolve package "require"
# exports to dist/index.js under plain Node.
COPY --from=build /app/package.json ./
COPY --from=build /app/package-lock.json ./
COPY --from=build /app/packages ./packages

RUN npm ci --omit=dev

EXPOSE 3000
ENV HOST=0.0.0.0 PORT=3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "packages/server/dist/server.js"]
