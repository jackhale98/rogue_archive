/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Keeps the game in its save file while it goes on.
 *
 * The game saves when its player leaves or changes the level, and iOS ends a
 * page without a word. So the page has the game written to its save file
 * whenever the player pauses (EV_KEEP), by the game's own game_save(), which
 * writes and changes nothing.
 */
#include "display.h"
#include "extdefs.h"
#include "game.h"
#include "port.h"

static bool written;
bool keep_now;

/* game_save() shows "Saving...." if there is a display. */
bool __real_display_available(void);
bool __wrap_display_available(void)
{
    return !keep_now && __real_display_available();
}

int __real_game_save(game *);
int __wrap_game_save(game *g)
{
    int ok = __real_game_save(g);
    written |= ok != 0;
    return ok;
}

bool keep_game(void)
{
#ifdef RA_NO_KEEP
    /* A test: the game that is not kept has to go the same way. */
    return false;
#endif
    keep_now = true;
    bool ok = __wrap_game_save(nlarn);
    keep_now = false;
    return ok;
}

bool keep_written(void)
{
    bool was = written;
    written = false;
    return was;
}
