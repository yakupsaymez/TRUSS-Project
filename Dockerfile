# syntax=docker/dockerfile:1
# TRUSS V3.1-OPS (OPS-P2) — 3-Stage Node 22 Non-Root Production Container

FROM node:22-alpine AS frontend-build
WORKDIR /build/Frontend
COPY Frontend/package.json Frontend/package-lock.json ./
RUN npm ci
COPY Frontend/ ./
ARG VITE_API_URL=/api
ENV NODE_ENV=production \
    VITE_API_URL=${VITE_API_URL}
RUN npm run build

FROM node:22-alpine AS backend-deps
RUN apk add --no-cache python3 make g++
WORKDIR /build/Backend
COPY Backend/package.json Backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine AS runtime
RUN apk add --no-cache tini
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    TZ=Europe/Istanbul \
    CRON_TIMEZONE=Europe/Istanbul

COPY --from=backend-deps --chown=node:node /build/Backend/node_modules ./Backend/node_modules
COPY --chown=node:node Backend/package.json Backend/package-lock.json Backend/server.js Backend/db.js Backend/database.sql ./Backend/
COPY --chown=node:node Backend/controllers ./Backend/controllers
COPY --chown=node:node Backend/services ./Backend/services
COPY --chown=node:node Backend/routes ./Backend/routes
COPY --chown=node:node Backend/middlewares ./Backend/middlewares
COPY --chown=node:node Backend/utils ./Backend/utils
COPY --chown=node:node Backend/scripts ./Backend/scripts
COPY --chown=node:node scripts/bootstrap-admin.mjs ./scripts/bootstrap-admin.mjs
COPY --from=frontend-build --chown=node:node /build/Frontend/dist ./Frontend/dist

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((res) => process.exit(res.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "Backend/server.js"]
