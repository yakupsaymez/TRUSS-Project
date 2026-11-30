#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MAIN_RULESET="${ROOT_DIR}/.github/rulesets/main-branch-ruleset.json"
TAGS_RULESET="${ROOT_DIR}/.github/rulesets/version-tags-ruleset.json"
CODEOWNERS_FILE="${ROOT_DIR}/.github/CODEOWNERS"

MODE="${1:---dry-run}"

validate_offline() {
  if [ ! -f "$CODEOWNERS_FILE" ]; then
    echo "[ops-github-rulesets] FAIL: Missing .github/CODEOWNERS" >&2
    exit 1
  fi
  node - "$MAIN_RULESET" "$TAGS_RULESET" "$CODEOWNERS_FILE" <<'NODE'
const fs = require('node:fs');
const assert = require('node:assert/strict');

const [mainPath, tagsPath, ownersPath] = process.argv.slice(2);
const mainRs = JSON.parse(fs.readFileSync(mainPath, 'utf8'));
const tagsRs = JSON.parse(fs.readFileSync(tagsPath, 'utf8'));
const owners = fs.readFileSync(ownersPath, 'utf8');

assert.match(owners, /\*\s+@yakupsaymez/, 'CODEOWNERS must assign * @yakupsaymez');

assert.equal(mainRs.target, 'branch');
assert.equal(mainRs.enforcement, 'active');
assert.ok(mainRs.conditions?.ref_name?.include?.includes('refs/heads/main'));
const mainRuleMap = new Map((mainRs.rules || []).map((r) => [r.type, r]));
for (const reqType of ['deletion', 'non_fast_forward', 'required_linear_history', 'pull_request', 'required_status_checks']) {
  assert.ok(mainRuleMap.has(reqType), `main-branch-ruleset missing rule: ${reqType}`);
}
const prParams = mainRuleMap.get('pull_request').parameters || {};
assert.equal(prParams.required_approving_review_count, 0);
assert.equal(prParams.dismiss_stale_reviews_on_push, true);

const scParams = mainRuleMap.get('required_status_checks').parameters || {};
assert.equal(scParams.strict_required_status_checks_policy, true);
const contexts = (scParams.required_status_checks || []).map((c) => c.context);
assert.ok(contexts.includes('core-and-seals'), 'missing status check core-and-seals');
assert.ok(contexts.includes('live-browser-and-stress'), 'missing status check live-browser-and-stress');

assert.equal(tagsRs.target, 'tag');
assert.equal(tagsRs.enforcement, 'active');
assert.ok(tagsRs.conditions?.ref_name?.include?.includes('refs/tags/v*'));
const tagTypes = new Set((tagsRs.rules || []).map((r) => r.type));
for (const reqTagRule of ['deletion', 'non_fast_forward', 'update']) {
  assert.ok(tagTypes.has(reqTagRule), `version-tags-ruleset missing rule: ${reqTagRule}`);
}

console.log(`[ops-github-rulesets] Offline schema verified: main=${mainRs.name} (${mainRuleMap.size} rules), tags=${tagsRs.name} (${tagTypes.size} rules)`);
NODE
}

resolve_repo() {
  if [ -n "${GH_REPO:-}" ]; then
    printf '%s\n' "$GH_REPO"
    return 0
  fi
  if ! command -v gh >/dev/null 2>&1; then
    echo "[ops-github-rulesets] FAIL: gh CLI is required for --apply / --verify" >&2
    exit 1
  fi
  gh repo view --json nameWithOwner -q .nameWithOwner
}

upsert_ruleset() {
  local repo="$1"
  local file="$2"
  local name
  name="$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).name)" "$file")"
  local existing_id
  existing_id="$(gh api "repos/${repo}/rulesets" --jq ".[] | select(.name == \"${name}\") | .id" | head -n 1 || true)"
  if [ -n "$existing_id" ]; then
    gh api --method PUT "repos/${repo}/rulesets/${existing_id}" --input "$file" >/dev/null
    echo "[ops-github-rulesets] Updated ruleset '${name}' (id=${existing_id}) on ${repo}"
  else
    gh api --method POST "repos/${repo}/rulesets" --input "$file" >/dev/null
    echo "[ops-github-rulesets] Created ruleset '${name}' on ${repo}"
  fi
}

case "$MODE" in
  --dry-run)
    validate_offline
    ;;
  --apply)
    validate_offline
    REPO="$(resolve_repo)"
    upsert_ruleset "$REPO" "$MAIN_RULESET"
    upsert_ruleset "$REPO" "$TAGS_RULESET"
    if gh api --method PATCH "repos/${REPO}" \
      -f 'security_and_analysis[secret_scanning][status]=enabled' \
      -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled' >/dev/null 2>&1; then
      echo "[ops-github-rulesets] Enabled secret_scanning & secret_scanning_push_protection on ${REPO}"
    else
      echo "[ops-github-rulesets] WARN: secret_scanning API not available for current repository tier/visibility on ${REPO}" >&2
    fi
    ;;
  --verify)
    validate_offline
    REPO="$(resolve_repo)"
    LIVE_JSON="$(gh api "repos/${REPO}/rulesets")"
    node - "$LIVE_JSON" <<'NODE'
const assert = require('node:assert/strict');
const list = JSON.parse(process.argv[2] || '[]');
for (const expected of ['truss-main-branch-protection', 'truss-immutable-version-tags']) {
  const found = list.find((r) => r.name === expected && r.enforcement === 'active');
  assert.ok(found, `Active ruleset missing on GitHub: ${expected}`);
}
console.log('[ops-github-rulesets] Live GitHub rulesets verified: ACTIVE');
NODE
    ;;
  *)
    echo "Usage: bash scripts/ops-github-rulesets.sh [--dry-run|--apply|--verify]" >&2
    exit 2
    ;;
esac
