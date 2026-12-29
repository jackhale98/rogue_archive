#!/usr/bin/env bash
# Builds the game natively, with the same sources and port, and a host that
# plays a script (host-script.cpp): what the WebAssembly build is compared with.
#
#   games/ivan/tests/conformance/native.sh          prints the program's path
#
# Needs clang, lld and libc++: the C++ library decides how the game's shuffles
# and sorts come out, and Emscripten has LLVM's. A long has 32 bits in
# WebAssembly (as in upstream's Windows release) and 64 here, which shows in two
# places: std::random_shuffle (shuffle32.hpp), and the price range of
# protosystem::BalancedCreateItem, which overflows 32 bits; the copy of the
# source built here calculates that line in 32 bits too.
# The program reads its data from $WORK/native/data.
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT="$(cd "$GAME_DIR/../.." && pwd)"
source "$GAME_DIR/scripts/upstream.sh"
RA_CACHE="${ROGUE_ARCHIVE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rogue-archive}"
source "$GAME_DIR/scripts/sources.sh"
ivan_fetch >&2
rm -rf "$WORK/native/src"
cp -a "$SRC" "$WORK/native/src"
IVAN_CPPFLAGS=("${IVAN_CPPFLAGS[@]//"$SRC"/"$WORK/native/src"}")
SRC="$WORK/native/src"
PROTO="$SRC/Main/Source/proto.cpp"
# (What LLVM makes of the overflowing "MaxPrice * 9 >> 3" for 32 bits.)
sed -i.upstream 's/MaxPrice = MaxPrice \* 9 >> 3;/MaxPrice = int(unsigned(MaxPrice) + unsigned(int(MaxPrice) >> 3));/' "$PROTO"
if cmp -s "$PROTO" "$PROTO.upstream"; then
  echo "protosystem::BalancedCreateItem has changed: see native.sh" >&2
  exit 1
fi
OBJ="$WORK/native/obj"
[ -n "${RA_KEEP_OBJECTS:-}" ] || rm -rf "$OBJ"
rm -f "$OBJ/Main-Source-dataset.o" # has proto.cpp in it
IVAN_CPPFLAGS+=(-UDATADIR "-DDATADIR=\"$WORK/native/data\"")
ivan_libraries clang "$OBJ"
FLAGS=(-stdlib=libc++ -ffp-contract=off -include "$GAME_DIR/tests/conformance/shuffle32.hpp")
ivan_compile clang++ "$OBJ" "${FLAGS[@]}" -g1
clang++ "${FLAGS[@]}" -std=c++14 -O1 -I"$GAME_DIR/port" -c "$GAME_DIR/tests/conformance/host-script.cpp" -o "$OBJ/host-script.o"
clang++ "${FLAGS[@]}" -fuse-ld=lld "${IVAN_OBJECTS[@]}" "${IVAN_LIBRARY_OBJECTS[@]}" "$OBJ/host-script.o" \
  "${IVAN_WRAP_LDFLAGS[@]}" -o "$WORK/native/ivan"
ivan_stage "$WORK/native/data"
echo "$WORK/native/ivan"
