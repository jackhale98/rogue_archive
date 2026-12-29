#!/usr/bin/env bash
# Fetches the pinned upstream source and says how to compile it. Sourced by
# build.sh and tests/conformance/native.sh, after upstream.sh and
# tools/ensure-emsdk.sh (which sets RA_CACHE).
#
# Sets WORK, SRC and the compiler's flags; defines nlarn_fetch, nlarn_compile
# and nlarn_stage.

WORK="$RA_CACHE/nlarn"
SRC="$WORK/src-$UPSTREAM_COMMIT"

nlarn_fetch() {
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
  # The date that Ctrl+V shows: the release's, not the day of this build.
  SOURCE_DATE_EPOCH="$(git -C "$SRC" show -s --format=%ct HEAD)"
  export SOURCE_DATE_EPOCH
  # The port's own texts, tables and passages, in place of those that go back to
  # the original Larn (data/own-text, LICENSES.md).
  local lenient=()
  [ -z "${ROGUE_ARCHIVE_UPSTREAM_REF:-}" ] || lenient=(--lenient)
  node "$GAME_DIR/tools/own-text.mjs" apply "$SRC" "${lenient[@]}"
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

  # Upstream's Makefile compiles everything in src and src/external (and in
  # src/wrappers, which no release has).
  if [ -d "$SRC/src/wrappers" ] || [ "$(grep -c 'wildcard src/.*\.c))$' "$SRC/Makefile")" != 3 ]; then
    echo "error: upstream's Makefile compiles other files than this script" >&2
    return 1
  fi
}

NLARN_PORT_SOURCES=(terminal.c ask.c scene.c keep.c run.c)

# Upstream compiles with -std=c99 -O2 and, for a release, without assertions. A
# function of the game that is inlined where it is called has nothing in front
# of it (below), so none are.
NLARN_CFLAGS=(
  -std=gnu99 -O2 -fno-inline-functions -w
  -D_XOPEN_SOURCE_EXTENDED -DG_DISABLE_DEPRECATED -DG_DISABLE_ASSERT -DGITREV='""'
)

# Functions of the game, and of the C library, with one of the port's in front
# of them (port/ask.c, port/keep.c, port/run.c).
NLARN_WRAPPED=(
  display_menu display_menu_at display_get_yesno display_inventory
  display_spell_select display_monster_select display_get_count
  display_get_string display_get_direction display_get_new_position
  display_get_position display_show_message display_show_history
  display_config_autopickup
  item_detailed_description spell_desc_by_id map_ray area_new_circle_flooded
  building_bank building_home building_lrs building_school building_dndstore
  building_tradepost building_monastery context_menu player_select_bonus_stats
  configure_defaults
  log_set_time score_add display_available game_save
  srandom random time
)
NLARN_WRAP_LDFLAGS=("${NLARN_WRAPPED[@]/#/-Wl,--wrap=}")

# nlarn_compile <C compiler> <object dir> [<flags>...]: the game and the port,
# at most RA_JOBS files at a time. Sets NLARN_OBJECTS.
nlarn_compile() {
  local compiler="$1" dir="$2" source object failed=0
  shift 2
  rm -rf "$dir" && mkdir -p "$dir"
  NLARN_OBJECTS=()
  for source in "$SRC"/src/*.c "$SRC"/src/external/*.c "${NLARN_PORT_SOURCES[@]/#/$GAME_DIR/port/}"; do
    object="$dir/$(basename "$(dirname "$source")")-$(basename "$source" .c).o"
    NLARN_OBJECTS+=("$object")
    # The port's directory first: its curses.h, panel.h, setjmp.h and
    # enumFactory.h take the place of others.
    local flags=("${NLARN_CFLAGS[@]}" -I"$GAME_DIR/port" -I"$SRC/inc" -I"$SRC/inc/external")
    [ "$(basename "$source")" != nlarn.c ] || flags+=(-Dmain=nlarn_main)
    "$compiler" "${flags[@]}" "$@" -c "$source" -o "$object" &
    while [ "$(jobs -rp | wc -l)" -ge "${RA_JOBS:-$(nproc)}" ]; do wait -n || failed=1; done
  done
  while [ "$(jobs -rp | wc -l)" -gt 0 ]; do wait -n || failed=1; done
  [ "$failed" = 0 ]
}

# The files the game reads as it runs: upstream's help and its map of the town,
# with the port's mazes, fortunes and introduction.
nlarn_stage() {
  local stage="$1"
  rm -rf "$stage" && mkdir -p "$stage/lib"
  cp "$SRC/lib/nlarn.hlp" "$stage/lib/"
  # The town is the first map: 17 lines, and an empty one.
  { head -n 17 "$SRC/lib/maze"; echo; cat "$GAME_DIR/data/mazes"; } > "$stage/lib/maze"
  cp "$GAME_DIR/data/fortune" "$stage/lib/fortune"
  cp "$GAME_DIR/data/introduction" "$stage/lib/nlarn.msg"
  cp "$SRC/LICENSE" "$stage/"
}
