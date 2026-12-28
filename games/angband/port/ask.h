/* SPDX-License-Identifier: GPL-2.0-only */
/* What the game is asking, for the page's own dialogs and buttons: see ask.c. */
#ifndef INCLUDED_RA_ASK_H
#define INCLUDED_RA_ASK_H

#include "h-basic.h"

/* The question or menu the game waits on now, as JSON; "" if it is none that
 * ask.c knows (the map, -more-, a page of its own). Call while waiting. */
const char *ask_json(void);

/* Puts the cursor of the menu on show on a row (its position in the menu), as
 * the arrow keys would; the caller sends Enter. False if that menu is gone or
 * the row can't be chosen. */
bool ask_pick(int serial, int row);

#endif
