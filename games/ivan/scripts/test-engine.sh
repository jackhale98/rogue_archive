#!/usr/bin/env bash
# Compares the WebAssembly build in games/ivan/dist with a native build of the
# same source (tests/conformance/native.sh and replay.mjs).
#
#   games/ivan/scripts/test-engine.sh
#
# Needs clang, lld and libc++ (apt: clang lld libc++-dev libc++abi-dev).
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ ! -f "$GAME_DIR/dist/ivan.wasm" ]; then
  echo "games/ivan/dist is missing: run games/ivan/scripts/build.sh first" >&2
  exit 1
fi
NATIVE="$(bash "$GAME_DIR/tests/conformance/native.sh" | tail -1)"
# The native build works on a copy of the pinned and patched source.
node "$GAME_DIR/tests/conformance/questions.mjs" "$(dirname "$NATIVE")/src"
node "$GAME_DIR/tests/conformance/replay.mjs" "$NATIVE"
