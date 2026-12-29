#!/usr/bin/env bash
# Builds the game natively, with the same sources and port, and a host that
# plays a script (host-script.c): what the WebAssembly build is compared with.
#
#   games/nlarn/tests/conformance/native.sh          prints the program's path
#
# Needs clang, lld and the system's GLib and zlib (apt: clang lld
# libglib2.0-dev zlib1g-dev). GLib is another build of the same library there;
# the linker has to be LLVM's, which puts the port's functions in front of the
# game's within one file too, as Emscripten's does.
#
# The files the game reads go to $WORK/native/data. Next to the program there is
# nlarn-unkept, which does not write the save file while the game goes on.
set -euo pipefail
GAME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$GAME_DIR/scripts/upstream.sh"
RA_CACHE="${ROGUE_ARCHIVE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rogue-archive}"
source "$GAME_DIR/scripts/sources.sh"
nlarn_fetch >&2
read -ra GLIB_FLAGS <<< "$(pkg-config --cflags glib-2.0)"
read -ra GLIB_LIBS <<< "$(pkg-config --libs glib-2.0 zlib) -lm"
nlarn_compile clang "$WORK/native/obj" -g1 "${GLIB_FLAGS[@]}" ${NLARN_NATIVE_FLAGS:-} >&2
for file in keep host-script; do
  [ "$file" = keep ] && source="$GAME_DIR/port/keep.c" || source="$GAME_DIR/tests/conformance/host-script.c"
  clang "${NLARN_CFLAGS[@]}" -g1 "${GLIB_FLAGS[@]}" ${NLARN_NATIVE_FLAGS:-} -DRA_NO_KEEP \
    -I"$GAME_DIR/port" -I"$SRC/inc" -I"$SRC/inc/external" -c "$source" -o "$WORK/native/$file.o"
done
link() {
  local program="$1"
  shift
  clang -g1 -fuse-ld=lld ${NLARN_NATIVE_FLAGS:-} "$@" "$WORK/native/host-script.o" \
    "${NLARN_WRAP_LDFLAGS[@]}" "${GLIB_LIBS[@]}" -o "$WORK/native/$program"
}
link nlarn "${NLARN_OBJECTS[@]}"
link nlarn-unkept "${NLARN_OBJECTS[@]/#$WORK\/native\/obj\/port-keep.o/$WORK/native/keep.o}"
nlarn_stage "$WORK/native/data"
echo "$WORK/native/nlarn"
