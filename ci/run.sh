#!/usr/bin/env bash
# One disposable Linux x86-64 Cloudflare Sandbox per job. No shared caches.
set -euo pipefail
case ${1-} in scaffold|factory|graph|budget) ;; *) echo "Expected scaffold, factory, graph or budget" >&2; exit 2;; esac
test "${CFBOX:-}" = 1 || { echo "Run this entrypoint inside cfbox" >&2; exit 2; }
unset CFBOX_STORE_URL
RUNNER_TEMP=$(mktemp -d)
export RUNNER_TEMP
trap 'rm -rf "$RUNNER_TEMP"' EXIT

# Verify the npm archives before unpacking. Neither package needs install scripts.
binary() {
  local url=$1 name=$2 checksum=$3 directory=${4:-$RUNNER_TEMP}
  local archive=$RUNNER_TEMP/$name.tgz
  curl -fsS --proto '=https' --connect-timeout 10 --max-time 90 --retry 2 "$url" -o "$archive"
  test "$(openssl dgst -sha512 -binary "$archive" | openssl base64 -A)" = "$checksum" ||
    { echo "Invalid $name archive" >&2; exit 1; }
  tar -xzf "$archive" --strip-components=2 -C "$directory" "package/bin/$name"
}
binary https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-1.4.1.tgz bun \
  'ma2AO7f/0YZ1KLU7IHO0BFd41zryMbPA2hzgyIw5MWG64MVUvCfbKUc7+nQ+pLgJOIHuA9r075i0TWWlBGE+BA=='
binary https://registry.npmjs.org/node-linux-x64/-/node-linux-x64-26.15.1.tgz node \
  '82fwYN3CqtVzekJVN9X42nvUc15qwR7kfgT0+njmxH/edUbwyqicOE+8pZ0CMxFqb1lZRi6kUjpoN7JQ5fkmLQ=='
export PATH="$RUNNER_TEMP:$PATH"
test "$(node -v)" = v26.15.1
test "bun@$(bun -v)" = "$(node -p 'require("./package.json").packageManager')"
if [[ "$1" = factory ]]; then
  # People install the current Bun, not the pinned one. Rehearse a starter on it.
  mkdir "$RUNNER_TEMP/current"
  binary https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-1.5.0.tgz bun \
    'D42dKQKqEJGGJ7ECSHkF8BV2M/nTP6ZJPr1p1ph3LHo79R4WPicLRDewd9O7yLRnExExNmr033YebWE8INHAPg==' "$RUNNER_TEMP/current"
fi
if [[ "$1" != budget ]]; then
  bash ci/solc.sh
  # The Playwright image runs as root in its own ephemeral VM.
  chrome=/ms-playwright/chromium-1248/chrome-linux64/chrome
  test -x "$chrome"
  export CHROME_PATH="$RUNNER_TEMP/chrome"
  printf '#!/bin/sh\nexec "%s" --no-sandbox --disable-dev-shm-usage "$@"\n' "$chrome" > "$CHROME_PATH"
  chmod +x "$CHROME_PATH"
fi
if [[ "$1" = factory || "$1" = graph ]] && ! command -v bwrap >/dev/null; then
  apt-get -o Acquire::Retries=2 update -qq
  apt-get install -y -qq --no-install-recommends bubblewrap
fi
if [[ "$1" = factory || "$1" = graph ]]; then node --test ci/connect.test.mjs; fi
if [[ "$1" = factory && -f ci/controller.test.mjs ]]; then node --test ci/controller.test.mjs ci/deploy.test.mjs; fi
if [[ "$1" = factory && -f creator/pack.ts ]]; then
  bun creator/pack.ts "$RUNNER_TEMP/npm"
  bun creator/smoke.ts "$RUNNER_TEMP/npm/"*.tgz --full
fi
bun install --frozen-lockfile
bun run tools:install
node .smithers/ci.ts "$1"
