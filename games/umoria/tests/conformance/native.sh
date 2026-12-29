#!/usr/bin/env bash
# Builds the game natively, with the same sources and port, and a host that
# plays a script (host-script.cpp): what the WebAssembly build is compared with.
#
#   games/umoria/tests/conformance/native.sh          prints the program's path
#
# Needs clang, lld and libc++: the names of the functions the port stands in
# front of are those of LLVM's C++ library, which Emscripten has as well.
#
# The files the game reads go to $WORK/native/data. Next to the program there is
# umoria-unkept, which does not write the game to its save file as it goes on
# (port/keep.cpp).
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$GAME_DIR/scripts/upstream.sh"
RA_CACHE="${ROGUE_ARCHIVE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rogue-archive}"
source "$GAME_DIR/scripts/sources.sh"
umoria_fetch >&2
FLAGS=(-stdlib=libc++ -g1)
umoria_compile clang++ "$WORK/native/obj" "${FLAGS[@]}" >&2
clang++ "${FLAGS[@]}" -std=c++14 -O1 -I"$GAME_DIR/port" -c "$GAME_DIR/tests/conformance/host-script.cpp" \
  -o "$WORK/native/obj/host-script.o"
clang++ "${FLAGS[@]}" -fuse-ld=lld "${UMORIA_OBJECTS[@]}" "$WORK/native/obj/host-script.o" \
  "${UMORIA_WRAP_LDFLAGS[@]}" -o "$WORK/native/umoria"
clang++ "${UMORIA_CXXFLAGS[@]}" "${FLAGS[@]}" -DRA_NO_KEEP -I"$GAME_DIR/port" -I"$SRC/src" -c "$GAME_DIR/port/ask.cpp" \
  -o "$WORK/native/obj/port-ask.o"
clang++ "${FLAGS[@]}" -fuse-ld=lld "${UMORIA_OBJECTS[@]}" "$WORK/native/obj/host-script.o" \
  "${UMORIA_WRAP_LDFLAGS[@]}" -o "$WORK/native/umoria-unkept"
umoria_stage "$WORK/native/data"
echo "$WORK/native/umoria"
