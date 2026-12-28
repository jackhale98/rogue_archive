/* SPDX-License-Identifier: GPL-2.0-only */
/* What the game is asking, for the page's own dialogs and buttons: see ask.c. */
#ifndef INCLUDED_RA_ASK_H
#define INCLUDED_RA_ASK_H

/* What the game waits on now, as JSON; "" for a map command or a wait that is
 * not the game's own (its -more-). Call while waiting. */
const char *ask_json(void);

/* An item chosen on the page: a slot of the inventory array, or ASK_FLOOR for
 * the item underfoot. Kept until the item prompt it is meant for asks. */
#define ASK_FLOOR 64
void ask_pick_item(int slot);

/* The keys that choose the item kept, if the game asks for one now and may
 * have it; 0 if there is nothing to answer. */
int ask_picked_keys(char keys[4]);

/* The keys that bring a line of the points screens (stats, skills) to so many
 * points added; and those that bring a menu's cursor to a line of the screen
 * and press a key there. 0 if the game asks nothing of the kind now. */
int ask_points_keys(int row, int added, char *keys, int max);
int ask_line_keys(int line, int key, char *keys, int max);

char ra_inkey(const char *func);
bool ra_get_com(const char *func, cptr prompt, char *command);
bool ra_get_check(cptr prompt);
int ra_get_check_other(cptr prompt, char other);
s16b ra_get_quantity(cptr prompt, int max);
bool ra_term_get_string(cptr prompt, char *buf, size_t len);
bool ra_askfor(char *buf, size_t len, bool name);
bool ra_get_item(int *item, cptr prompt, cptr none, int mode);
void ra_object_info_screen(const object_type *o_ptr);
void ra_note_info_screen(const object_type *o_ptr);
bool ra_show_buffer(cptr buffer, cptr what, int line);
bool ra_show_file(cptr name, cptr what, int line);

#endif
