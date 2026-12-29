#!/usr/bin/env bash
# Fetches the pinned upstream source and says how to compile it. Sourced by
# build.sh and tests/conformance/native.sh, after upstream.sh and
# tools/ensure-emsdk.sh (which sets RA_CACHE).
#
# Sets WORK, SRC, IVAN_WRAPPED and the compiler's flags; defines ivan_fetch,
# ivan_stage, ivan_libraries and ivan_compile.

WORK="$RA_CACHE/ivan"
SRC="$WORK/src-$UPSTREAM_COMMIT"

# fetch_pinned <repo> <commit> <dir> [<path to check out>...]
fetch_pinned() {
  local repo="$1" commit="$2" dir="$3" actual
  shift 3
  if [ ! -d "$dir/.git" ]; then
    rm -rf "$dir" && mkdir -p "$dir"
    git -C "$dir" init --quiet
    git -C "$dir" remote add origin "$repo"
    git -C "$dir" fetch --quiet --depth 1 --filter=blob:none origin "$commit"
    [ $# = 0 ] || git -C "$dir" sparse-checkout set --no-cone "$@"
    git -C "$dir" checkout --quiet FETCH_HEAD
  fi
  actual="$(git -C "$dir" rev-parse HEAD)"
  if [ "$actual" != "$commit" ]; then
    echo "error: $dir is at $actual, expected $commit" >&2
    return 1
  fi
}

# Only what the build reads. Upstream's sounds and music, whose licences are not
# clear, and the code that plays MIDI files or enlarges pictures, under licences
# that do not go together, are not even downloaded (LICENSES.md).
ivan_fetch() {
  mkdir -p "$WORK"
  fetch_pinned "$UPSTREAM_REPO" "$UPSTREAM_COMMIT" "$SRC" \
    '/*' '!/audio/' '!/xbrzscale/' '!/Sound/' '!/Music/' '!/Doc/' '!/igor/' '!/mihail/'
  git -C "$SRC" checkout --quiet -- .
  git -C "$SRC" clean --quiet -fdx
  local patch
  for patch in "$GAME_DIR"/patches/*.patch; do
    [ -e "$patch" ] || continue
    # Some are corrections that upstream made after the pinned release.
    if [ -n "${ROGUE_ARCHIVE_UPSTREAM_REF:-}" ] && git -C "$SRC" apply --check -R "$patch" 2> /dev/null; then
      echo "note: $(basename "$patch") is in this upstream already" >&2
      continue
    fi
    echo "Applying $(basename "$patch")"
    git -C "$SRC" apply --whitespace=nowarn "$patch"
  done

  ZLIB="$WORK/zlib-$ZLIB_COMMIT"
  PNG="$WORK/libpng-$PNG_COMMIT"
  PCRE2="$WORK/pcre2-$PCRE2_COMMIT"
  fetch_pinned "$ZLIB_REPO" "$ZLIB_COMMIT" "$ZLIB" '/*.c' '/*.h' '/LICENSE'
  fetch_pinned "$PNG_REPO" "$PNG_COMMIT" "$PNG" '/*.c' '/*.h' '/LICENSE' '/scripts/pnglibconf.h.prebuilt'
  fetch_pinned "$PCRE2_REPO" "$PCRE2_COMMIT" "$PCRE2" '/src/' '/LICENCE.md'
  # Both projects ship these for builds without their configure script.
  cp "$PNG/scripts/pnglibconf.h.prebuilt" "$PNG/pnglibconf.h"
  cp "$PCRE2/src/config.h.generic" "$PCRE2/src/config.h"
  cp "$PCRE2/src/pcre2.h.generic" "$PCRE2/src/pcre2.h"
  cp "$PCRE2/src/pcre2_chartables.c.dist" "$PCRE2/src/pcre2_chartables.c"

  # The sources upstream's CMakeLists.txt files give the program. The port
  # compiles two of them through its own files (port/upstream-*.cpp) and leaves
  # out the sound effects (port/sound.cpp).
  local version included file name
  version="$(sed -nE 's/^set\(VERSION_M(AJOR|INOR) ([0-9]+)\)$/\2/p' "$SRC/CMakeLists.txt" | paste -sd.)"
  included="$(sed -n '/^set_source_files_properties(/,/HEADER_FILE_ONLY TRUE)/p' "$SRC/Main/CMakeLists.txt" |
    grep -oE 'Source/[a-z0-9]+\.cpp')"
  IVAN_SOURCES=()
  for file in "$SRC"/FeLib/Source/*.cpp "$SRC"/Main/Source/*.cpp; do
    name="${file#"$SRC"/}"
    case "$name" in
      FeLib/Source/felist.cpp | FeLib/Source/sfx.cpp | Main/Source/charset.cpp) continue ;;
      Main/*) grep -qx "${name#Main/}" <<< "$included" && continue ;;
    esac
    IVAN_SOURCES+=("$name")
  done
  if [ -z "$version" ] || [ "${#IVAN_SOURCES[@]}" -lt 40 ]; then
    echo "error: could not read the source list from upstream's CMakeLists.txt files" >&2
    return 1
  fi
  IVAN_SOURCES+=(FastNoise/FastNoise.cpp fantasyname/namegen.cc)

  # Upstream's own definitions.
  IVAN_CPPFLAGS=(
    "-DIVAN_VERSION=\"$version\"" -DUSE_SDL -DUNIX -DDATADIR="\"/game\""
    -DPCRE2_STATIC
    -I"$GAME_DIR/port/sdl" -I"$GAME_DIR/port/stubs" -I"$GAME_DIR/port"
    -I"$SRC/Main/Include" -I"$SRC/FeLib/Include" -I"$SRC/FastNoise" -I"$SRC/fantasyname"
    -I"$PNG" -I"$ZLIB" -I"$PCRE2/src"
  )
}

IVAN_PORT_SOURCES=(memory.cpp platform.cpp sound.cpp ask.cpp scene.cpp upstream-felist.cpp upstream-charset.cpp)

# Upstream compiles as C++11 with CMake's release flags; the port's own files
# with the compiler's default. The game often reads a pointer to one class as a
# pointer to another (character::Die: the squares where the corpse goes), which
# the pinned compiler, unlike older ones, takes for two unrelated things unless
# told: it read what was there before, and every death broke the memory.
IVAN_CXXFLAGS=(-O2 -fno-strict-aliasing -DNDEBUG -w)

# The game leaves its main loop with exceptions (quitting, going to another area)
# and tries again when it could not make a level. Emscripten's exceptions go
# through JavaScript, and so would every call in the game that has something to
# clean up: a quarter more code. Only these functions catch (build.sh checks
# that); in all others an exception passes without cleaning up, which leaks a
# little memory.
IVAN_CATCHING=(
  _ZN4game3RunEv
  _ZN7dungeon12PrepareLevelEib
  _ZN4item14RemoveFromSlotEv
  _ZN7NameGen9Generator11GroupSymbol3addEc
)
# How often the source has a catch: twice in game::Run, once in each of the others.
IVAN_CATCHES=5
IVAN_EXCEPTIONS=("-sEXCEPTION_CATCHING_ALLOWED=$(IFS=,; echo "${IVAN_CATCHING[*]}")")

# Functions of the game with one of the port's in front of them (port/ask.cpp).
# The names of functions that take a vector differ between versions of the C++ library.
IVAN_WRAPPED=(
  _ZN19globalwindowhandler6GetKeyEb
  _ZN19globalwindowhandler7ReadKeyEv
  _ZN6felist4DrawEv
  _ZN8iosystem4MenuENSt3__26vectorIP6bitmapNS0_9allocatorIS3_EEEE2v2RK8festringSA_iSA_SA_b
  _ZN8iosystem4MenuENSt3__16vectorIP6bitmapNS0_9allocatorIS3_EEEE2v2RK8festringSA_iSA_SA_b
  _ZN8iosystem15AlertConfirmMsgEPKcNSt3__26vectorI8festringNS2_9allocatorIS4_EEEEb
  _ZN8iosystem15AlertConfirmMsgEPKcNSt3__16vectorI8festringNS2_9allocatorIS4_EEEEb
  _ZN8iosystem10TextScreenERK8festring2v2ibbPFvP6bitmapbE
  _ZN8iosystem14StringQuestionER8festringRKS0_2v2immbbPFbiS1_E
  _ZN8iosystem14NumberQuestionERK8festring2v2ibb
  _ZN8iosystem17ScrollBarQuestionERK8festring2v2llllliiiiibPFvlE
  _ZN8bugfixdp18AlertConfirmFixMsgEPKc
  _ZN4game11KeyQuestionERK8festringiiz
  _ZN4game13TruthQuestionERK8festringii
  _ZN4game14AskForKeyPressERK8festring
  _ZN4game17DirectionQuestionERK8festringbbii
  _ZN4game16PositionQuestionERK8festring2v2PFvS3_EPFS3_S3_iEb
  _ZN4game6DeInitEv
  _ZN9msgsystem10AddMessageEPKcz
  _ZNK9rawbitmap6PrintfEP6bitmap2v2tPKcz
  _ZN6femath7SetSeedEm
  _ZN10ivanconfig10InitializeEv
)
IVAN_WRAP_LDFLAGS=("${IVAN_WRAPPED[@]/#/-Wl,--wrap=}")

# _ivan_run <object> <source> <command...>: one compiler process, at most
# RA_JOBS at a time. With RA_KEEP_OBJECTS set, an object newer than its source
# and the port's headers is kept: for work on the port. Not after a change to a
# patch, because many of the game's files are included by others.
_ivan_run() {
  local object="$1" source="$2"
  shift 2
  if [ -n "${RA_KEEP_OBJECTS:-}" ] && [ "$object" -nt "$source" ] &&
    [ -z "$(find "$GAME_DIR/port" -name '*.h*' -newer "$object")" ]; then
    return 0
  fi
  "$@" -c "$source" -o "$object" &
  while [ "$(jobs -rp | wc -l)" -ge "${RA_JOBS:-$(nproc)}" ]; do wait -n || IVAN_FAILED=1; done
}

_ivan_finish() {
  while [ "$(jobs -rp | wc -l)" -gt 0 ]; do wait -n || IVAN_FAILED=1; done
  [ "$IVAN_FAILED" = 0 ]
}

# ivan_libraries <C compiler> <object dir> [<flags>...]: zlib, libpng and PCRE2
# (8-bit characters, no just-in-time compiler). Sets IVAN_LIBRARY_OBJECTS.
ivan_libraries() {
  local compiler="$1" dir="$2" name
  shift 2
  mkdir -p "$dir"
  IVAN_LIBRARY_OBJECTS=()
  IVAN_FAILED=0
  for name in adler32 crc32 deflate infback inffast inflate inftrees trees zutil compress uncompr; do
    IVAN_LIBRARY_OBJECTS+=("$dir/z-$name.o")
    _ivan_run "$dir/z-$name.o" "$ZLIB/$name.c" "$compiler" -O2 -w -DHAVE_UNISTD_H "$@"
  done
  for name in png pngerror pngget pngmem pngpread pngread pngrio pngrtran pngrutil pngset pngtrans \
    pngwio pngwrite pngwtran pngwutil; do
    IVAN_LIBRARY_OBJECTS+=("$dir/$name.o")
    _ivan_run "$dir/$name.o" "$PNG/$name.c" "$compiler" -O2 -w -DPNG_INTEL_SSE_OPT=0 -DPNG_ARM_NEON_OPT=0 -I"$ZLIB" "$@"
  done
  # Upstream's list of source files (its CMakeLists.txt and NON-AUTOTOOLS-BUILD).
  for name in auto_possess chartables chkdint compile compile_cgroup compile_class config context convert \
    dfa_match error extuni find_bracket jit_compile maketables match match_data match_next newline ord2utf \
    pattern_info script_run serialize string_utils study substitute substring tables ucd valid_utf xclass; do
    IVAN_LIBRARY_OBJECTS+=("$dir/pcre2-$name.o")
    _ivan_run "$dir/pcre2-$name.o" "$PCRE2/src/pcre2_$name.c" "$compiler" -O2 -w -DHAVE_CONFIG_H \
      -DPCRE2_CODE_UNIT_WIDTH=8 -DSUPPORT_PCRE2_8 -DPCRE2_STATIC -I"$PCRE2/src" "$@"
  done
  _ivan_finish
}

# ivan_compile <C++ compiler> <object dir> [<flags>...]: the game and the port.
# Sets IVAN_OBJECTS.
ivan_compile() {
  local compiler="$1" dir="$2" source path flags
  shift 2
  mkdir -p "$dir"
  IVAN_OBJECTS=()
  IVAN_FAILED=0
  for source in "${IVAN_SOURCES[@]}" "${IVAN_PORT_SOURCES[@]/#/port/}"; do
    path="$SRC/$source"
    flags=(-std=c++11)
    case "$source" in
      port/upstream-*) path="$GAME_DIR/$source"; flags=(-std=c++11 -fno-access-control) ;;
      port/*) path="$GAME_DIR/$source"; flags=(-std=c++14 -fno-access-control) ;;
      Main/Source/main.cpp) flags+=(-Dmain=ivan_main) ;;
    esac
    # A function that is inlined where it is called has nothing in front of it:
    # these files call their own questions.
    case "$source" in
      Main/Source/game.cpp | Main/Source/message.cpp | FeLib/Source/feio.cpp | \
        FeLib/Source/whandler.cpp | FeLib/Source/specialkeys.cpp | port/upstream-felist.cpp)
        flags+=(-fno-inline-functions) ;;
    esac
    local object
    object="$dir/$(echo "${source%.c*}" | tr '/' '-').o"
    IVAN_OBJECTS+=("$object")
    _ivan_run "$object" "$path" "$compiler" "${IVAN_CPPFLAGS[@]}" "${IVAN_CXXFLAGS[@]}" "${flags[@]}" "$@"
  done
  _ivan_finish
}

# The files the game reads as it runs, where it looks for them.
ivan_stage() {
  local stage="$1"
  rm -rf "$stage" && mkdir -p "$stage/ivan"
  cp -r "$SRC/Script" "$SRC/Graphics" "$stage/ivan/"
}
