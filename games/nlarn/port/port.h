/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * How the files of the port work together.
 */
#ifndef RA_NLARN_PORT_H
#define RA_NLARN_PORT_H

#include <glib.h>
#include <stdbool.h>

#include "curses.h"
#include "host.h"

/* terminal.c */
char *terminal_row(WINDOW *, int y, int from, int to); /* its text, without spaces at the end */
int terminal_height(const WINDOW *);
int terminal_width(const WINDOW *);
unsigned terminal_id(const WINDOW *); /* no two windows of a game have the same */
bool terminal_exists(unsigned id);       /* whether the window with this id is still open */
bool terminal_bell(void);                  /* whether it rang since the last time */
void terminal_push(int code, bool special); /* a key, after those that wait already */
void terminal_click(int x, int y);

/* ask.c. The game waits in this window, and no key is left: either the answer
 * the player gave goes on (true: there are keys now), or the player is asked. */
bool ask_go_on(WINDOW *);
void ask_again(WINDOW *);   /* sends the question, once more if it was sent */
void ask_answer(const ra_event *);
void ask_passed(int code);  /* a key goes to the game */
void ask_cursor(int y, int x); /* the game shows its cursor on this square of the map */
extern bool ask_dead;       /* the game is over, and its score is in the list */

/* scene.c: what the player knows of the character and what is around. */
void scene_status(GString *);
void scene_around(GString *);
struct item;
void scene_item(GString *, struct item *, bool shop, bool details);

/* keep.c: writes the save file and changes nothing. */
bool keep_game(void);
extern bool keep_now; /* the game writes its file for keep_game() */
bool keep_written(void); /* whether the file was written since the last time */

/* run.c: how the page started this game. */
const char *run_name(void); /* of a new character; NULL: the game asks */
bool run_resumed(void);     /* a character goes on */

/* JSON. Commas come by themselves. */
void json_open(GString *, const char *key, char bracket); /* key: NULL in a list */
void json_close(GString *, char bracket);
void json_text(GString *, const char *key, const char *words);
void json_plain(GString *, const char *key, const char *words); /* without the game's colour marks */
void json_number(GString *, const char *key, gint64);
void json_true(GString *, const char *key); /* what is false is left out */

#endif
