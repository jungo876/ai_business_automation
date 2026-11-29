# syntax=docker/dockerfile:1.7
# Multi-stage build producing two images from one Dockerfile:
#   --target web     Next.js standalone server (port 3000)
#   --target worker  background job worker (+ migration/seed scripts)
#
# NEXT_PUBLIC_* values are inlined into the browser bundle at build time, so pass them
# as build args. Server secrets are NEVER build args: provide them at runtime.

ARG NODE_VERSION=22-alpine

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
WORKDIR /app
COPY . .
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_APP_NAME="Sahayak AI"
ARG NEXT_PUBLIC_SUPPORT_EMAIL=support@example.com
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME \
    NEXT_PUBLIC_SUPPORT_EMAIL=$NEXT_PUBLIC_SUPPORT_EMAIL \
    NEXT_TELEMETRY_DISABLED=1
# The pricing page is pre-rendered at build; without database access it uses the
# built-in plan defaults and refreshes from the database every 5 minutes at runtime.
RUN npm run build

# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION} AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 SERVICE_NAME=web
RUN apk add --no-cache wget && addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health/live >/dev/null || exit 1
# Next's standalone server handles SIGTERM gracefully (finishes in-flight requests).
CMD ["node", "server.js"]

# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION} AS worker
WORKDIR /app
ENV NODE_ENV=production SERVICE_NAME=worker WORKER_HEALTH_PORT=9464
RUN apk add --no-cache wget
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY supabase/migrations ./supabase/migrations
USER node
EXPOSE 9464
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:9464/healthz >/dev/null || exit 1
# Graceful shutdown: SIGTERM stops claiming jobs and drains in-flight work (<=30s).
STOPSIGNAL SIGTERM
CMD ["node", "--conditions=react-server", "--import", "tsx", "src/worker/index.ts"]
