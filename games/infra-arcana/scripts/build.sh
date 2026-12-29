#!/usr/bin/env bash
# Reproducible WebAssembly build of Infra Arcana for Rogue Archive.
#
#   games/infra-arcana/scripts/build.sh
#
# 1. Installs/activates the pinned Emscripten SDK (tools/toolchain.env).
# 2. Fetches the pinned upstream tag, without its sounds, fonts and logo, and
#    verifies its commit (upstream.env); applies games/infra-arcana/patches
#    (currently none).
# 3. Compiles the sources upstream's CMakeLists.txt lists, with the port's
#    io.cpp and audio.cpp in place of upstream's (scripts/sources.sh).
# 4. Packs the game's data files, and its map tiles into one picture
#    (scripts/tile-sheet.py), and writes games/infra-arcana/dist with
#    runtime-manifest.json. The conformance tests run this same build under
#    Node (scripts/test-engine.sh).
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

ia_fetch
[ -n "${RA_KEEP_OBJECTS:-}" ] || rm -rf "$OBJ"
IA_PORT_SOURCES+=(host-web.cpp)
ia_compile em++ "$OBJ"

STAGE="$WORK/stage"
ia_stage "$STAGE"

rm -rf "$OUT" && mkdir -p "$OUT"
# Run from the output directory with a relative name: the packager writes the
# package's path into the loader, and an absolute one would differ by checkout.
(cd "$OUT" && python3 "$EMSDK/upstream/emscripten/tools/file_packager.py" ia-data.data \
  --preload "$STAGE@/ia" --js-output="$WORK/ia-data.js" \
  --no-node --export-name=Module > /dev/null)

wrap_flags=()
for name in "${IA_WRAPPED[@]}"; do wrap_flags+=("-Wl,--wrap=$name"); done

# Functions with one caller stay functions if they are large. Inlined, a new
# game was one function of 196 KB, and Safari took 230 MB to optimise it.
em++ "${IA_OBJECTS[@]}" -O2 "${wrap_flags[@]}" \
  -sBINARYEN_EXTRA_PASSES=--one-caller-inline-max-function-size=400 \
  --js-library "$GAME_DIR/port/host-web.js" \
  -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE="${IA_ASYNCIFY_STACK:-65536}" \
  -sSTACK_SIZE=1048576 -sINITIAL_MEMORY="${IA_MEMORY:-16777216}" -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createInfraArcana \
  -sENVIRONMENT=worker -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_main,_sbrk \
  -sEXPORTED_RUNTIME_METHODS=FS,callMain,Asyncify,HEAPU8,stackSave,stackRestore,growMemory \
  -sINCOMING_MODULE_JS_API=print,printErr,locateFile,onAbort,onExit,wasmBinary,preRun \
  -sDYNAMIC_EXECUTION=0 \
  --pre-js "$WORK/ia-data.js" \
  -o "$OUT/infra-arcana.mjs"

python3 "$GAME_DIR/scripts/tile-sheet.py" "$SRC" "$OUT/tiles.png"

mkdir -p "$OUT/licenses"
cp "$SRC/installed_files/LICENSE.txt" "$OUT/licenses/InfraArcana-AGPL-3.0.txt"
cp "$SRC/installed_files/credits.txt" "$OUT/licenses/InfraArcana-credits.txt"
cp "$SRC/third_party/tinyxml2/LICENSE.txt" "$OUT/licenses/tinyxml2-LICENSE.txt"
cp "$SRC/third_party/mINI-0.9.17/LICENSE" "$OUT/licenses/mINI-LICENSE.txt"

node "$ROOT/tools/write-runtime-manifest.mjs" \
  --dir "$OUT" \
  --game infra-arcana \
  --upstream-repo "$UPSTREAM_REPO" \
  --upstream-tag "$UPSTREAM_TAG" \
  --upstream-commit "$UPSTREAM_COMMIT" \
  --toolchain "emscripten $EMSDK_VERSION"

echo "Built Infra Arcana $UPSTREAM_TAG into $OUT"
