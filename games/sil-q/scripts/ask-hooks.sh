#!/usr/bin/env bash
# How port/ask.c gets in front of Sil-Q's prompts, sourced by build.sh and
# test-engine.sh so that both builds are made the same way. Upstream's sources
# are not changed: each is compiled with port/ask-hooks.h included first,
# except util.c, which defines the prompts.

# Prints the compiler flags for one upstream source file, one per line.
# $2: the port directory.
ask_hook_flags() {
  case "$1" in
    util.c) return ;;
    object1.c) echo "-DRA_DEFINES_GET_ITEM" ;;
    obj-info.c) echo "-DRA_DEFINES_OBJECT_INFO" ;;
    files.c) echo "-DRA_DEFINES_SHOW_FILE" ;;
  esac
  echo "-I$2"
  echo "-include"
  echo "$2/ask-hooks.h"
}
