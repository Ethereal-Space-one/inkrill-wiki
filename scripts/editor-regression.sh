#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

visual_port="${EDITOR_REGRESSION_PORT:-18085}"
if ! [[ "$visual_port" =~ ^[1-9][0-9]{3,4}$ ]] || ((visual_port < 1024 || visual_port > 65435)); then
  echo 'EDITOR_REGRESSION_PORT must be a port between 1024 and 65435.' >&2
  exit 1
fi
standard_port=$((visual_port + 100))
workers="${E2E_PLAYWRIGHT_WORKERS:-2}"
if ! [[ "$workers" =~ ^[1-9][0-9]?$ ]] || ((standard_port + workers - 1 > 65535)); then
  echo 'E2E_PLAYWRIGHT_WORKERS must fit within the available port range.' >&2
  exit 1
fi
browser="${E2E_BROWSER:-chromium}"
case "$browser" in
  chromium|firefox|webkit) ;;
  *) echo 'E2E_BROWSER must be chromium, firefox or webkit.' >&2; exit 1 ;;
esac
if [ "$browser" != chromium ] && [ -n "${E2E_BROWSER_CHANNEL:-}" ]; then
  echo 'E2E_BROWSER_CHANNEL applies only to Chromium.' >&2
  exit 1
fi

worktree=clean
if [ -n "$(git status --porcelain)" ]; then worktree=dirty; fi

artifact_root="${EDITOR_REGRESSION_ARTIFACT_DIR:-$repo_root/e2e/test-results/editor-regression}"
mkdir -p "$artifact_root"
artifact_root="$(cd "$artifact_root" && pwd)"
report_dir="$(mktemp -d "$artifact_root/run.XXXXXX")"
receipt="$report_dir/candidate.txt"

finish() {
  local status=$? verdict=pass
  if ((status != 0)); then verdict=fail; fi
  printf 'verdict=%s\nfinished_utc=%s\n' "$verdict" "$(date -u +%FT%TZ)" | tee -a "$receipt"
  printf 'Editor regression reports: %s\n' "$report_dir"
}
trap finish EXIT

{
  printf 'commit=%s\ntree=%s\nworktree=%s\n' "$(git rev-parse HEAD)" "$(git rev-parse 'HEAD^{tree}')" "$worktree"
  printf 'branch=%s\n' "$(git branch --show-current)"
  printf 'started_utc=%s\n' "$(date -u +%FT%TZ)"
  printf 'browser=%s\nbrowser_channel=%s\n' "$browser" "${E2E_BROWSER_CHANNEL:-bundled}"
  printf 'visual_port=%s\nstandard_port=%s\nworkers=%s\n' "$visual_port" "$standard_port" "$workers"
} | tee "$receipt"

if [ ! -x ui/leafwiki-ui/node_modules/.bin/vitest ] || [ ! -x e2e/node_modules/.bin/playwright ]; then
  echo 'Install repository dependencies with make setup before running the editor checks.' >&2
  exit 1
fi

run_logged() {
  local log="$1"
  shift
  "$@" 2>&1 | tee "$report_dir/$log.log"
}

run_browser_suite() {
  local suite="$1" port="$2" visual="$3" filter="$4"
  local suite_dir="$report_dir/$suite"
  local playwright_status=0
  mkdir -p "$suite_dir"
  run_logged "$suite" env \
    E2E_RUN_MODE=local E2E_SKIP_UI_BUILD=1 E2E_PORT="$port" \
    E2E_BASE_URL="http://localhost:$port" E2E_PLAYWRIGHT_WORKERS="$workers" \
    E2E_ADMIN_USER=admin E2E_ADMIN_PASSWORD=admine2epassword \
    E2E_VISUAL_EDITOR="$visual" E2E_MAX_FAILURES=0 \
    E2E_PLAYWRIGHT_REPORTER=line,json,junit \
    PLAYWRIGHT_JSON_OUTPUT_FILE="$suite_dir/results.json" \
    PLAYWRIGHT_JUNIT_OUTPUT_FILE="$suite_dir/junit.xml" \
    bash e2e/run.sh "$filter" --forbid-only --retries=0 --output="$suite_dir/playwright" ||
    playwright_status=$?

  if [ ! -f "$suite_dir/results.json" ]; then
    printf '%s: no browser report (runner exit=%s)\n' "$suite" "$playwright_status" | tee -a "$receipt"
    return 1
  fi

  # Playwright exits successfully when every selected test is skipped. An
  # explicit editor lane must execute its cases before it can pass the gate.
  node - "$suite_dir/results.json" "$suite" <<'NODE' | tee -a "$receipt" || return 1
const { readFileSync } = require('node:fs');
const [file, suite] = process.argv.slice(2);
const { stats } = JSON.parse(readFileSync(file, 'utf8'));
const { expected, unexpected, flaky, skipped } = stats;
console.log(`${suite}: passed=${expected} failed=${unexpected} flaky=${flaky} skipped=${skipped}`);
if (!(expected > 0 && unexpected === 0 && flaky === 0 && skipped === 0)) process.exitCode = 1;
NODE
  return "$playwright_status"
}

status=0
if ! run_logged frontend-unit npm --prefix ui/leafwiki-ui test -- \
  --reporter=default --reporter=junit --outputFile.junit="$report_dir/frontend-unit.xml"; then
  status=1
fi

# Both lanes embed this checked-out frontend build in their isolated server.
run_logged frontend-build npm --prefix ui/leafwiki-ui run build

if ! run_browser_suite visual "$visual_port" 1 '/tests/visual-editor[^/]*\.spec\.ts$'; then
  status=1
fi
if ! run_browser_suite standard "$standard_port" 0 '/tests/(editor|assets|history)\.spec\.ts$'; then
  status=1
fi

exit "$status"
