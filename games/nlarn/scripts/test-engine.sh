#!/usr/bin/env bash
# Engine tests of the NLarn port (pnpm test:engine:nlarn). Run build.sh first.
#
# 1. Drift: the upstream files the port stands in for are the ones it was
#    written against.
# 2. Questions: every place where the game waits for the player is known.
# 3. Key coverage: every command of the game is offered, with the game's key.
# 4. Own levels: every level of data/mazes comes up in the game, whole, and all
#    of it can be reached.
# 5. Replay: the WebAssembly build in games/nlarn/dist and a native build of the
#    same source (tests/conformance/native.sh) play the same games.
#
# All of them run, whatever the ones before found.
# Needs clang, lld, GLib and zlib (apt: clang lld libglib2.0-dev zlib1g-dev).
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ ! -f "$GAME_DIR/dist/nlarn.wasm" ]; then
  echo "games/nlarn/dist is missing: run games/nlarn/scripts/build.sh first" >&2
  exit 1
fi
TESTS="$GAME_DIR/tests/conformance"
source "$GAME_DIR/scripts/upstream.sh"
SRC="${ROGUE_ARCHIVE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rogue-archive}/nlarn/src-$UPSTREAM_COMMIT"
NATIVE="$(bash "$TESTS/native.sh" | tail -1)"
failed=0
node "$TESTS/upstream-drift.mjs" "$SRC" || failed=1
node "$TESTS/questions.mjs" "$SRC" || failed=1
node --experimental-strip-types --no-warnings "$TESTS/key-coverage.ts" "$SRC" || failed=1
node "$TESTS/levels.mjs" "$SRC" || failed=1
node "$TESTS/replay.mjs" "$NATIVE" || failed=1
exit "$failed"
