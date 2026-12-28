#!/usr/bin/env bash
# The prompts port/ask.c stands in front of, sourced by build.sh and
# test-engine.sh so that both builds are made the same way. Upstream's sources
# are not changed: each is compiled with these functions renamed to ask.c's,
# except the file that defines the function.

# upstream function, the file that defines it, the function in port/ask.c
ASK_HOOKS=(
  "menu_select ui-menu.c ra_menu_select"
  "menu_dynamic_select ui-menu.c ra_menu_dynamic_select"
  "textui_textblock_show ui-output.c ra_textblock_show"
  "textui_input_init ui-input.c ra_textui_input_init"
  "get_char ui-input.c ra_get_char"
  "get_com_ex ui-input.c ra_get_com_ex"
  "anykey ui-input.c ra_anykey"
  "askfor_aux ui-input.c ra_askfor_aux"
  "get_character_name ui-input.c ra_get_character_name"
  "use_store ui-store.c ra_use_store"
  "textui_do_birth ui-birth.c ra_textui_do_birth"
  "death_screen ui-death.c ra_death_screen"
)

# Prints the compiler flags for one upstream source file, one per line.
ask_hook_flags() {
  local hook name defined_in ours
  for hook in "${ASK_HOOKS[@]}"; do
    read -r name defined_in ours <<< "$hook"
    [ "$1" = "$defined_in" ] || echo "-D$name=$ours"
  done
  # The one kind of wait in each of these files: a menu's, a shop's "any other
  # key to accept", looking or targeting with the cursor on a square, the
  # character sheet's, and the help's (and the files the help opens).
  case "$1" in
    ui-menu.c) echo "-Dinkey_ex=ra_menu_inkey_ex" ;;
    ui-store.c) echo "-Dinkey=ra_store_inkey" ;;
    ui-target.c) echo "-Dinkey_m=ra_target_inkey_m" ;;
    ui-player.c) echo "-Dinkey_ex=ra_player_inkey_ex" ;;
    ui-help.c)
      echo "-Dinkey=ra_help_inkey"
      echo "-Dfile_open=ra_help_open"
      ;;
  esac
}
