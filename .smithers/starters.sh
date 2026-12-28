#!/usr/bin/env bash
# Rehearse every starter as its first user. Each rehearsal has its own project
# and leaves the source checkout untouched, so they run side by side.
set -euo pipefail
: "${RUNNER_TEMP:?Use ci/run.sh for a disposable workspace}"

# Validate each emitted graph with only its own tracked inputs and lockfiles.
check_graph() {
  git init -q
  git add .
  git -c user.name=CI -c user.email=ci@example.invalid commit -qm "Generated snapshot"
  bun run tools:install
  node .smithers/ci.ts graph
}

full() {
  cd "$RUNNER_TEMP/tevm-example"
  bun install --frozen-lockfile
  bun run doctor --json
  bun run verify
  bun run tools:install
  local name="SmokeTest$(date +%s)"
  bun run factory:contract "$name" --dry-run
  bun run factory:contract "$name"
  bun run compile
  bun run verify
  bun run test:browser
}

app() {
  bun run factory:review "$RUNNER_TEMP/standalone"
  cd "$RUNNER_TEMP/standalone"
  bun install --frozen-lockfile
  bun run doctor --json
  bun run verify
  check_graph
}

minimal() {
  # Rehearse a developer who has started the generated app once
  # and now wants to use the factory for the first time, on the current Bun.
  test -x "$RUNNER_TEMP/current/bun"
  export PATH="$RUNNER_TEMP/current:$PATH"
  echo "Bun $(bun -v)"
  cd "$RUNNER_TEMP/nested"
  bun install --frozen-lockfile
  bun run bootstrap "$RUNNER_TEMP/single" --profile minimal
  bun run factory:review "$RUNNER_TEMP/single"
  cd "$RUNNER_TEMP/single"
  bun run demo
  bun run test:browser
  cp src/generated.ts "$RUNNER_TEMP/counter.ts"
  bun run compile
  cmp "$RUNNER_TEMP/counter.ts" src/generated.ts
  bun run test:contracts
  # An app can replace these guides with its own.
  rm -r docs
  bun run test:contracts
  check_graph
}

ballot() {
  # Bootstrap installs tools in the checkout it starts from. Give it its own.
  cd "$RUNNER_TEMP/catalog"
  bun run bootstrap "$RUNNER_TEMP/civic" --addon ballot
  bun run factory:review "$RUNNER_TEMP/civic"
  cd "$RUNNER_TEMP/civic"
  cp src/generated.ts "$RUNNER_TEMP/ballot.ts"
  bun run compile
  cmp "$RUNNER_TEMP/ballot.ts" src/generated.ts
  bun test/ballot.ts
  check_graph
}

if [[ $# -gt 0 ]]; then "$1"; exit; fi

# These read the source checkout, so finish them before any rehearsal starts.
bun run create "$RUNNER_TEMP/tevm-example"
bun run create "$RUNNER_TEMP/standalone" --profile app
bun run create "$RUNNER_TEMP/nested"
bun run create "$RUNNER_TEMP/catalog"
bun run bootstrap "$RUNNER_TEMP/single" --profile minimal --dry-run

# A separate shell per rehearsal keeps `set -e` in force.
names=(full app minimal ballot) lanes=()
for name in "${names[@]}"; do
  (
    SECONDS=0 status=0
    bash "$0" "$name" > "$RUNNER_TEMP/$name.log" 2>&1 || status=$?
    echo "[starters] $name: exit $status after ${SECONDS}s" > "$RUNNER_TEMP/$name.result"
    exit "$status"
  ) &
  lanes+=($!)
done
failed=()
for i in "${!lanes[@]}"; do
  wait "${lanes[$i]}" || failed+=("${names[$i]}")
  # Print one log at a time, so two rehearsals never mix.
  cat "$RUNNER_TEMP/${names[$i]}.result" "$RUNNER_TEMP/${names[$i]}.log"
done
if [[ ${#failed[@]} -gt 0 ]]; then echo "Starter rehearsal failed: ${failed[*]}" >&2; exit 1; fi
