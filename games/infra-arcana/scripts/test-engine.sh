#!/usr/bin/env bash
# Engine tests of the Infra Arcana port (pnpm test:engine:infra-arcana).
# Run build.sh first: this uses its source tree and objects.
#
# 1. Key coverage: every command of upstream's game_commands.cpp is reachable.
# 2. Drift: what the port reads from upstream is as it was when it was written.
# 3. Upstream's own test suite (Catch2), compiled to WebAssembly, under Node.
# 4. Replay: the same scripted, random and bot games in a native build and in
#    WebAssembly, every screen compared; a save made by one loaded by the other.
# 5. The shipped build: a level in progress kept and resumed.
#
# RA_ENGINE_STEPS="1 2 5" runs only those.
set -euo pipefail

GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$GAME_DIR/../.." && pwd)"
# shellcheck source=upstream.sh
source "$GAME_DIR/scripts/upstream.sh"
# shellcheck source=../../../tools/ensure-emsdk.sh
source "$ROOT/tools/ensure-emsdk.sh"
# shellcheck source=sources.sh
source "$GAME_DIR/scripts/sources.sh"

STEPS=" ${RA_ENGINE_STEPS:-1 2 3 4 5} "
step() { [[ "$STEPS" == *" $1 "* ]]; }
TESTS="$GAME_DIR/tests/conformance"
run_ts() { node --experimental-strip-types --no-warnings "$@"; }

ia_fetch
export IA_SRC="$SRC"

if step 1; then
  echo "== Key coverage"
  run_ts "$TESTS/key-coverage.ts"
fi

if step 2; then
  echo "== Upstream drift"
  run_ts "$TESTS/upstream-drift.ts"
fi

if step 3; then
  echo "== Upstream's test suite in WebAssembly"
  "$GAME_DIR/scripts/upstream-tests.sh"
fi

if step 4; then
  echo "== Native against WebAssembly"
  HARNESS="$WORK/harness-$UPSTREAM_COMMIT"
  mkdir -p "$HARNESS"
  wrap_flags=(-Wl,--wrap=_ZN3bot3actEv)
  for name in "${IA_WRAPPED[@]}"; do wrap_flags+=("-Wl,--wrap=$name"); done

  # Clang with libc++, as Emscripten has: the standard library decides how a
  # random number becomes a die roll (std::uniform_int_distribution, shuffle).
  # -ffp-contract=off: WebAssembly has no fused multiply-add.
  CXX_NATIVE="${RA_CLANGXX:-clang++}"
  native_flags=(-stdlib=libc++ -ffp-contract=off -include "$TESTS/hash32.hpp")
  ia_compile "$CXX_NATIVE" "$HARNESS/native" "${native_flags[@]}"
  "$CXX_NATIVE" "${native_flags[@]}" "${IA_CPPFLAGS[@]}" "${IA_CXXFLAGS[@]}" \
    "$TESTS/host-replay.cpp" "${IA_OBJECTS[@]}" "${wrap_flags[@]}" -o "$HARNESS/ia-replay"

  # The objects of the shipped build, with the tests' host.
  RA_KEEP_OBJECTS=1 ia_compile em++ "$WORK/obj-$UPSTREAM_COMMIT"
  em++ "${IA_CPPFLAGS[@]}" "${IA_CXXFLAGS[@]}" "$TESTS/host-replay.cpp" "${IA_OBJECTS[@]}" \
    "${wrap_flags[@]}" -sSTACK_SIZE=1048576 -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=node \
    -sEXIT_RUNTIME=1 -sNODERAWFS=1 -o "$HARNESS/ia-replay.cjs"

  ia_stage "$HARNESS/data"
  node "$TESTS/replay.mjs" "$HARNESS"
fi

if step 5; then
  echo "== The shipped build: a level in progress"
  run_ts "$TESTS/resume.ts"
fi

echo "Infra Arcana engine tests passed"
