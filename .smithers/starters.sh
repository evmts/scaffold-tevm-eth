#!/usr/bin/env bash
# Each rehearsal leaves the source checkout untouched.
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
(
  bun run create "$RUNNER_TEMP/tevm-example"
  cd "$RUNNER_TEMP/tevm-example"
  bun install --frozen-lockfile
  bun run doctor --json
  bun run verify
)
(
  cd "$RUNNER_TEMP/tevm-example"
  bun run tools:install
  name="SmokeTest$(date +%s)"
  bun run factory:contract "$name" --dry-run
  bun run factory:contract "$name"
  bun run compile
  bun run verify
  bun run test:browser
)
(
  bun run create "$RUNNER_TEMP/standalone" --profile app
  bun run factory:review "$RUNNER_TEMP/standalone"
  cd "$RUNNER_TEMP/standalone"
  bun install --frozen-lockfile
  bun run doctor --json
  bun run verify
  check_graph
)
(
  bun run bootstrap "$RUNNER_TEMP/single" --profile minimal --dry-run
  # Rehearse a developer who has started the generated app once
  # and now wants to use the factory for the first time.
  bun run create "$RUNNER_TEMP/nested"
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
  check_graph
)
(
  bun run bootstrap "$RUNNER_TEMP/civic" --addon ballot
  bun run factory:review "$RUNNER_TEMP/civic"
  cd "$RUNNER_TEMP/civic"
  cp src/generated.ts "$RUNNER_TEMP/ballot.ts"
  bun run compile
  cmp "$RUNNER_TEMP/ballot.ts" src/generated.ts
  bun test/ballot.ts
  check_graph
)
