#!/usr/bin/env sh
# TRUSS V3.1-OPS (OPS-P2) — Verified PostgreSQL 16 Custom-Format Backup Service
# DAY-2 OPS #3: Runs inside postgres:16-alpine for exact PG16 server/pg_dump parity.

set -eu

MODE="${1:---once}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
BACKUP_INTERVAL_SECONDS="${BACKUP_INTERVAL_SECONDS:-86400}"
BACKUP_S3_URI="${BACKUP_S3_URI:-}"
EXPECTED_PG_MAJOR="${EXPECTED_PG_MAJOR:-16}"
PG_DUMP_BIN="${PG_DUMP_BIN:-pg_dump}"
PG_RESTORE_BIN="${PG_RESTORE_BIN:-pg_restore}"
AWS_CLI_BIN="${AWS_CLI_BIN:-aws}"

export PGHOST="${PGHOST:-postgres}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-${POSTGRES_USER:-truss_prod}}"
export PGPASSWORD="${PGPASSWORD:-${POSTGRES_PASSWORD:-}}"
export PGDATABASE="${PGDATABASE:-${POSTGRES_DB:-truss_prod}}"

log() {
  printf '[pg-backup %s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

compute_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" > "$2"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" > "$2"
  else
    log "FATAL: Neither sha256sum nor shasum found"
    return 1
  fi
}

verify_pg_major() {
  ver_out="$("${PG_DUMP_BIN}" --version 2>&1 || true)"
  major="$(printf '%s' "${ver_out}" | sed -n 's/.* \([0-9][0-9]*\)\..*/\1/p' | head -n 1)"
  if [ -n "${EXPECTED_PG_MAJOR}" ] && [ "${major}" != "${EXPECTED_PG_MAJOR}" ]; then
    log "FATAL: pg_dump major version mismatch (got='${major:-unknown}', expected='${EXPECTED_PG_MAJOR}'): ${ver_out}"
    return 1
  fi
}

run_single_backup() {
  verify_pg_major
  mkdir -p "${BACKUP_DIR}"

  ts="$(date -u +'%Y%m%dT%H%M%SZ')"
  final_file="${BACKUP_DIR}/truss_${PGDATABASE}_${ts}.dump"
  tmp_file="${final_file}.tmp"
  sha_file="${final_file}.sha256"

  rm -f "${tmp_file}"
  log "Starting custom-format pg_dump -> ${final_file}"

  if [ -n "${DATABASE_URL:-}" ]; then
    "${PG_DUMP_BIN}" --format=custom --no-owner --no-acl --file="${tmp_file}" "${DATABASE_URL}"
  else
    "${PG_DUMP_BIN}" --format=custom --no-owner --no-acl --file="${tmp_file}"
  fi

  if [ ! -s "${tmp_file}" ]; then
    rm -f "${tmp_file}"
    log "FATAL: pg_dump produced empty archive"
    return 1
  fi

  toc_lines="$("${PG_RESTORE_BIN}" --list "${tmp_file}" | grep -cv '^[[:space:]]*;' || true)"
  if [ "${toc_lines}" -lt 1 ]; then
    rm -f "${tmp_file}"
    log "FATAL: pg_restore --list verification failed (0 archive entries)"
    return 1
  fi

  mv -f "${tmp_file}" "${final_file}"
  compute_sha256 "${final_file}" "${sha_file}"
  log "Verified archive (${toc_lines} TOC entries) & checksum: ${sha_file}"

  find "${BACKUP_DIR}" -maxdepth 1 -type f \
    \( -name 'truss_*.dump' -o -name 'truss_*.dump.sha256' \) \
    -mtime +"${BACKUP_KEEP_DAYS}" -delete

  if [ -n "${BACKUP_S3_URI}" ]; then
    s3_base="${BACKUP_S3_URI%/}"
    if ! command -v "${AWS_CLI_BIN}" >/dev/null 2>&1; then
      log "FATAL: BACKUP_S3_URI is set (${s3_base}) but '${AWS_CLI_BIN}' CLI is missing"
      return 1
    fi
    "${AWS_CLI_BIN}" s3 cp "${final_file}" "${s3_base}/$(basename "${final_file}")"
    "${AWS_CLI_BIN}" s3 cp "${sha_file}" "${s3_base}/$(basename "${sha_file}")"
    log "Uploaded backup + sha256 to ${s3_base}/"
  fi
}

case "${MODE}" in
  --once)
    run_single_backup
    ;;
  --daemon)
    log "Entering daily backup loop (interval=${BACKUP_INTERVAL_SECONDS}s, keep=${BACKUP_KEEP_DAYS}d)"
    trap 'log "Received termination signal, exiting backup daemon."; exit 0' INT TERM
    while :; do
      run_single_backup
      sleep "${BACKUP_INTERVAL_SECONDS}" &
      wait $!
    done
    ;;
  *)
    log "Usage: $0 [--once|--daemon]"
    exit 2
    ;;
esac
