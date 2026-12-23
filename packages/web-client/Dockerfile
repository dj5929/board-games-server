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

# Copy engine sources (web-client imports @packages/* from source via the
# package "default" export condition used by Vite)
COPY tsconfig.json ./
COPY packages/engine-core ./packages/engine-core
COPY packages/monopoly-engine ./packages/monopoly-engine
COPY packages/catan-engine ./packages/catan-engine
COPY packages/scotland-yard-engine ./packages/scotland-yard-engine
COPY packages/night-of-the-ninja-engine ./packages/night-of-the-ninja-engine
COPY packages/cluedo-engine ./packages/cluedo-engine
COPY packages/ticket-to-ride-engine ./packages/ticket-to-ride-engine
COPY packages/splendor-engine ./packages/splendor-engine
COPY packages/web-client ./packages/web-client

# Bake the API origin into the bundle
ARG VITE_API_URL=http://localhost:3000
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build --workspace web-client

# ---------- Runtime stage ----------
FROM nginx:1.27-alpine AS runtime
COPY --from=build /app/packages/web-client/dist /usr/share/nginx/html
COPY packages/web-client/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1/ || exit 1
CMD ["nginx", "-g", "daemon off;"]
