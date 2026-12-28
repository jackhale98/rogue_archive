#!/usr/bin/env bash
# Upstream's own tests (test/, Catch2), compiled to WebAssembly with the pinned
# Emscripten and run under Node. A debug build, as upstream's ia-test target:
# its assertions are on. Upstream's stubs.cpp stands in for drawing and sound,
# as on the desktop. Called by test-engine.sh.
#
#   upstream-tests.sh [native] [arguments for the test program]
#
# "native" builds them for this machine instead, to tell a fault of the port
# from one of the game or its tests.
set -euo pipefail

GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$GAME_DIR/../.." && pwd)"
# shellcheck source=upstream.sh
source "$GAME_DIR/scripts/upstream.sh"
# shellcheck source=../../../tools/ensure-emsdk.sh
source "$ROOT/tools/ensure-emsdk.sh"
# shellcheck source=sources.sh
source "$GAME_DIR/scripts/sources.sh"
ia_fetch

DIR="$WORK/tests-$UPSTREAM_COMMIT"
CXX=em++
flags=(-fexceptions)
if [ "${1:-}" = native ]; then
  shift
  DIR="$WORK/tests-native-$UPSTREAM_COMMIT"
  CXX="${RA_CLANGXX:-clang++}"
  flags=(-stdlib=libc++ -ffp-contract=off -include "$GAME_DIR/tests/conformance/hash32.hpp")
fi
mkdir -p "$DIR/obj"
failed=0
objects=()
while read -r source; do
  object="$DIR/obj/$(echo "${source%.cpp}" | tr '/' '-').o"
  objects+=("$object")
  [ -n "${RA_KEEP_OBJECTS:-}" ] && [ "$object" -nt "$SRC/$source" ] && continue
  "$CXX" -std=c++17 -O1 -w "${flags[@]}" -DIA_TEST "${IA_CPPFLAGS[@]}" \
    -I"$SRC/test/include" -I"$SRC/test/Catch2-v2.13.9/include" \
    -c "$SRC/$source" -o "$object" &
  while [ "$(jobs -rp | wc -l)" -ge "${RA_JOBS:-$(nproc)}" ]; do wait -n || failed=1; done
done < <(
  cd "$SRC"
  sed -n '/^set(COMMON_SRC/,/^)/p' CMakeLists.txt |
    grep -oE '(src|third_party)/[A-Za-z0-9_./-]+\.cpp' | sort -u
  ls test/src/*.cpp test/test_cases/src/*.cpp
)
while [ "$(jobs -rp | wc -l)" -gt 0 ]; do wait -n || failed=1; done
[ "$failed" = 0 ]

"$CXX" -std=c++17 -O1 "${flags[@]}" "${IA_CPPFLAGS[@]}" \
  -c "$GAME_DIR/tests/conformance/test-host.cpp" -o "$DIR/obj/test-host.o"
ia_stage "$DIR/data"
if [ "$CXX" = em++ ]; then
  # The test program reads its environment through Node (IA_TEST_TIME).
  em++ "${objects[@]}" "$DIR/obj/test-host.o" -O1 -fexceptions -sSTACK_SIZE=4194304 \
    -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=node -sEXIT_RUNTIME=1 -sNODERAWFS=1 \
    --pre-js "$GAME_DIR/tests/conformance/test-env.js" -o "$DIR/ia-test.cjs"
  program=(node ../ia-test.cjs)
else
  "$CXX" "${flags[@]}" "${objects[@]}" "$DIR/obj/test-host.o" -o "$DIR/ia-test"
  program=(../ia-test)
fi
(cd "$DIR/data" && "${program[@]}" "$@")
