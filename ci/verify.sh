#!/usr/bin/env bash
# Portable checks for the root project and every generated profile.
set -euo pipefail
bun run compile
git diff --exit-code HEAD -- src/generated.ts
bun run doctor --compiler
bun run verify
bun run report
bun run test:contracts
bun run bench
bun run test:dev
bun run test:browser
