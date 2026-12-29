#!/usr/bin/env bash
# Engine tests of the Umoria port (pnpm test:engine:umoria). Run build.sh first.
#
# 1. Drift: the upstream files the port stands in for are the ones it was
#    written against.
# 2. Questions: every place where the game waits for the player is known.
# 3. Key coverage: every command of the game is offered, with the game's key in
#    both of its sets.
# 4. Replay: the WebAssembly build in games/umoria/dist and a native build of the
#    same source (tests/conformance/native.sh) play the same games.
#
# All of them run, whatever the ones before found.
# Needs clang, lld and libc++ (apt: clang lld libc++-dev libc++abi-dev).
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ ! -f "$GAME_DIR/dist/umoria.wasm" ]; then
  echo "games/umoria/dist is missing: run games/umoria/scripts/build.sh first" >&2
  exit 1
fi
TESTS="$GAME_DIR/tests/conformance"
source "$GAME_DIR/scripts/upstream.sh"
SRC="${ROGUE_ARCHIVE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rogue-archive}/umoria/src-$UPSTREAM_COMMIT"
NATIVE="$(bash "$TESTS/native.sh" | tail -1)"
failed=0
node "$TESTS/upstream-drift.mjs" "$SRC" || failed=1
node "$TESTS/questions.mjs" "$SRC" || failed=1
node --experimental-strip-types --no-warnings "$TESTS/key-coverage.ts" "$SRC" || failed=1
node "$TESTS/replay.mjs" "$NATIVE" || failed=1
exit "$failed"
