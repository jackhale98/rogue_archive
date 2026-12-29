#!/usr/bin/env bash
# Fetches the pinned upstream source and says how to compile it. Sourced by
# build.sh and test-engine.sh, after upstream.sh and tools/ensure-emsdk.sh
# (which sets RA_CACHE).
#
# Sets: WORK, SRC, IA_SOURCES (paths relative to $SRC), IA_PORT_SOURCES (names
# in port/), IA_CPPFLAGS, IA_WRAP_LDFLAGS; defines ia_fetch, ia_stage and
# ia_compile.

WORK="$RA_CACHE/infra-arcana"
SRC="$WORK/src-$UPSTREAM_COMMIT"

# Only what the build reads: upstream's sounds, whose licences do not all allow
# this site to share them, and its logo and fonts (LICENSES.md) are not even
# downloaded.
ia_fetch() {
  if [ ! -d "$SRC/.git" ]; then
    rm -rf "$SRC"
    git clone --quiet --depth 1 --branch "$UPSTREAM_TAG" --filter=blob:none --no-checkout \
      "$UPSTREAM_REPO" "$SRC"
  fi
  git -C "$SRC" sparse-checkout set --no-cone \
    '/CMakeLists.txt' '/include/' '/src/' '/test/' \
    '/third_party/tinyxml2/' '/third_party/mINI-0.9.17/' \
    '/installed_files/*' '!/installed_files/audio/' \
    '!/installed_files/gfx/fonts/' '!/installed_files/gfx/images/'
  git -C "$SRC" checkout --quiet
  local actual
  actual="$(git -C "$SRC" rev-parse HEAD)"
  if [ "$actual" != "$UPSTREAM_COMMIT" ]; then
    echo "error: $UPSTREAM_TAG resolved to $actual, expected $UPSTREAM_COMMIT" >&2
    return 1
  fi
  git -C "$SRC" checkout --quiet -- .
  git -C "$SRC" clean --quiet -fdx
  local patch
  for patch in "$GAME_DIR"/patches/*.patch; do
    [ -e "$patch" ] || continue
    echo "Applying $(basename "$patch")"
    git -C "$SRC" apply --whitespace=nowarn "$patch"
  done

  # The date the game shows with its version (__DATE__): the source's own, so
  # that every build is the same.
  SOURCE_DATE_EPOCH="$(git -C "$SRC" log -1 --format=%ct)"
  export SOURCE_DATE_EPOCH

  # The sources upstream's CMakeLists.txt gives every target, without those the
  # port compiles through its own files (port/upstream-*.cpp).
  mapfile -t IA_SOURCES < <(
    sed -n '/^set(COMMON_SRC/,/^)/p; /^SET(SRC/,/^)/p' "$SRC/CMakeLists.txt" |
      grep -oE '(src|third_party)/[A-Za-z0-9_./-]+\.cpp' | sort -u |
      grep -vE '^src/(io[a-z_]*|audio|config|player_spells|main_menu|main)\.cpp$'
  )
  if [ "${#IA_SOURCES[@]}" -lt 120 ]; then
    echo "error: could not read the source list from upstream's CMakeLists.txt" >&2
    return 1
  fi
  local extra
  for extra in src/flash.cpp src/graphics_cycle.cpp; do
    printf '%s\n' "${IA_SOURCES[@]}" | grep -qx "$extra" || IA_SOURCES+=("$extra")
  done

  IA_CPPFLAGS=(
    -I"$GAME_DIR/port/sdl"
    -I"$GAME_DIR/port"
    -I"$SRC/include"
    -I"$SRC/third_party/tinyxml2"
    -isystem "$SRC/third_party/mINI-0.9.17/src/mini"
    -I"$SRC"
  )
}

IA_PORT_SOURCES=(
  io.cpp audio.cpp ask.cpp
  upstream-config.cpp upstream-player-spells.cpp upstream-main-menu.cpp
)

# The release flags of upstream's CMakeLists.txt.
IA_CXXFLAGS=(-std=c++17 -O2 -DNDEBUG -w)

# Functions of the game with one of the port's in front of them.
IA_WRAPPED=(
  _ZN6coords10gui_to_mapERK1P
  _ZN8viewport17get_map_view_areaEv
  _ZN5query9yes_or_noENSt3__28optionalIcEE16AllowSpaceCancel
  _ZN5query9yes_or_noENSt3__18optionalIcEE16AllowSpaceCancel
  _ZN5query3dirE11AllowCenter
  _ZN5query17wait_for_msg_moreEv
  _ZN5query18wait_for_key_pressEv
  _ZN5query16wait_for_confirmEv
  _ZN5query6letterEb
  _ZN13game_commands6to_cmdERKN2io9InputDataE
  _ZN3rnd4seedEv
)

# ia_compile <compiler> <object dir>: compiles the game and the port, at most
# RA_JOBS files at a time, and sets IA_OBJECTS.
ia_compile() {
  local compiler="$1" dir="$2" source object failed=0
  shift 2
  mkdir -p "$dir"
  IA_OBJECTS=()
  local jobs_max="${RA_JOBS:-$(nproc)}"
  for source in "${IA_SOURCES[@]}" src/main.cpp "${IA_PORT_SOURCES[@]/#/port/}"; do
    local path="$SRC/$source" flags=()
    case "$source" in
      port/*) path="$GAME_DIR/$source"; flags=(-fno-access-control) ;;
      src/main.cpp) flags=(-Dmain=ia_main) ;;
    esac
    object="$dir/$(echo "${source%.cpp}" | tr '/' '-').o"
    IA_OBJECTS+=("$object")
    if [ -n "${RA_KEEP_OBJECTS:-}" ] && [ "$object" -nt "$path" ]; then
      case "$source" in
        port/*) [ -z "$(find "$GAME_DIR/port" -name '*.h*' -newer "$object")" ] && continue ;;
        *) continue ;;
      esac
    fi
    "$compiler" "${IA_CPPFLAGS[@]}" "${IA_CXXFLAGS[@]}" "${flags[@]}" "$@" -c "$path" -o "$object" &
    while [ "$(jobs -rp | wc -l)" -ge "$jobs_max" ]; do wait -n || failed=1; done
  done
  while [ "$(jobs -rp | wc -l)" -gt 0 ]; do wait -n || failed=1; done
  [ "$failed" = 0 ]
}

# The files the game reads as it runs, as its own packages lay them out. The
# text is drawn by the page, so the font directory only holds a name that says
# how large the game's characters are (config.cpp reads the size from it).
ia_stage() {
  local stage="$1"
  rm -rf "$stage" && mkdir -p "$stage/gfx/fonts"
  cp -r "$SRC/installed_files/data" "$SRC/installed_files/manual.txt" "$stage/"
  : > "$stage/gfx/fonts/10x20_browser.png"
}
