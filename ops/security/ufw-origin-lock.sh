#!/usr/bin/env bash
# TRUSS V3.1-OPS (OPS-P3 / DIS-KALKAN-3) — UFW Origin IP Lock
# Default mode is --dry-run (prints rules & exits 0; safe on macOS/dev workstations).

set -euo pipefail

MODE="${1:---dry-run}"
SSH_PORT="${SSH_PORT:-22}"
WAF_CIDR_FILE="${WAF_CIDR_FILE:-}"

DEFAULT_WAF_CIDRS=(
  "173.245.48.0/20" "103.21.244.0/22" "103.22.200.0/22" "103.31.4.0/22"
  "141.101.64.0/18" "108.162.192.0/18" "190.93.240.0/20" "188.114.96.0/20"
  "197.234.240.0/22" "198.41.128.0/17" "162.158.0.0/15" "104.16.0.0/13"
  "104.24.0.0/14" "172.64.0.0/13" "131.0.72.0/22"
  "2400:cb00::/32" "2606:4700::/32" "2803:f800::/32" "2405:b500::/32"
  "2405:8100::/32" "2a06:98c0::/29" "2c0f:f248::/32"
)

if ! [[ "$SSH_PORT" =~ ^[0-9]+$ ]] || [ "$SSH_PORT" -lt 1 ] || [ "$SSH_PORT" -gt 65535 ]; then
  echo "[ufw-origin-lock] FAIL: Invalid SSH_PORT='$SSH_PORT'" >&2
  exit 1
fi

CIDRS=()
if [ -n "$WAF_CIDR_FILE" ]; then
  [ -r "$WAF_CIDR_FILE" ] || { echo "[ufw-origin-lock] FAIL: Unreadable WAF_CIDR_FILE=$WAF_CIDR_FILE" >&2; exit 1; }
  while IFS= read -r line || [ -n "$line" ]; do
    trimmed="$(printf '%s' "$line" | sed 's/#.*$//' | tr -d '[:space:]')"
    [ -n "$trimmed" ] && CIDRS+=("$trimmed")
  done < "$WAF_CIDR_FILE"
else
  CIDRS=("${DEFAULT_WAF_CIDRS[@]}")
fi

[ "${#CIDRS[@]}" -gt 0 ] || { echo "[ufw-origin-lock] FAIL: Empty WAF CIDR allowlist" >&2; exit 1; }

run_rule() {
  if [ "$MODE" = "--apply" ]; then ufw "$@"; else printf 'ufw %s\n' "$*"; fi
}

case "$MODE" in
  --dry-run)
    echo "# [ufw-origin-lock] DRY-RUN (no host firewall mutation) | SSH_PORT=${SSH_PORT} | WAF_CIDRS=${#CIDRS[@]}"
    ;;
  --apply)
    if [ "$(uname -s)" != "Linux" ] || [ "$(id -u)" -ne 0 ]; then
      echo "[ufw-origin-lock] FAIL: --apply requires Linux root execution" >&2
      exit 1
    fi
    command -v ufw >/dev/null 2>&1 || { echo "[ufw-origin-lock] FAIL: ufw binary not found" >&2; exit 1; }
    ;;
  *)
    echo "Usage: bash ops/security/ufw-origin-lock.sh [--dry-run|--apply]" >&2
    exit 2
    ;;
esac

run_rule default deny incoming
run_rule default allow outgoing
run_rule allow "${SSH_PORT}/tcp" comment "TRUSS SSH lockout guard"
run_rule deny 80/tcp comment "Block unencrypted HTTP bypass"
run_rule deny 3000/tcp comment "Block direct Express container port"
run_rule deny 5432/tcp comment "Block external PostgreSQL 16 port"

for cidr in "${CIDRS[@]}"; do
  run_rule allow proto tcp from "$cidr" to any port 443 comment "TRUSS WAF Origin Lock"
done

if [ "$MODE" = "--apply" ]; then
  ufw --force enable
  ufw status verbose
else
  echo "# [ufw-origin-lock] DRY-RUN OK (exit 0)"
fi
