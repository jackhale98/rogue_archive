/* SPDX-License-Identifier: BSD-3-Clause */
/*
 * What Rogue is doing, for the page (Rogue Archive); see rogue-archive.c.
 */
#ifndef ROGUE_ARCHIVE_H
#define ROGUE_ARCHIVE_H

/* curses-web.c: the host. */
void ra_screen(const char *json);
int ra_sheets_wanted(void);
int ra_save_wanted(void);

/* rogue-archive.c, called by wgetch() around a wait. */
/* Rogue waits for a key: describe what for (ra_screen), note a point to save. */
void ra_before_wait(void);
/* The page is hidden or closing (ra_save_wanted): keep the game in progress. */
void ra_keep_game(void);
/* How long to wait for a key before calling ra_keep_game(), or 0 to just wait. */
int ra_idle_ms(void);

#endif
