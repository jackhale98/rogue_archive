#!/usr/bin/env bash
# The native (Linux) reference for the Tiles display: upstream's graphical
# mode built from the same sources with the same FreePascal, run under Xvfb
# with Mesa's software OpenGL, driven by keys, screenshots taken. A manual
# check, not part of CI. Run scripts/build.sh and scripts/test-engine.sh first
# (it reuses the conformance build's native Lua and drlwad).
#
#   games/drl/tests/gate/native.sh <WxH> <out dir> step...
#
# Steps (tests/gate/xkeys.py): an X key name (Return, Down, Escape, a...),
# name@ms to wait after it, wait:ms, shot:<file.png>.
# Needs: Xvfb, Mesa (EGL), ImageMagick (import), python3, a C compiler.
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../../scripts/upstream.sh
source "$GAME_DIR/scripts/upstream.sh"
# shellcheck source=../../scripts/ensure-fpc.sh
source "$GAME_DIR/scripts/ensure-fpc.sh" > /dev/null
size="$1"
out="$(mkdir -p "$2" && cd "$2" && pwd)"
shift 2
WORK="$RA_CACHE/drl"
SRC="$WORK/src-$UPSTREAM_COMMIT"
VSRC="$WORK/fpcvalkyrie-$VALKYRIE_COMMIT"
NATIVE="$WORK/native-$UPSTREAM_COMMIT"
G="$WORK/native-graphics"
[ -x "$NATIVE/drlwad" ] || { echo "error: run scripts/test-engine.sh first" >&2; exit 1; }

# DRL, natively, as the conformance build (rareplay provides the curses host
# the console unit links against; the graphical mode does not use it).
rm -rf "$G" && mkdir -p "$G/obj" "$G/data" "$G/lib"
FPC_UNITS="$FPC_DIR/lib/fpc/$FPC_VERSION/units/x86_64-linux"
FLAGS=(-n -Sgic -O2 -v0 -Fu"$GAME_DIR/port" -Fu"$GAME_DIR/tests/conformance")
for package in rtl rtl-objpas rtl-extra rtl-generics rtl-console rtl-unicode fcl-base fcl-xml paszlib hash; do
  FLAGS+=(-Fu"$FPC_UNITS/$package")
done
FLAGS+=(-Fu"$VSRC/src" -Fu"$VSRC/libs" -Fl"$NATIVE/lua" -FU"$G/obj" -FE"$G")
"$FPC_NATIVE" "${FLAGS[@]}" "$GAME_DIR/tests/conformance/rareplay.pas" > /dev/null
(cd "$SRC" && "$FPC_NATIVE" "${FLAGS[@]}" -Farareplay src/drl.pas > /dev/null)
"$NATIVE/lua/lua-host" "$GAME_DIR/port/wad-manifest.lua" "$SRC" "$SRC" "$G/data" graphics > "$G/manifest.lua"
(cd "$NATIVE" && ./drlwad "$G/manifest.lua")
cp "$SRC/bin/config.lua" "$G/data/config.lua"

# Upstream's libSDL3 (ext/linux).
cp "$SRC/ext/linux/libSDL3.so.0" "$G/lib/"

# Run it: Xvfb has no GLX for Mesa here, so SDL uses EGL.
home="$out/home"
rm -rf "$home" && mkdir -p "$home"
# The window as large as the display, as in the browser; DRL reads its settings
# from the working directory.
printf 'configuration = {\n  window_width = %s,\n  window_height = %s,\n}\n' "${size%x*}" "${size#*x}" > "$out/settings.lua"
Xvfb :97 -screen 0 "${size}x24" > /dev/null 2>&1 &
xvfb=$!
trap 'kill $xvfb 2> /dev/null || true' EXIT
sleep 1
export DISPLAY=:97
(cd "$out" && SDL_VIDEO_FORCE_EGL=1 LD_LIBRARY_PATH="$G/lib" "$G/drl" --graphics --no-sound --windowed \
  --config="$G/data/config.lua" --data-path="$G/data/" --write-path="$home/" > "$home/stdout.txt" 2>&1) &
drl=$!
(cd "$out" && python3 "$GAME_DIR/tests/gate/xkeys.py" "$@")
kill $drl 2> /dev/null || true
