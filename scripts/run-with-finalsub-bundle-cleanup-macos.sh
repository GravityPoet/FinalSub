#!/bin/bash
set -euo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This build wrapper is only supported on macOS." >&2
  exit 1
fi

if [ "$#" -eq 0 ]; then
  echo "Usage: $0 <npm-script> [<npm-script> ...]" >&2
  exit 2
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLEANUP_SCRIPT="$REPO_ROOT/scripts/cleanup-finalsub-bundle-apps-macos.sh"

finish() {
  status=$?
  cleanup_status=0
  trap - EXIT INT TERM
  bash "$CLEANUP_SCRIPT" || cleanup_status=$?
  if [ "$status" -eq 0 ] && [ "$cleanup_status" -ne 0 ]; then
    status=$cleanup_status
  fi
  exit "$status"
}

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cd "$REPO_ROOT"
bash "$CLEANUP_SCRIPT"

# rustc writes source paths into the program and the linker adds object file
# paths, so a public build would carry this Mac's user name. Local installs and
# release packages both build through this script and share target/, so the
# flags belong here. When several prefixes match, rustc uses the last one.
RUST_FLAGS="-Cstrip=debuginfo"
for mapping in \
  "$HOME=/home" \
  "$REPO_ROOT=/finalsub" \
  "${CARGO_HOME:-$HOME/.cargo}=/cargo"
do
  RUST_FLAGS="$RUST_FLAGS$(printf '\037')--remap-path-prefix=$mapping"
done
export CARGO_ENCODED_RUSTFLAGS="$RUST_FLAGS"

for npm_script in "$@"; do
  npm run "$npm_script"
done
