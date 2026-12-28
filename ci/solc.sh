#!/usr/bin/env bash
# Only promote an executable after checking its full published digest.
set -euo pipefail
file=solc-linux-amd64-v0.8.30+commit.73712a01
candidate=$(mktemp "$RUNNER_TEMP/solc.XXXXXXXX")
trap 'rm -f "$candidate"' EXIT
verified=false
for base in https://binaries.soliditylang.org/linux-amd64 https://raw.githubusercontent.com/ethereum/solc-bin/gh-pages/linux-amd64; do
  if curl -fsSL --proto '=https' --connect-timeout 8 --max-time 40 --retry 2 --retry-max-time 50 "$base/$file" -o "$candidate" &&
    echo "f3e987dc6ecebd4bd350c48edcbc320b46cf9e3109bd3fc3d88f1acaf4c428f7  $candidate" | sha256sum -c; then
    verified=true
    break
  fi
  echo "Solidity download or checksum failed at $base"
done
if [ "$verified" != true ]; then
  echo "No verified Solidity 0.8.30 binary available"
  exit 1
fi
chmod +x "$candidate"
mv "$candidate" "$RUNNER_TEMP/solc"
