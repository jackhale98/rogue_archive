/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * ncurses' panels as far as NLarn uses them: windows on top of each other.
 */
#ifndef RA_NLARN_PANEL_H
#define RA_NLARN_PANEL_H

#include "curses.h"

typedef struct ra_window PANEL; /* a window knows itself whether it is one */

PANEL *new_panel(WINDOW *);
int del_panel(PANEL *);
int hide_panel(PANEL *);
int show_panel(PANEL *);
int move_panel(PANEL *, int y, int x);
void update_panels(void);

#endif
