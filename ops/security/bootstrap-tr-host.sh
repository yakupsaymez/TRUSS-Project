#!/usr/bin/env bash
# TRUSS V3.4-OPS (EVRE 7 / GL-P1) — Ubuntu 24.04 LTS TR Sovereign Host Bootstrap & Hardener
# Default mode is --dry-run (safe read-only plan on macOS & Linux workstations; exit 0).

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MODE="${1:---dry-run}"
SSH_PORT="${SSH_PORT:-22}"
TRUSS_UID="${TRUSS_UID:-1000}"
TRUSS_USER="${TRUSS_USER:-truss}"
UFW_SCRIPT="$ROOT_DIR/ops/security/ufw-origin-lock.sh"

SSHD_DROPIN="/etc/ssh/sshd_config.d/99-truss-hardening.conf"
SYSCTL_DROPIN="/etc/sysctl.d/99-truss-prod.conf"
AUTO_UPGRADES="/etc/apt/apt.conf.d/20auto-upgrades"

if ! [[ "$SSH_PORT" =~ ^[0-9]+$ ]] || [[ "$SSH_PORT" -lt 1 ]] || [[ "$SSH_PORT" -gt 65535 ]]; then
  echo "[bootstrap-tr-host] FAIL: Invalid SSH_PORT='$SSH_PORT'" >&2
  exit 1
fi
[[ -f "$UFW_SCRIPT" ]] || { echo "[bootstrap-tr-host] FAIL: Missing $UFW_SCRIPT" >&2; exit 1; }

case "$MODE" in
  --dry-run)
    echo "# [bootstrap-tr-host] DRY-RUN (no host mutation) | target=Ubuntu-24.04-LTS | uid=${TRUSS_UID}"
    ;;
  --apply)
    if [[ "$(uname -s)" != "Linux" ]] || [[ "$(id -u)" -ne 0 ]]; then
      echo "[bootstrap-tr-host] FAIL: --apply requires Linux root execution" >&2
      exit 1
    fi
    if [[ -r /etc/os-release ]] && ! grep -Eqi 'ubuntu|debian' /etc/os-release; then
      echo "[bootstrap-tr-host] FAIL: Unsupported Linux distribution (Ubuntu 24.04 LTS expected)" >&2
      exit 1
    fi
    ;;
  --help|-h)
    echo "Usage: bash ops/security/bootstrap-tr-host.sh [--dry-run|--apply|--help]"
    exit 0
    ;;
  *)
    echo "Usage: bash ops/security/bootstrap-tr-host.sh [--dry-run|--apply|--help]" >&2
    exit 2
    ;;
esac

SSHD_CONTENT=$(cat <<EOF
# TRUSS GL-P1 SSH Hardening
Port ${SSH_PORT}
PasswordAuthentication no
PermitRootLogin prohibit-password
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
X11Forwarding no
MaxAuthTries 3
EOF
)

SYSCTL_CONTENT=$(cat <<'EOF'
# TRUSS GL-P1 PostgreSQL 16 & Nginx Edge Kernel Tuning
vm.swappiness=10
net.core.somaxconn=4096
net.ipv4.tcp_max_syn_backlog=4096
net.ipv4.tcp_fin_timeout=15
fs.file-max=2097152
EOF
)

AUTO_UPGRADE_CONTENT=$(cat <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
)

if [[ "$MODE" == "--dry-run" ]]; then
  echo "--- [1/5] SSH Hardening ($SSHD_DROPIN) ---"
  printf '%s\n' "$SSHD_CONTENT"
  echo "--- [2/5] Kernel Sysctl ($SYSCTL_DROPIN) ---"
  printf '%s\n' "$SYSCTL_CONTENT"
  echo "--- [3/5] Unattended Security Upgrades ($AUTO_UPGRADES) ---"
  printf '%s\n' "$AUTO_UPGRADE_CONTENT"
  echo "--- [4/5] Non-Root UID ${TRUSS_UID} (${TRUSS_USER}) & Secret Directories ---"
  echo "ensure_user uid=${TRUSS_UID} name=${TRUSS_USER}"
  echo "install -d -m 0700 /etc/truss /var/backups/truss"
  echo "install -d -m 0750 -o ${TRUSS_UID} -g ${TRUSS_UID} /opt/truss"
  echo "--- [5/5] UFW WAF Origin Lock Delegation ---"
  SSH_PORT="$SSH_PORT" bash "$UFW_SCRIPT" --dry-run
  echo "# [bootstrap-tr-host] BOOTSTRAP_TR_HOST_DRY_RUN_OK"
  exit 0
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends unattended-upgrades ca-certificates curl gnupg ufw

if ! id -u "$TRUSS_USER" >/dev/null 2>&1; then
  if getent passwd "$TRUSS_UID" >/dev/null 2>&1; then
    TRUSS_USER="$(getent passwd "$TRUSS_UID" | cut -d: -f1)"
  else
    groupadd -g "$TRUSS_UID" "$TRUSS_USER"
    useradd -m -u "$TRUSS_UID" -g "$TRUSS_UID" -s /bin/bash "$TRUSS_USER"
  fi
fi

install -d -m 0700 /etc/truss /var/backups/truss
install -d -m 0750 -o "$TRUSS_UID" -g "$TRUSS_UID" /opt/truss

mkdir -p /etc/ssh/sshd_config.d /etc/sysctl.d /etc/apt/apt.conf.d
printf '%s\n' "$SSHD_CONTENT" > "$SSHD_DROPIN"
chmod 0644 "$SSHD_DROPIN"
sshd -t
systemctl reload ssh || systemctl reload sshd

printf '%s\n' "$SYSCTL_CONTENT" > "$SYSCTL_DROPIN"
chmod 0644 "$SYSCTL_DROPIN"
sysctl --system >/dev/null

printf '%s\n' "$AUTO_UPGRADE_CONTENT" > "$AUTO_UPGRADES"
chmod 0644 "$AUTO_UPGRADES"
systemctl enable --now unattended-upgrades

SSH_PORT="$SSH_PORT" bash "$UFW_SCRIPT" --apply
echo "# [bootstrap-tr-host] BOOTSTRAP_TR_HOST_APPLIED_OK"
