#!/usr/bin/env bash
# Reproducible WebAssembly build of NLarn for Rogue Archive.
#
#   games/nlarn/scripts/build.sh
#
# 1. Installs/activates the pinned Emscripten SDK (tools/toolchain.env).
# 2. Fetches the pinned upstream tag and GLib (upstream.env) and verifies their
#    commits; puts the port's own texts in (data/own-text) and applies
#    games/nlarn/patches.
# 3. Compiles GLib's files, the game and the port, with the port's own terminal
#    in place of ncurses (scripts/glib.sh, scripts/sources.sh).
# 4. Packs the game's maps and texts, and writes games/nlarn/dist with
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
# shellcheck source=glib.sh
source "$GAME_DIR/scripts/glib.sh"

OUT="$GAME_DIR/dist"

nlarn_fetch
nlarn_glib_fetch
nlarn_glib_configure
# The port of zlib that comes with Emscripten, before several compilers want it.
embuilder build zlib > /dev/null 2>&1
nlarn_glib_compile emcc "$WORK/obj-glib"
NLARN_PORT_SOURCES+=(host-web.c wasm/glib-calls.c)
nlarn_compile emcc "$WORK/obj-$UPSTREAM_COMMIT" -sUSE_ZLIB=1 -I"$GAME_DIR/port/wasm" \
  -I"$GLIB_GEN" -I"$GLIB_GEN/glib" -I"$GLIB_SRC" -I"$GLIB_SRC/glib"

STAGE="$WORK/stage"
nlarn_stage "$STAGE"

rm -rf "$OUT" && mkdir -p "$OUT"
# Run from the output directory with a relative name: the packager writes the
# package's path into the loader, and an absolute one would differ by checkout.
(cd "$OUT" && python3 "$EMSDK/upstream/emscripten/tools/file_packager.py" nlarn-data.data \
  --preload "$STAGE@/nlarn" --js-output="$WORK/nlarn-data.js" \
  --no-node --export-name=Module > /dev/null)

# Binaryen puts every function with one caller into that caller. All that begins
# a game became one of 49 KB, and compiling it took WebKit 100 MB for a moment;
# with a limit they stay apart, for 8 KB more.
emcc "${NLARN_OBJECTS[@]}" "${GLIB_OBJECTS[@]}" -O2 "${NLARN_WRAP_LDFLAGS[@]}" "${GLIB_WRAP_LDFLAGS[@]}" -sUSE_ZLIB=1 \
  --js-library "$GAME_DIR/port/host-web.js" \
  -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE=65536 \
  -sSTACK_SIZE=1048576 -sINITIAL_MEMORY=33554432 -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createNlarn \
  -sENVIRONMENT=worker -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_main \
  -sEXPORTED_RUNTIME_METHODS=FS,callMain \
  -sINCOMING_MODULE_JS_API=print,printErr,locateFile,onAbort,onExit,wasmBinary,preRun \
  -sBINARYEN_EXTRA_PASSES=--one-caller-inline-max-function-size=400 \
  -sDYNAMIC_EXECUTION=0 ${NLARN_LINK_EXTRA:-} \
  --pre-js "$WORK/nlarn-data.js" \
  -o "$OUT/nlarn.mjs"

mkdir -p "$OUT/licenses"
cp "$SRC/LICENSE" "$OUT/licenses/NLarn-GPL-3.0.txt"
cp "$GLIB_SRC/COPYING" "$OUT/licenses/GLib-LGPL-2.1.txt"
sed -n '1,/^\*\//p' "$SRC/src/external/cJSON.c" > "$OUT/licenses/cJSON-MIT.txt"

node "$ROOT/tools/write-runtime-manifest.mjs" \
  --dir "$OUT" \
  --game nlarn \
  --upstream-repo "$UPSTREAM_REPO" \
  --upstream-tag "$UPSTREAM_TAG" \
  --upstream-commit "$UPSTREAM_COMMIT" \
  --toolchain "emscripten $EMSDK_VERSION, GLib $GLIB_TAG"

echo "Built NLarn $UPSTREAM_TAG into $OUT"
