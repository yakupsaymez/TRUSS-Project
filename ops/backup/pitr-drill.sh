#!/usr/bin/env bash
# TRUSS V3.4-OPS (EVRE 7 / GL-P1) — Executable PostgreSQL 16 Second-Precision PITR Drill
# Modes: --verify-config (default safe check), --run-local-docker-drill, --help

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MODE="${1:---verify-config}"
PG_DRILL_IMAGE="${PG_DRILL_IMAGE:-postgres:16-alpine}"
SCHEMA_SQL="$ROOT_DIR/Backend/database.sql"
PGBACKREST_CONF="$ROOT_DIR/ops/backup/pgbackrest.conf.example"
PROD_COMPOSE="$ROOT_DIR/docker-compose.prod.yml"
DRILL_TMP_DIR=""
DRILL_CTR_NAME=""

cleanup_drill() {
  [[ -n "${DRILL_CTR_NAME:-}" ]] && docker rm -f "$DRILL_CTR_NAME" >/dev/null 2>&1 || true
  [[ -n "${DRILL_TMP_DIR:-}" ]] && rm -rf "$DRILL_TMP_DIR" >/dev/null 2>&1 || true
}

log() {
  printf '[pitr-drill %s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

verify_static_config() {
  [[ -f "$SCHEMA_SQL" ]] || { echo "[pitr-drill] FAIL: Missing $SCHEMA_SQL" >&2; exit 1; }
  [[ -f "$PGBACKREST_CONF" ]] || { echo "[pitr-drill] FAIL: Missing $PGBACKREST_CONF" >&2; exit 1; }
  [[ -f "$PROD_COMPOSE" ]] || { echo "[pitr-drill] FAIL: Missing $PROD_COMPOSE" >&2; exit 1; }

  local tbl_count
  tbl_count="$(grep -Ec '^CREATE TABLE (IF NOT EXISTS )?(public\.)?[a-z_]+' "$SCHEMA_SQL" || true)"
  if [[ "$tbl_count" -ne 21 ]]; then
    echo "[pitr-drill] FAIL: Expected 21 canonical tables in Backend/database.sql, found $tbl_count" >&2
    exit 1
  fi

  for tok in "repo1-type=s3" "repo1-cipher-type=aes-256-cbc" "archive-async=y" "--type=time" "--target-action=promote"; do
    grep -Fq -- "$tok" "$PGBACKREST_CONF" || { echo "[pitr-drill] FAIL: Missing '$tok' in pgbackrest.conf.example" >&2; exit 1; }
  done
  for tok in "postgres:16-alpine" "wal_level=replica"; do
    grep -Fq -- "$tok" "$PROD_COMPOSE" || { echo "[pitr-drill] FAIL: Missing '$tok' in docker-compose.prod.yml" >&2; exit 1; }
  done

  log "PITR_CONFIG_VERIFIED_OK | tables=${tbl_count} | image=${PG_DRILL_IMAGE}"
}

run_docker_pitr_drill() {
  verify_static_config
  command -v docker >/dev/null 2>&1 || { echo "[pitr-drill] FAIL: docker CLI not found" >&2; exit 1; }
  docker info >/dev/null 2>&1 || { echo "[pitr-drill] FAIL: docker daemon is not reachable" >&2; exit 1; }

  DRILL_TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/truss-pitr-drill.XXXXXX")"
  DRILL_CTR_NAME="truss-pitr-pg16-$$"
  local ctr_name="$DRILL_CTR_NAME"
  trap cleanup_drill EXIT INT TERM

  log "1/4 Booting isolated $PG_DRILL_IMAGE with continuous WAL archiving..."
  docker run -d --name "$ctr_name" \
    -e POSTGRES_USER=postgres \
    -e POSTGRES_PASSWORD=truss_pitr_drill_pw \
    -e POSTGRES_DB=truss_pitr \
    -e TZ=Europe/Istanbul \
    --entrypoint sh \
    "$PG_DRILL_IMAGE" -ec "
      mkdir -p /var/lib/postgresql/wal_archive /var/lib/postgresql/basebackup &&
      chown -R postgres:postgres /var/lib/postgresql &&
      exec docker-entrypoint.sh postgres \
        -c wal_level=replica \
        -c archive_mode=on \
        -c 'archive_command=cp %p /var/lib/postgresql/wal_archive/%f' \
        -c max_wal_senders=5 \
        -c wal_keep_size=64MB
    " >/dev/null

  local ready=0
  for _ in $(seq 1 30); do
    if [[ "$(docker exec -u postgres "$ctr_name" psql -h 127.0.0.1 -U postgres -d truss_pitr -Atqc "SHOW archive_mode;" 2>/dev/null | tr -d '[:space:]' || true)" == "on" ]]; then
      ready=1
      break
    fi
    sleep 1
  done
  [[ "$ready" -eq 1 ]] || { echo "[pitr-drill] FAIL: Primary PG16 container did not become ready" >&2; exit 1; }

  docker cp "$SCHEMA_SQL" "$ctr_name:/tmp/database.sql"
  docker exec -u postgres "$ctr_name" psql -v ON_ERROR_STOP=1 -q -U postgres -d truss_pitr -f /tmp/database.sql
  docker exec -u postgres "$ctr_name" psql -v ON_ERROR_STOP=1 -q -U postgres -d truss_pitr -c "
    INSERT INTO organizations (unvan, vergi_no, plan_tipi, aktif) VALUES ('PITR Tatbikat Lojistik A.S.', '9100200301', 'ENTERPRISE', TRUE);
    INSERT INTO araclar (org_id, plaka, kategori, marka, model, yil, sayac_tipi, guncel_km) VALUES (1, '34 PTR 001', 'Cekici', 'Volvo', 'FH 500', 2024, 'KM', 125000);
  "

  log "2/4 Taking pg_basebackup, writing golden row & sealing RECOVERY_TARGET_TIME..."
  docker exec -u postgres "$ctr_name" pg_basebackup -U postgres -D /var/lib/postgresql/basebackup -Fp -Xs -c fast
  docker exec -u postgres "$ctr_name" psql -v ON_ERROR_STOP=1 -q -U postgres -d truss_pitr -c "
    INSERT INTO araclar (org_id, plaka, kategori, marka, model, yil, sayac_tipi, guncel_km) VALUES (1, '06 ALTIN 999', 'Cekici', 'Mercedes-Benz', 'Actros PITR Gold', 2026, 'KM', 77777);
  "
  local recovery_target_time
  recovery_target_time="$(docker exec -u postgres "$ctr_name" psql -At -U postgres -d truss_pitr -c "SELECT to_char(clock_timestamp(), 'YYYY-MM-DD HH24:MI:SS.US OF');" | tr -d '\r')"
  docker exec -u postgres "$ctr_name" psql -v ON_ERROR_STOP=1 -q -U postgres -d truss_pitr -c "SELECT pg_switch_wal();" >/dev/null

  log "3/4 Simulating catastrophic post-target DELETE & archiving destructive WAL..."
  sleep 1
  docker exec -u postgres "$ctr_name" psql -v ON_ERROR_STOP=1 -q -U postgres -d truss_pitr -c "DELETE FROM araclar;"
  local post_del_cnt
  post_del_cnt="$(docker exec -u postgres "$ctr_name" psql -At -U postgres -d truss_pitr -c "SELECT COUNT(*)::int FROM araclar;" | tr -d '[:space:]')"
  [[ "$post_del_cnt" == "0" ]] || { echo "[pitr-drill] FAIL: Expected 0 vehicles after disaster, got $post_del_cnt" >&2; exit 1; }
  docker exec -u postgres "$ctr_name" psql -v ON_ERROR_STOP=1 -q -U postgres -d truss_pitr -c "SELECT pg_switch_wal();" >/dev/null

  for _ in $(seq 1 25); do
    local pending wal_files
    pending="$(docker exec -u postgres "$ctr_name" sh -ec "find /var/lib/postgresql/data/pg_wal/archive_status -name '*.ready' | wc -l" | tr -d '[:space:]')"
    wal_files="$(docker exec -u postgres "$ctr_name" sh -ec "ls -1 /var/lib/postgresql/wal_archive | wc -l" | tr -d '[:space:]')"
    [[ "$pending" == "0" && "$wal_files" -ge 2 ]] && break
    sleep 0.2
  done

  log "4/4 Restoring basebackup + WAL replay to target='$recovery_target_time'..."
  docker exec -u postgres "$ctr_name" sh -ec "
    cp -a /var/lib/postgresql/basebackup /var/lib/postgresql/recovery_data
    chmod 700 /var/lib/postgresql/recovery_data
    rm -f /var/lib/postgresql/recovery_data/standby.signal
    touch /var/lib/postgresql/recovery_data/recovery.signal
    cat >> /var/lib/postgresql/recovery_data/postgresql.auto.conf <<EOF
archive_mode = 'off'
restore_command = 'cp /var/lib/postgresql/wal_archive/%f %p'
recovery_target_time = '${recovery_target_time}'
recovery_target_action = 'promote'
EOF
    pg_ctl -D /var/lib/postgresql/recovery_data -o '-p 5433' -l /var/lib/postgresql/recovery.log -w start
  "

  local promoted=0
  for _ in $(seq 1 30); do
    local in_rec
    in_rec="$(docker exec -u postgres "$ctr_name" psql -p 5433 -At -U postgres -d truss_pitr -c "SELECT pg_is_in_recovery();" 2>/dev/null | tr -d '[:space:]' || true)"
    if [[ "$in_rec" == "f" ]]; then
      promoted=1
      break
    fi
    sleep 0.5
  done
  [[ "$promoted" -eq 1 ]] || { docker exec "$ctr_name" cat /var/lib/postgresql/recovery.log >&2 || true; echo "[pitr-drill] FAIL: Recovery instance did not promote" >&2; exit 1; }

  local rec_tables rec_total rec_gold
  rec_tables="$(docker exec -u postgres "$ctr_name" psql -p 5433 -At -U postgres -d truss_pitr -c "SELECT COUNT(*)::int FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';" | tr -d '[:space:]')"
  rec_total="$(docker exec -u postgres "$ctr_name" psql -p 5433 -At -U postgres -d truss_pitr -c "SELECT COUNT(*)::int FROM araclar;" | tr -d '[:space:]')"
  rec_gold="$(docker exec -u postgres "$ctr_name" psql -p 5433 -At -U postgres -d truss_pitr -c "SELECT COALESCE(MAX(guncel_km),0)::int FROM araclar WHERE plaka='06 ALTIN 999';" | tr -d '[:space:]')"
  docker exec -u postgres "$ctr_name" pg_ctl -D /var/lib/postgresql/recovery_data -m fast stop >/dev/null

  if [[ "$rec_tables" != "21" || "$rec_total" != "2" || "$rec_gold" != "77777" ]]; then
    echo "[pitr-drill] FAIL: PITR parity mismatch (tables=$rec_tables, vehicles=$rec_total, gold_km=$rec_gold)" >&2
    exit 1
  fi

  log "PITR_DRILL_OK | target=${recovery_target_time} | tables=${rec_tables} | vehicles=${rec_total} | gold_km=${rec_gold}"
}

case "$MODE" in
  --verify-config) verify_static_config ;;
  --run-local-docker-drill) run_docker_pitr_drill ;;
  --help|-h)
    echo "Usage: bash ops/backup/pitr-drill.sh [--verify-config|--run-local-docker-drill|--help]"
    ;;
  *)
    echo "Usage: bash ops/backup/pitr-drill.sh [--verify-config|--run-local-docker-drill|--help]" >&2
    exit 2
    ;;
esac
