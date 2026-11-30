#!/usr/bin/env bash
set -euo pipefail

SELF_PATH="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

resolve_real_chrome() {
  local candidates=()
  [ -n "${REAL_CHROME_BIN:-}" ] && candidates+=("${REAL_CHROME_BIN}")
  candidates+=(
    "/usr/bin/google-chrome-stable" "/usr/bin/google-chrome"
    "/usr/bin/chromium-browser" "/usr/bin/chromium"
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    "/Applications/Chromium.app/Contents/MacOS/Chromium"
  )
  for bin_name in google-chrome-stable google-chrome chromium-browser chromium; do
    command -v "$bin_name" >/dev/null 2>&1 && candidates+=("$(command -v "$bin_name")")
  done
  for pw_root in "${HOME}/Library/Caches/ms-playwright" "${HOME}/.cache/ms-playwright"; do
    [ -d "$pw_root" ] || continue
    for dir in $(ls -1r "$pw_root" 2>/dev/null || true); do
      candidates+=(
        "${pw_root}/${dir}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
        "${pw_root}/${dir}/chrome-mac/Chromium.app/Contents/MacOS/Chromium"
        "${pw_root}/${dir}/chrome-linux/chrome"
        "${pw_root}/${dir}/chrome-headless-shell-mac-arm64/chrome-headless-shell"
        "${pw_root}/${dir}/chrome-linux/headless_shell"
      )
    done
  done
  for cand in "${candidates[@]}"; do
    if [ -n "$cand" ] && [ -x "$cand" ] && [ "$cand" != "$SELF_PATH" ]; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

if [ "${1:-}" = "--print-resolved-bin" ]; then
  resolve_real_chrome
  exit 0
fi

CHROME_EXEC="$(resolve_real_chrome || true)"
if [ -z "$CHROME_EXEC" ]; then
  echo "[ops-ci-chrome-wrapper] ERROR: Real Chrome/Chromium binary not found." >&2
  exit 127
fi

FILTERED_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) FILTERED_ARGS+=("--user-data-dir=$(mktemp -d "${TMPDIR:-/tmp}/truss-chrome-prof.XXXXXX")") ;;
    *) FILTERED_ARGS+=("$arg") ;;
  esac
done

exec "$CHROME_EXEC" \
  --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader \
  --ignore-gpu-blocklist --no-sandbox --disable-setuid-sandbox --disable-dev-shm-usage \
  ${FILTERED_ARGS[@]+"${FILTERED_ARGS[@]}"}
