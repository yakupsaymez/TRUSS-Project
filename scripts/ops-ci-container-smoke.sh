#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

IMAGE_TAG="truss-ci-smoke:pr"
NET_NAME="truss-ci-smoke-net"
APP_CONTAINER="truss-app"
NGINX_CONTAINER="truss-nginx-smoke"
EDGE_PORT="${SMOKE_EDGE_PORT:-18080}"
LOG_DIR="${CI_LOG_DIR:-/tmp/truss-ci-logs}"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/truss-smoke.XXXXXX")"
mkdir -p "$LOG_DIR"

cleanup() {
  local exit_code=$?
  docker logs "$APP_CONTAINER" > "$LOG_DIR/docker-truss-app.log" 2>&1 || true
  docker logs "$NGINX_CONTAINER" > "$LOG_DIR/docker-truss-nginx.log" 2>&1 || true
  if [ "$exit_code" -ne 0 ]; then
    echo "=== [ops-ci-container-smoke] FAILURE DIAGNOSTICS ===" >&2
    cat "$LOG_DIR/docker-truss-app.log" >&2 || true
    cat "$LOG_DIR/docker-truss-nginx.log" >&2 || true
  fi
  docker rm -f "$NGINX_CONTAINER" "$APP_CONTAINER" >/dev/null 2>&1 || true
  docker network rm "$NET_NAME" >/dev/null 2>&1 || true
  docker image rm -f "$IMAGE_TAG" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker rm -f "$NGINX_CONTAINER" "$APP_CONTAINER" >/dev/null 2>&1 || true
docker network rm "$NET_NAME" >/dev/null 2>&1 || true

echo "[1/6] Validating docker-compose.prod.yml & Backend/.env.production.example..."
docker compose -f docker-compose.prod.yml --env-file Backend/.env.production.example config -q

echo "[2/6] Building 3-stage production image ($IMAGE_TAG)..."
if [ "${GITHUB_ACTIONS:-false}" = "true" ] && [ -n "${ACTIONS_RUNTIME_TOKEN:-}" ]; then
  docker buildx build --load --cache-from type=gha --cache-to type=gha,mode=max -t truss-ci-smoke:pr .
else
  docker build -t "$IMAGE_TAG" .
fi

echo "[3/6] Verifying non-root UID 1000 & immutable filesystem layout..."
CONTAINER_UID="$(docker run --rm --entrypoint id "$IMAGE_TAG" -u | tr -d '[:space:]')"
if [ "$CONTAINER_UID" != "1000" ]; then
  echo "FATAL: Expected container UID 1000 (node), got '$CONTAINER_UID'" >&2
  exit 1
fi
docker run --rm --entrypoint sh "$IMAGE_TAG" -ec '
  test ! -e /app/Backend/src
  test -f /app/Backend/database.sql
  test -f /app/Frontend/dist/index.html
'

echo "[4/6] Starting isolated bridge network ($NET_NAME), $APP_CONTAINER & nginx:1.27-alpine..."
docker network create "$NET_NAME" >/dev/null

DB_HOST_EFF="${SMOKE_DB_HOST:-host.docker.internal}"
DB_USER_EFF="${DB_USER:-postgres}"
DB_PASS_EFF="${DB_PASSWORD:-truss_ci_password}"
DB_PORT_EFF="${DB_PORT:-5432}"
DB_NAME_EFF="${DB_NAME:-truss_ci}"
DB_SCHEME="postgresql"
DB_URL="${DB_SCHEME}://${DB_USER_EFF}:${DB_PASS_EFF}@${DB_HOST_EFF}:${DB_PORT_EFF}/${DB_NAME_EFF}"
SMOKE_JWT="TrussCiProdSmoke!$(node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))")"
SMOKE_S3_SEC="$(node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))")"

docker run -d \
  --name "$APP_CONTAINER" \
  --network "$NET_NAME" \
  --add-host=host.docker.internal:host-gateway \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -e DATABASE_URL="$DB_URL" \
  -e JWT_SECRET="$SMOKE_JWT" \
  -e CORS_ORIGIN="https://truss.example.com" \
  -e TRUST_PROXY="1" \
  -e CLUSTER_MODE="single" \
  -e REPLICA_COUNT="1" \
  -e SHUTDOWN_TIMEOUT_MS="10000" \
  -e VAULT_DRIVER="s3" \
  -e DOC_VAULT_DRIVER="s3" \
  -e VAULT_S3_BUCKET="truss-ci-smoke-vault" \
  -e S3_BUCKET="truss-ci-smoke-vault" \
  -e VAULT_S3_REGION="eu-central-1" \
  -e S3_REGION="eu-central-1" \
  -e VAULT_S3_ENDPOINT="https://s3.eu-central-1.amazonaws.com" \
  -e S3_ENDPOINT="https://s3.eu-central-1.amazonaws.com" \
  -e VAULT_S3_ACCESS_KEY_ID="r2-ci-smoke-key-id" \
  -e S3_ACCESS_KEY_ID="r2-ci-smoke-key-id" \
  -e VAULT_S3_SECRET_ACCESS_KEY="$SMOKE_S3_SEC" \
  -e S3_SECRET_ACCESS_KEY="$SMOKE_S3_SEC" \
  "$IMAGE_TAG" >/dev/null

docker run -d \
  --name "$NGINX_CONTAINER" \
  --network "$NET_NAME" \
  -p "127.0.0.1:${EDGE_PORT}:80" \
  -v "$ROOT_DIR/ops/nginx/nginx.conf:/etc/nginx/nginx.conf:ro" \
  nginx:1.27-alpine >/dev/null

docker exec "$NGINX_CONTAINER" nginx -t

echo "[5/6] Verifying Nginx -> truss-app /api/health, SPA HTML & HTTP 429 rate-limit..."
HEALTH_OK=0
for _ in $(seq 1 30); do
  HTTP_CODE="$(curl -s -D "$TMP_DIR/health.hdr" -o "$TMP_DIR/health.body" -w '%{http_code}' "http://127.0.0.1:${EDGE_PORT}/api/health" || true)"
  if [ "$HTTP_CODE" = "200" ] && grep -q '"status":"ok"' "$TMP_DIR/health.body"; then
    HEALTH_OK=1
    break
  fi
  sleep 1
done
if [ "$HEALTH_OK" != "1" ]; then
  echo "FATAL: GET /api/health via Nginx did not return 200 ok (last HTTP_CODE=${HTTP_CODE:-none})" >&2
  exit 1
fi
tr -d '\r' < "$TMP_DIR/health.hdr" | grep -qi '^x-content-type-options:[[:space:]]*nosniff$'
tr -d '\r' < "$TMP_DIR/health.hdr" | grep -qi '^x-frame-options:[[:space:]]*deny$'

SPA_CODE="$(curl -sS -o "$TMP_DIR/index.html" -w '%{http_code}' "http://127.0.0.1:${EDGE_PORT}/")"
if [ "$SPA_CODE" != "200" ] || ! grep -qi '<!doctype html>' "$TMP_DIR/index.html"; then
  echo "FATAL: GET / SPA shell failed (HTTP $SPA_CODE)" >&2
  exit 1
fi

GOT_429=0
for _ in $(seq 1 12); do
  RL_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${EDGE_PORT}/api/iletisim")"
  if [ "$RL_CODE" = "429" ]; then
    GOT_429=1
    break
  fi
done
if [ "$GOT_429" != "1" ]; then
  echo "FATAL: Expected HTTP 429 from Nginx edge rate-limit (/api/iletisim)" >&2
  exit 1
fi

echo "[6/6] Verifying graceful SIGTERM shutdown (tini -> gracefulShutdown.js -> ExitCode 0)..."
docker stop -t 15 "$APP_CONTAINER" >/dev/null
APP_EXIT_CODE="$(docker inspect -f '{{.State.ExitCode}}' "$APP_CONTAINER" | tr -d '[:space:]')"
if [ "$APP_EXIT_CODE" != "0" ]; then
  echo "FATAL: Expected $APP_CONTAINER ExitCode=0, got '$APP_EXIT_CODE'" >&2
  exit 1
fi

echo "[PASS] Container, Compose, Nginx security headers, HTTP 429 & SIGTERM exit 0 verified."
