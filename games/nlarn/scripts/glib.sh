#!/usr/bin/env bash
# GLib for WebAssembly: the library NLarn is written with, as its project
# publishes it, reduced to the files the game needs. Sourced by build.sh after
# sources.sh. The native build of the tests uses the system's GLib.
#
# GLib is configured with meson, which looks at the system it is built on. Here
# port/glib/config.h and the values below say the same for Emscripten.

GLIB_SRC="$WORK/glib-$GLIB_COMMIT"
GLIB_GEN="$WORK/glib-config"

# The files with what NLarn calls, and with what those call in turn. The linker
# leaves out what nothing reaches.
GLIB_SOURCES=(
  garray gcharset gconvert gdate genviron gerror gfileutils ggettext ghash
  gkeyfile glib-init glist gmain gmem gmessages goption gpattern gprintf gqsort
  gquark gqueue grefcount gslice gslist gstdio gstrfuncs gstring gtestutils
  gthread gthread-posix guniprop gutf8 gutils libcharset/localcharset
)

# Those that port/wasm/glib-calls.c stands in front of.
GLIB_WRAPPED=(
  g_array_sort g_ptr_array_sort g_list_sort g_list_insert_sorted
  g_slist_sort g_slist_insert_sorted g_list_free_full g_slist_free_full
  g_queue_clear_full g_queue_free_full
)
GLIB_WRAP_LDFLAGS=("${GLIB_WRAPPED[@]/#/-Wl,--wrap=}")

nlarn_glib_fetch() {
  if [ ! -d "$GLIB_SRC/.git" ]; then
    rm -rf "$GLIB_SRC" && mkdir -p "$GLIB_SRC"
    git -C "$GLIB_SRC" init --quiet
    git -C "$GLIB_SRC" remote add origin "$GLIB_REPO"
    git -C "$GLIB_SRC" fetch --quiet --depth 1 origin "$GLIB_COMMIT"
    git -C "$GLIB_SRC" checkout --quiet FETCH_HEAD
  fi
  local actual
  actual="$(git -C "$GLIB_SRC" rev-parse HEAD)"
  if [ "$actual" != "$GLIB_COMMIT" ]; then
    echo "error: $GLIB_SRC is at $actual, expected $GLIB_COMMIT" >&2
    return 1
  fi
  git -C "$GLIB_SRC" checkout --quiet -- .
}

nlarn_glib_configure() {
  local tool="$GLIB_SRC/tools/gen-visibility-macros.py" major minor micro
  IFS=. read -r major minor micro <<< "$GLIB_TAG"
  rm -rf "$GLIB_GEN" && mkdir -p "$GLIB_GEN/glib"
  cp "$GAME_DIR/port/glib/config.h" "$GLIB_GEN/"
  python3 -I "$tool" "$GLIB_TAG" versions-macros "$GLIB_SRC/glib/gversionmacros.h.in" \
    "$GLIB_GEN/glib/gversionmacros.h"
  python3 -I "$tool" "$GLIB_TAG" visibility-macros GLIB "$GLIB_GEN/glib/glib-visibility.h"
  # A 32-bit little-endian machine with POSIX threads' interface.
  sed -E \
    -e "s/@GLIB_MAJOR_VERSION@/$major/;s/@GLIB_MINOR_VERSION@/$minor/;s/@GLIB_MICRO_VERSION@/$micro/" \
    -e 's/@gint16@/short/;s/@gint16_modifier@/"h"/;s/@gint16_format@/"hi"/;s/@guint16_format@/"hu"/' \
    -e 's/@gint32@/int/;s/@gint32_modifier@/""/;s/@gint32_format@/"i"/;s/@guint32_format@/"u"/' \
    -e 's/@glib_extension@//;s/@gint64@/long long/;s/@gint64_constant@/(val##LL)/;s/@guint64_constant@/(val##ULL)/' \
    -e 's/@gint64_modifier@/"ll"/;s/@gint64_format@/"lli"/;s/@guint64_format@/"llu"/' \
    -e 's/@glib_void_p@/4/;s/@glib_long@/4/;s/@glib_size_t@/4/;s/@glib_ssize_t@/4/' \
    -e 's/@glib_size_type_define@/long/;s/@gsize_modifier@/"l"/;s/@gssize_modifier@/"l"/' \
    -e 's/@gsize_format@/"lu"/;s/@gssize_format@/"li"/;s/@glib_msize_type@/LONG/' \
    -e 's/@g_pollfd_format@/"%d"/;s/@glib_gpi_cast@/(gint)/;s/@glib_gpui_cast@/(guint)/' \
    -e 's/@glib_intptr_type_define@/int/;s/@gintptr_modifier@/""/;s/@gintptr_format@/"i"/;s/@guintptr_format@/"u"/' \
    -e 's/@glib_os@/#define G_OS_UNIX/;s/@glib_vacopy@//;s/@g_threads_impl_def@/POSIX/' \
    -e 's/@g_bs_native@/LE/;s/@g_bs_alien@/BE/;s/@glongbits@/32/;s/@gintbits@/32/;s/@gsizebits@/32/' \
    -e 's/@g_byte_order@/G_LITTLE_ENDIAN/;s/@g_module_suffix@/so/;s/@g_pid_type@/int/;s/@g_pid_format@/"i"/' \
    -e 's/@g_pollin@/1/;s/@g_pollout@/4/;s/@g_pollpri@/2/;s/@g_pollhup@/16/;s/@g_pollerr@/8/;s/@g_pollnval@/32/' \
    -e 's/@g_af_unix@/1/;s/@g_af_inet@/2/;s/@g_af_inet6@/10/;s/@g_msg_oob@/1/;s/@g_msg_peek@/2/;s/@g_msg_dontroute@/4/' \
    -e 's/@g_dir_separator@/\//;s/@g_searchpath_separator@/:/' \
    -e 's/^#mesondefine (GLIB_HAVE_ALLOCA_H|GLIB_USING_SYSTEM_PRINTF|G_ATOMIC_LOCK_FREE|GLIB_STATIC_COMPILATION)$/#define \1 1/' \
    -e 's/^#mesondefine (.*)$/\/* no \1 *\//' \
    -e 's/@[A-Z]*G_HAVE_GROWING_STACK@/0/' \
    "$GLIB_SRC/glib/glibconfig.h.in" > "$GLIB_GEN/glib/glibconfig.h"
  if grep '@[A-Za-z0-9_]*@' "$GLIB_GEN/glib/glibconfig.h"; then
    echo "error: GLib's glibconfig.h.in asks for something this script does not know" >&2
    return 1
  fi
}

# nlarn_glib_compile <C compiler> <object dir>. Sets GLIB_OBJECTS.
nlarn_glib_compile() {
  local compiler="$1" dir="$2" name failed=0
  mkdir -p "$dir"
  GLIB_OBJECTS=()
  for name in "${GLIB_SOURCES[@]}"; do
    GLIB_OBJECTS+=("$dir/$(basename "$name").o")
    "$compiler" -O2 -std=gnu99 -w -ffunction-sections -fdata-sections -ffile-prefix-map="$GLIB_SRC=glib" \
      -DG_LOG_DOMAIN='"GLib"' -DGLIB_COMPILATION -DG_DISABLE_CAST_CHECKS \
      -DLOCALEDIR='"/usr/share/locale"' -DLIBDIR='"/usr/lib"' \
      -I"$GLIB_GEN" -I"$GLIB_GEN/glib" -I"$GLIB_SRC" -I"$GLIB_SRC/glib" \
      -c "$GLIB_SRC/glib/$name.c" -o "$dir/$(basename "$name").o" &
    while [ "$(jobs -rp | wc -l)" -ge "${RA_JOBS:-$(nproc)}" ]; do wait -n || failed=1; done
  done
  while [ "$(jobs -rp | wc -l)" -gt 0 ]; do wait -n || failed=1; done
  [ "$failed" = 0 ]
}
