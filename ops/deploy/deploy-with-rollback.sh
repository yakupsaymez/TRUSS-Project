#!/usr/bin/env bash
# TRUSS V3.1-OPS (OPS-P2) — Health-Gated Container Deploy & Auto-Rollback State Machine
# DIKIS-1 guarantee: 000..014 schema lock enables instant 0-DDL-diff rollback across v3.1+ images.

set -euo pipefail

TARGET_IMAGE_TAG="${1:-${TARGET_IMAGE_TAG:-}}"
if [[ -z "${TARGET_IMAGE_TAG}" ]]; then
  echo "[deploy] ERROR: TARGET_IMAGE_TAG argument or environment variable is required." >&2
  exit 2
fi
if [[ ! "${TARGET_IMAGE_TAG}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "[deploy] ERROR: Invalid TARGET_IMAGE_TAG format: '${TARGET_IMAGE_TAG}'" >&2
  exit 2
fi

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
COMPOSE_CMD="${COMPOSE_CMD:-docker compose -f ${COMPOSE_FILE}}"
STATE_DIR="${STATE_DIR:-$(pwd)}"
STATE_FILE="${STATE_DIR}/.last_good_image_tag"
ROLLBACK_FALLBACK_TAG="${ROLLBACK_FALLBACK_TAG:-v3.1.1}"
BLACKBOX_DIR="${BLACKBOX_DIR:-/tmp/truss-deploy-blackbox}"
HEALTH_PORT="${HEALTH_PORT:-8080}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:${HEALTH_PORT}/api/health}"
CURL_HEALTH_CMD="${CURL_HEALTH_CMD:-curl -fsS --max-time 5}"
MAX_HEALTH_ATTEMPTS="${MAX_HEALTH_ATTEMPTS:-20}"
HEALTH_SLEEP_SECONDS="${HEALTH_SLEEP_SECONDS:-3}"

read -r -a COMPOSE_ARR <<< "${COMPOSE_CMD}"
read -r -a CURL_ARR <<< "${CURL_HEALTH_CMD}"

log() {
  printf '[truss-deploy %s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

run_compose() {
  IMAGE_TAG="${CURRENT_ACTIVE_TAG}" "${COMPOSE_ARR[@]}" "$@"
}

write_state_tag() {
  local tag="$1"
  mkdir -p "${STATE_DIR}"
  printf '%s\n' "${tag}" > "${STATE_FILE}.tmp"
  mv -f "${STATE_FILE}.tmp" "${STATE_FILE}"
}

resolve_previous_tag() {
  if [[ -s "${STATE_FILE}" ]]; then
    local saved
    saved="$(head -n 1 "${STATE_FILE}" | tr -d '[:space:]')"
    if [[ -n "${saved}" ]]; then
      printf '%s' "${saved}"
      return 0
    fi
  fi
  if command -v docker >/dev/null 2>&1 && [[ "${COMPOSE_CMD}" == docker* ]]; then
    local running_tag
    running_tag="$(docker ps --filter 'label=com.docker.compose.service=truss-app' --format '{{.Image}}' 2>/dev/null | sed -n 's/.*://p' | head -n 1 || true)"
    if [[ -n "${running_tag}" && "${running_tag}" != "latest" ]]; then
      printf '%s' "${running_tag}"
      return 0
    fi
  fi
  printf '%s' "${ROLLBACK_FALLBACK_TAG}"
}

check_health_once() {
  local out
  if ! out="$("${CURL_ARR[@]}" "${HEALTH_URL}" 2>/dev/null)"; then
    return 1
  fi
  local trimmed
  trimmed="$(printf '%s' "${out}" | tr -d '[:space:]')"
  if [[ "${trimmed}" == "200" ]]; then
    return 0
  fi
  if [[ "${trimmed}" == "500" || "${trimmed}" == "503" || -z "${trimmed}" ]]; then
    return 1
  fi
  if printf '%s' "${out}" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"'; then
    return 0
  fi
  return 1
}

wait_for_healthy() {
  local label="$1"
  local attempt=1
  while (( attempt <= MAX_HEALTH_ATTEMPTS )); do
    if check_health_once; then
      log "Health check PASS (${label}) on attempt ${attempt}/${MAX_HEALTH_ATTEMPTS} -> ${HEALTH_URL}"
      return 0
    fi
    log "Waiting for healthy response (${label}) attempt ${attempt}/${MAX_HEALTH_ATTEMPTS}..."
    if (( attempt < MAX_HEALTH_ATTEMPTS )) && [[ "${HEALTH_SLEEP_SECONDS}" != "0" ]]; then
      sleep "${HEALTH_SLEEP_SECONDS}"
    fi
    attempt=$((attempt + 1))
  done
  return 1
}

collect_blackbox() {
  local reason="$1"
  mkdir -p "${BLACKBOX_DIR}"
  {
    printf 'timestamp=%s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
    printf 'failed_tag=%s\n' "${TARGET_IMAGE_TAG}"
    printf 'previous_tag=%s\n' "${PREVIOUS_TAG}"
    printf 'reason=%s\n' "${reason}"
    printf 'health_url=%s\n' "${HEALTH_URL}"
  } > "${BLACKBOX_DIR}/deploy-failure-meta.txt"
  run_compose ps > "${BLACKBOX_DIR}/compose-ps.txt" 2>&1 || true
  run_compose logs --no-color --tail=200 truss-app truss-migrate nginx > "${BLACKBOX_DIR}/container-logs.txt" 2>&1 || true
  log "Blackbox diagnostics captured under ${BLACKBOX_DIR}"
}

mkdir -p "${STATE_DIR}"
PREVIOUS_TAG="$(resolve_previous_tag)"
log "Starting deployment: previous=${PREVIOUS_TAG} -> target=${TARGET_IMAGE_TAG}"

CURRENT_ACTIVE_TAG="${TARGET_IMAGE_TAG}"
FAIL_REASON=""

if ! run_compose pull truss-migrate truss-app; then
  FAIL_REASON="image_pull_failed"
elif ! run_compose run --rm truss-migrate; then
  FAIL_REASON="migration_or_catalog_failed"
elif ! run_compose up -d truss-app nginx; then
  FAIL_REASON="service_up_failed"
elif ! wait_for_healthy "target:${TARGET_IMAGE_TAG}"; then
  FAIL_REASON="health_check_timeout_or_5xx"
fi

if [[ -n "${FAIL_REASON}" ]]; then
  log "ERROR: Deployment failed (${FAIL_REASON}) for ${TARGET_IMAGE_TAG}. Initiating automatic rollback to ${PREVIOUS_TAG}..."
  collect_blackbox "${FAIL_REASON}"

  CURRENT_ACTIVE_TAG="${PREVIOUS_TAG}"
  if ! run_compose up -d --no-deps truss-app; then
    log "CRITICAL: Failed to recreate truss-app with rollback tag ${PREVIOUS_TAG}"
    echo "ROLLBACK_FAILED=${PREVIOUS_TAG}"
    exit 2
  fi

  if ! wait_for_healthy "rollback:${PREVIOUS_TAG}"; then
    log "CRITICAL: Rollback container ${PREVIOUS_TAG} failed health verification!"
    echo "ROLLBACK_FAILED=${PREVIOUS_TAG}"
    exit 2
  fi

  write_state_tag "${PREVIOUS_TAG}"
  log "Rollback verified healthy on ${PREVIOUS_TAG}; exiting with status 1 so CI flags failed release."
  echo "ROLLED_BACK_TO=${PREVIOUS_TAG}"
  exit 1
fi

write_state_tag "${TARGET_IMAGE_TAG}"
log "Deployment succeeded and sealed: ${TARGET_IMAGE_TAG}"
echo "DEPLOYED_TAG=${TARGET_IMAGE_TAG}"
exit 0
