#!/usr/bin/env bash
# Fetches the pinned upstream source and says how to compile it. Sourced by
# build.sh and tests/conformance/native.sh, after upstream.sh and
# tools/ensure-emsdk.sh (which sets RA_CACHE).
#
# Sets WORK, SRC and the compiler's flags; defines umoria_fetch, umoria_compile
# and umoria_stage.

WORK="$RA_CACHE/umoria"
SRC="$WORK/src-$UPSTREAM_COMMIT"

umoria_fetch() {
  mkdir -p "$WORK"
  if [ ! -d "$SRC/.git" ]; then
    rm -rf "$SRC" && mkdir -p "$SRC"
    git -C "$SRC" init --quiet
    git -C "$SRC" remote add origin "$UPSTREAM_REPO"
    git -C "$SRC" fetch --quiet --depth 1 origin "$UPSTREAM_COMMIT"
    git -C "$SRC" checkout --quiet FETCH_HEAD
  fi
  local actual patch
  actual="$(git -C "$SRC" rev-parse HEAD)"
  if [ "$actual" != "$UPSTREAM_COMMIT" ]; then
    echo "error: $SRC is at $actual, expected $UPSTREAM_COMMIT" >&2
    return 1
  fi
  git -C "$SRC" checkout --quiet -- .
  git -C "$SRC" clean --quiet -fdx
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

  # The sources upstream's CMakeLists.txt gives the program. One of them is
  # compiled inside a file of the port (port/keep.cpp).
  local file
  UMORIA_SOURCES=()
  while read -r file; do
    [ "$file" = game_save.cpp ] || UMORIA_SOURCES+=("$file")
  done < <(sed -n '/^ *source_files$/,/^)/s#^ *\${source_dir}/\([a-z_0-9]*\.cpp\)$#\1#p' "$SRC/CMakeLists.txt")
  if [ "${#UMORIA_SOURCES[@]}" -lt 40 ] || ! grep -q '/game_save\.cpp$' "$SRC/CMakeLists.txt"; then
    echo "error: could not read the source list from upstream's CMakeLists.txt" >&2
    return 1
  fi
}

UMORIA_PORT_SOURCES=(curses.cpp ask.cpp scene.cpp keep.cpp)

# Upstream compiles as C++14 with -O2; its headers want to know that this is a
# Unix. A function of the game that is inlined where it is called has nothing
# in front of it (below), so none are.
UMORIA_CXXFLAGS=(-std=c++14 -O2 -DNDEBUG -D__linux__=1 -fno-inline-functions -w)

# Functions of the game with one of the port's in front of them (port/ask.cpp).
# STRING stands for a std::string const&, whose name differs between versions
# of the C++ library.
UMORIA_WRAPPED=(
  _Z12printMessagePKc
  _Z10getCommandSTRINGRc
  _Z14getStringInputPc7Coord_ti
  _Z29getInputConfirmationWithAbortiSTRING
  _Z18waitForContinueKeyi
  _Z19putStringClearToEOLSTRING7Coord_t
  _Z15panelMoveCursor7Coord_t
  _Z12panelPutTilec7Coord_t
  _Z16drawDungeonPanelv
  _Z12generateCavev
  _Z22getDirectionWithMemoryPcRi
  _Z16getAllDirectionsPKcRi
  _Z26inventoryGetInputForItemIdRiPKciiPcS1_
  _Z23inventoryExecuteCommandc
  _Z14castSpellGetIdPKciRiS1_
  _Z17displaySpellsListPKiibi
  _Z10storeEnteri
  _Z14storeItemValueRK11Inventory_t
  _Z28inventoryItemSingleStackableRK11Inventory_t
  _Z15characterCreatev
  _Z19changeCharacterNamev
  _Z4lookv
  _Z12memoryRecalli
  _Z19displayTextHelpFileSTRING
  _Z17dungeonDisplayMapv
  _Z14setGameOptionsv
  _Z16showScoresScreenv
  _Z13readHighScoreR11HighScore_t
  _Z19displaySplashScreenv
  _Z7endGamev
)
UMORIA_WRAP_LDFLAGS=()

# umoria_compile <C++ compiler> <object dir> [<flags>...]: the game and the
# port, at most RA_JOBS files at a time. Sets UMORIA_OBJECTS and
# UMORIA_WRAP_LDFLAGS.
umoria_compile() {
  local compiler="$1" dir="$2" source object failed=0
  shift 2
  rm -rf "$dir" && mkdir -p "$dir"
  UMORIA_OBJECTS=()
  for source in "${UMORIA_SOURCES[@]/#/$SRC/src/}" "${UMORIA_PORT_SOURCES[@]/#/$GAME_DIR/port/}"; do
    object="$dir/$(basename "$(dirname "$source")")-$(basename "$source" .cpp).o"
    UMORIA_OBJECTS+=("$object")
    local flags=("${UMORIA_CXXFLAGS[@]}" -I"$GAME_DIR/port" -I"$SRC/src")
    [ "$(basename "$source")" != main.cpp ] || flags+=(-Dmain=umoria_main)
    "$compiler" "${flags[@]}" "$@" -c "$source" -o "$object" &
    while [ "$(jobs -rp | wc -l)" -ge "${RA_JOBS:-$(nproc)}" ]; do wait -n || failed=1; done
  done
  while [ "$(jobs -rp | wc -l)" -gt 0 ]; do wait -n || failed=1; done
  [ "$failed" = 0 ] || return 1

  local string='RKNSt3__212basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEEE'
  [ "$compiler" = em++ ] || string="${string/__2/__1}"
  UMORIA_WRAP_LDFLAGS=("${UMORIA_WRAPPED[@]/STRING/$string}")
  UMORIA_WRAP_LDFLAGS=("${UMORIA_WRAP_LDFLAGS[@]/#/-Wl,--wrap=}")
}

# The files the game reads as it runs, as upstream's CMakeLists.txt puts them
# next to the program: with its version and the release's date from CHANGELOG.md.
umoria_stage() {
  local stage="$1" major minor patch version date name
  version_part() { sed -nE "s/.*CURRENT_VERSION_$1 = ([0-9]+);.*/\1/p" "$SRC/src/version.h"; }
  major="$(version_part MAJOR)" minor="$(version_part MINOR)" patch="$(version_part PATCH)"
  version="$major.$minor.$patch"
  date="$(sed -nE "s/^## $major\.$minor\.$patch \(([0-9-]{10})\)$/\1/p" "$SRC/CHANGELOG.md")"
  rm -rf "$stage" && mkdir -p "$stage/data"
  cp "$SRC"/data/*.txt "$stage/data/"
  for name in splash versions; do
    sed -e "s/\${umoria_version}/$version/g" -e "s/\${current_date}/${date:-unreleased}/g" \
      "$SRC/data/$name.txt.in" > "$stage/data/$name.txt"
  done
  # A new table of scores is an empty file (src/scores.cpp). Upstream's has a developer's test in it.
  : > "$stage/scores.dat"
  cp "$SRC/AUTHORS" "$SRC/LICENSE" "$stage/"
}
