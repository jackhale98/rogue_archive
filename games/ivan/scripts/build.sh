#!/usr/bin/env bash
# Reproducible WebAssembly build of IVAN for Rogue Archive.
#
#   games/ivan/scripts/build.sh
#
# 1. Installs/activates the pinned Emscripten SDK (tools/toolchain.env).
# 2. Fetches the pinned upstream tag and the pinned zlib, libpng and PCRE2
#    (upstream.env), and verifies their commits; applies games/ivan/patches.
# 3. Compiles the sources upstream's CMakeLists.txt files list, with the port's
#    own window, input and (silent) sound in place of SDL and upstream's audio
#    code (scripts/sources.sh).
# 4. Packs the game's scripts and graphics, and writes games/ivan/dist with
#    runtime-manifest.json.
#
# RA_JOBS limits how many files are compiled at once.
set -euo pipefail

GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$GAME_DIR/../.." && pwd)"
# shellcheck source=upstream.sh
source "$GAME_DIR/scripts/upstream.sh"
# shellcheck source=../../../tools/ensure-emsdk.sh
source "$ROOT/tools/ensure-emsdk.sh"
# shellcheck source=sources.sh
source "$GAME_DIR/scripts/sources.sh"

OBJ="$WORK/obj-$UPSTREAM_COMMIT"
OUT="$GAME_DIR/dist"

ivan_fetch
[ -n "${RA_KEEP_OBJECTS:-}" ] || rm -rf "$OBJ"
IVAN_PORT_SOURCES+=(host-web.cpp)
# Upstream's switch (FeLib/Include/save.h) that writes a long as 64 bits, as
# Linux and macOS builds do: saves can be exchanged with those.
IVAN_CPPFLAGS+=(-DSAVE_COMPATIBILITY=1)
ivan_libraries emcc "$OBJ"
ivan_compile em++ "$OBJ" "${IVAN_EXCEPTIONS[@]}"

STAGE="$WORK/stage"
ivan_stage "$STAGE"

rm -rf "$OUT" && mkdir -p "$OUT"
# Run from the output directory with a relative name: the packager writes the
# package's path into the loader, and an absolute one would differ by checkout.
(cd "$OUT" && python3 "$EMSDK/upstream/emscripten/tools/file_packager.py" ivan-data.data \
  --preload "$STAGE@/game" --js-output="$WORK/ivan-data.js" \
  --no-node --export-name=Module > /dev/null)

# The functions that catch exceptions are named in sources.sh. Elsewhere a catch
# would be compiled away without a word, so a new one has to stop the build:
# first in the source, then in what was compiled (a function inlined somewhere
# else catches under another name; templates of the C++ library are left out).
CATCHES="$(cd "$SRC" && grep -rhoE '^[^/"]*\bcatch ?\([^)]*\)' --include='*.cpp' --include='*.cc' --include='*.h' \
  Main FeLib fantasyname FastNoise | wc -l)"
CATCHING="$(for object in "${IVAN_OBJECTS[@]}"; do
  "$EMSDK/upstream/bin/llvm-objdump" -dr --no-show-raw-insn "$object" |
    awk '/^[0-9a-f]+ <.*>:/ { f = substr($2, 2, length($2) - 3) } /__cxa_begin_catch/ { print f }'
done | grep -v '^_ZNSt3__2\|^__clang_call_terminate$' | sort -u)"
if [ "$CATCHES" != "$IVAN_CATCHES" ] || [ "$CATCHING" != "$(printf '%s\n' "${IVAN_CATCHING[@]}" | sort -u)" ]; then
  printf 'What catches exceptions has changed (IVAN_CATCHING in sources.sh): %s places, in\n%s\n' "$CATCHES" "$CATCHING" >&2
  exit 1
fi

# The game writes and reads its files a byte at a time, through streams. In the
# C++ library with exceptions each of those goes through JavaScript several
# times (saving a level took 2.2 seconds instead of 0.7), so the streams come
# from the one without; the game's own code throws and catches as before.
#
# Functions with one caller stay functions if they are large: Safari needs far
# more memory to optimise a few huge functions than many of a normal size.
em++ "${IVAN_OBJECTS[@]}" "${IVAN_LIBRARY_OBJECTS[@]}" -lc++-noexcept -O2 "${IVAN_EXCEPTIONS[@]}" "${IVAN_WRAP_LDFLAGS[@]}" \
  -sBINARYEN_EXTRA_PASSES=--one-caller-inline-max-function-size=400 \
  --js-library "$GAME_DIR/port/host-web.js" \
  -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE="${IVAN_ASYNCIFY_STACK:-65536}" \
  -sSTACK_SIZE=1048576 -sINITIAL_MEMORY="${IVAN_MEMORY:-33554432}" -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createIvan \
  -sENVIRONMENT=worker -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_main,_sbrk \
  -sEXPORTED_RUNTIME_METHODS=FS,callMain,HEAPU8 \
  -sINCOMING_MODULE_JS_API=print,printErr,locateFile,onAbort,onExit,wasmBinary,preRun \
  -sDYNAMIC_EXECUTION=0 ${IVAN_LINK_EXTRA:-} \
  --pre-js "$WORK/ivan-data.js" \
  -o "$OUT/ivan.mjs"

mkdir -p "$OUT/licenses"
cp "$SRC/COPYING" "$OUT/licenses/IVAN-GPL-2.0.txt"
cp "$SRC/LICENSING" "$OUT/licenses/IVAN-LICENSING.txt"
cp "$SRC/fantasyname/UNLICENSE" "$OUT/licenses/fantasyname-UNLICENSE.txt"
sed -n '/MIT License/,/SOFTWARE\.$/s#^// \{0,1\}##p' "$SRC/FastNoise/FastNoise.cpp" > "$OUT/licenses/FastNoise-MIT.txt"
cp "$ZLIB/LICENSE" "$OUT/licenses/zlib-LICENSE.txt"
cp "$PNG/LICENSE" "$OUT/licenses/libpng-LICENSE.txt"
cp "$PCRE2/LICENCE.md" "$OUT/licenses/PCRE2-LICENCE.md"

node "$ROOT/tools/write-runtime-manifest.mjs" \
  --dir "$OUT" \
  --game ivan \
  --upstream-repo "$UPSTREAM_REPO" \
  --upstream-tag "$UPSTREAM_TAG" \
  --upstream-commit "$UPSTREAM_COMMIT" \
  --toolchain "emscripten $EMSDK_VERSION"

echo "Built IVAN $UPSTREAM_TAG into $OUT"
