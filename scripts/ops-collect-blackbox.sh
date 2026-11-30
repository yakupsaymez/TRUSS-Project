#!/usr/bin/env bash
set -uo pipefail

OUT_DIR="${BLACKBOX_DIR:-/tmp/truss-blackbox}"
LOG_SRC_DIR="${CI_LOG_DIR:-/tmp/truss-ci-logs}"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/logs" "$OUT_DIR/cdp" "$OUT_DIR/pg"

{
  echo "timestamp_utc=$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  echo "workflow=${GITHUB_WORKFLOW:-local}"
  echo "run_id=${GITHUB_RUN_ID:-local}"
  echo "sha=${GITHUB_SHA:-$(git rev-parse --short HEAD 2>/dev/null || echo unknown)}"
  echo "node=$(node -v 2>/dev/null || echo unavailable)"
  echo "uname=$(uname -a)"
  echo "--- disk & shm ---"
  df -h /tmp /dev/shm 2>/dev/null || df -h /tmp 2>/dev/null || true
} > "$OUT_DIR/meta.txt"

if [ -d "$LOG_SRC_DIR" ]; then
  find "$LOG_SRC_DIR" -maxdepth 2 -type f -name '*.log' -exec cp -f {} "$OUT_DIR/logs/" \; 2>/dev/null || true
fi

find /tmp -maxdepth 2 -type f \( -name 'truss*backend*.log' -o -name 'truss-server*.log' \) \
  -size -20M -exec cp -f {} "$OUT_DIR/logs/" \; 2>/dev/null || true

find /tmp -maxdepth 3 -type f \( -name 'truss*cdp*.png' -o -name 'cdp-*.png' -o -name 'cdp-*.json' -o -name 'chrome_debug.log' \) \
  -size -15M -exec cp -f {} "$OUT_DIR/cdp/" \; 2>/dev/null || true

run_psql() {
  local sql="$1"
  if ! command -v psql >/dev/null 2>&1; then
    echo "psql client not installed"
    return 0
  fi
  if [ -n "${DATABASE_URL:-}" ]; then
    psql "$DATABASE_URL" -P pager=off -c "$sql" 2>&1 || true
  else
    PGPASSWORD="${DB_PASSWORD:-}" psql \
      -h "${DB_HOST:-127.0.0.1}" \
      -p "${DB_PORT:-5432}" \
      -U "${DB_USER:-postgres}" \
      -d "${DB_NAME:-truss_ci}" \
      -P pager=off \
      -c "$sql" 2>&1 || true
  fi
}

TABLE_COUNTS_SQL="
SELECT 'organizations' AS table_name, COUNT(*)::bigint AS rows FROM public.organizations
UNION ALL SELECT 'users', COUNT(*) FROM public.users
UNION ALL SELECT 'araclar', COUNT(*) FROM public.araclar
UNION ALL SELECT 'yakitlar', COUNT(*) FROM public.yakitlar
UNION ALL SELECT 'bakimlar', COUNT(*) FROM public.bakimlar
UNION ALL SELECT 'parca_takip', COUNT(*) FROM public.parca_takip
UNION ALL SELECT 'is_emirleri', COUNT(*) FROM public.is_emirleri
UNION ALL SELECT 'arac_sofor_atamalari', COUNT(*) FROM public.arac_sofor_atamalari
UNION ALL SELECT 'zimmet_muayeneleri', COUNT(*) FROM public.zimmet_muayeneleri
UNION ALL SELECT 'belge_kasasi', COUNT(*) FROM public.belge_kasasi
UNION ALL SELECT 'yakit_anomalileri', COUNT(*) FROM public.yakit_anomalileri
UNION ALL SELECT 'bildirim_olaylari', COUNT(*) FROM public.bildirim_olaylari
UNION ALL SELECT 'denetim_kayitlari', COUNT(*) FROM public.denetim_kayitlari
UNION ALL SELECT 'sayac_okumalari', COUNT(*) FROM public.sayac_okumalari
UNION ALL SELECT 'geri_bildirimler', COUNT(*) FROM public.geri_bildirimler
UNION ALL SELECT 'schema_migrations', COUNT(*) FROM public.schema_migrations
ORDER BY table_name;
"

ACTIVITY_SQL="
SELECT pid, usename, datname, state, wait_event_type, wait_event, state_change, LEFT(query, 240) AS query
FROM pg_stat_activity
ORDER BY pid;
"

run_psql "$TABLE_COUNTS_SQL" > "$OUT_DIR/pg/table-row-counts.txt"
run_psql "$ACTIVITY_SQL" > "$OUT_DIR/pg/pg-stat-activity.txt"

echo "[ops-collect-blackbox] Collected diagnostics under $OUT_DIR"
exit 0
