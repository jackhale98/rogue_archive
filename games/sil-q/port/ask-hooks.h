/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Puts port/ask.c in front of Sil-Q's prompts without changing its sources:
 * scripts/ask-hooks.sh has the compiler include this file first in every
 * upstream source except util.c, where the prompts are defined. After the
 * game's own declarations, each call below goes to ask.c, which notes what is
 * being asked and calls the game's function. A wait for a key (inkey) also
 * says which function waits (__func__), as most of Sil's menus are functions
 * that draw and read a key.
 */
#ifndef INCLUDED_RA_ASK_HOOKS_H
#define INCLUDED_RA_ASK_HOOKS_H

#include "angband.h"

#include "ask.h"

#define inkey() ra_inkey(__func__)
#define get_com(prompt, command) ra_get_com(__func__, prompt, command)
#define get_check(prompt) ra_get_check(prompt)
#define get_check_other(prompt, other) ra_get_check_other(prompt, other)
#define get_quantity(prompt, max) ra_get_quantity(prompt, max)
#define term_get_string(prompt, buf, len) ra_term_get_string(prompt, buf, len)
#define askfor_aux(buf, len) ra_askfor(buf, len, FALSE)
#define askfor_name(buf, len) ra_askfor(buf, len, TRUE)

/* Not in the file that defines the function (scripts/ask-hooks.sh). */
#ifndef RA_DEFINES_GET_ITEM
#define get_item(item, prompt, none, mode) ra_get_item(item, prompt, none, mode)
#endif
#ifndef RA_DEFINES_OBJECT_INFO
#define object_info_screen(o_ptr) ra_object_info_screen(o_ptr)
#define note_info_screen(o_ptr) ra_note_info_screen(o_ptr)
#endif
#ifndef RA_DEFINES_SHOW_FILE
#define show_buffer(buffer, what, line) ra_show_buffer(buffer, what, line)
#define show_file(name, what, line) ra_show_file(name, what, line)
#endif

#endif
