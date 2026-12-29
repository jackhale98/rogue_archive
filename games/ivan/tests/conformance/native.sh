#!/usr/bin/env bash
# Builds the game natively, with the same sources and port, and a host that
# plays a script (host-script.cpp): what the WebAssembly build is compared with.
#
#   games/ivan/tests/conformance/native.sh          prints the program's path
#
# Needs clang, lld and libc++: the C++ library decides how the game's shuffles
# and sorts come out, and Emscripten has LLVM's.
#
# A long has 32 bits in WebAssembly, as in upstream's Windows release, and 64
# here. That shows in three places, where the copy of the source built here
# calculates in 32 bits as well (narrow, below); std::random_shuffle is one
# (shuffle32.hpp), the others are lines where a number does not fit.
#
# The program reads its data from $WORK/native/data.
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT="$(cd "$GAME_DIR/../.." && pwd)"
source "$GAME_DIR/scripts/upstream.sh"
RA_CACHE="${ROGUE_ARCHIVE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rogue-archive}"
source "$GAME_DIR/scripts/sources.sh"
ivan_fetch >&2
rm -rf "$WORK/native/src"
mkdir -p "$WORK/native"
cp -a "$SRC" "$WORK/native/src"
IVAN_CPPFLAGS=("${IVAN_CPPFLAGS[@]//"$SRC"/"$WORK/native/src"}")
SRC="$WORK/native/src"
narrow() {
  if ! grep -qF "$2" "$SRC/$1"; then
    echo "$1 has changed: see native.sh" >&2
    exit 1
  fi
  python3 -c 'import sys; p, a, b = sys.argv[1:]; s = open(p).read(); open(p, "w").write(s.replace(a, b))' "$SRC/$1" "$2" "$3"
}
# The highest price grows past what fits. (This is what LLVM makes of it.)
narrow Main/Source/proto.cpp 'MaxPrice = MaxPrice * 9 >> 3;' \
  'MaxPrice = int(unsigned(MaxPrice) + unsigned(int(MaxPrice) >> 3));'
# When it rains in the towns: below zero early in some games.
narrow Main/Source/game.cpp 'sin((Tick + GlobalRainTimeModifier) * 0.0003)' \
  'sin(unsigned(Tick + GlobalRainTimeModifier) * 0.0003)'
OBJ="$WORK/native/obj"
[ -n "${RA_KEEP_OBJECTS:-}" ] || rm -rf "$OBJ"
rm -f "$OBJ/Main-Source-dataset.o" "$OBJ/Main-Source-game.o" # the first has proto.cpp in it
IVAN_CPPFLAGS+=(-UDATADIR "-DDATADIR=\"$WORK/native/data\"")
ivan_libraries clang "$OBJ"
FLAGS=(-stdlib=libc++ -ffp-contract=off -include "$GAME_DIR/tests/conformance/shuffle32.hpp")
ivan_compile clang++ "$OBJ" "${FLAGS[@]}" -g1
clang++ "${FLAGS[@]}" -std=c++14 -O1 -I"$GAME_DIR/port" -c "$GAME_DIR/tests/conformance/host-script.cpp" -o "$OBJ/host-script.o"
clang++ "${FLAGS[@]}" -fuse-ld=lld "${IVAN_OBJECTS[@]}" "${IVAN_LIBRARY_OBJECTS[@]}" "$OBJ/host-script.o" \
  "${IVAN_WRAP_LDFLAGS[@]}" -o "$WORK/native/ivan"
ivan_stage "$WORK/native/data"
echo "$WORK/native/ivan"
