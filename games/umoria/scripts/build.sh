#!/usr/bin/env bash
# Reproducible WebAssembly build of Umoria for Rogue Archive.
#
#   games/umoria/scripts/build.sh
#
# 1. Installs/activates the pinned Emscripten SDK (tools/toolchain.env).
# 2. Fetches the pinned upstream tag (upstream.env) and verifies its commit;
#    applies games/umoria/patches (there are none).
# 3. Compiles the sources upstream's CMakeLists.txt lists, with the port's own
#    terminal in place of ncurses (scripts/sources.sh).
# 4. Packs the game's texts, and writes games/umoria/dist with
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

OUT="$GAME_DIR/dist"

umoria_fetch
UMORIA_PORT_SOURCES+=(host-web.cpp)
umoria_compile em++ "$WORK/obj-$UPSTREAM_COMMIT"

STAGE="$WORK/stage"
umoria_stage "$STAGE"

rm -rf "$OUT" && mkdir -p "$OUT"
# Run from the output directory with a relative name: the packager writes the
# package's path into the loader, and an absolute one would differ by checkout.
(cd "$OUT" && python3 "$EMSDK/upstream/emscripten/tools/file_packager.py" umoria-data.data \
  --preload "$STAGE@/umoria" --js-output="$WORK/umoria-data.js" \
  --no-node --export-name=Module > /dev/null)

em++ "${UMORIA_OBJECTS[@]}" -O2 "${UMORIA_WRAP_LDFLAGS[@]}" \
  --js-library "$GAME_DIR/port/host-web.js" \
  -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE=65536 \
  -sSTACK_SIZE=1048576 -sINITIAL_MEMORY=16777216 -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createUmoria \
  -sENVIRONMENT=worker -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_main \
  -sEXPORTED_RUNTIME_METHODS=FS,callMain \
  -sINCOMING_MODULE_JS_API=print,printErr,locateFile,onAbort,onExit,wasmBinary,preRun \
  -sDYNAMIC_EXECUTION=0 ${UMORIA_LINK_EXTRA:-} \
  --pre-js "$WORK/umoria-data.js" \
  -o "$OUT/umoria.mjs"

mkdir -p "$OUT/licenses"
cp "$SRC/LICENSE" "$OUT/licenses/Umoria-GPL-3.0.txt"
cp "$SRC/AUTHORS" "$OUT/licenses/Umoria-AUTHORS.txt"

node "$ROOT/tools/write-runtime-manifest.mjs" \
  --dir "$OUT" \
  --game umoria \
  --upstream-repo "$UPSTREAM_REPO" \
  --upstream-tag "$UPSTREAM_TAG" \
  --upstream-commit "$UPSTREAM_COMMIT" \
  --toolchain "emscripten $EMSDK_VERSION"

echo "Built Umoria $UPSTREAM_TAG into $OUT"
