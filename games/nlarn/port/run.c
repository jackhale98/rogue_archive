/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * One game is one run of the program: how it begins, and how it ends.
 */
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "host.h"
#include "port.h"
#include "setjmp.h"

static const char *setting(const char *name)
{
    const char *value = getenv(name);
    return value && *value ? value : NULL;
}

const char *run_name(void)
{
    return setting("RA_NAME");
}

bool run_resumed(void)
{
    return setting("RA_RESUME") != NULL;
}

void ra_game_over(void)
{
    exit(EXIT_SUCCESS);
}

/* The game seeds its numbers with the time since the machine was started. In a
 * browser that is the time since the page was opened, a few thousand
 * possibilities, so the four numbers it takes come from the browser. */
void __wrap_srandom(unsigned seed)
{
    (void)seed;
}

long __wrap_random(void)
{
    return (long)(host_random() & 0x7fffffff);
}

time_t __wrap_time(time_t *to)
{
    time_t now = (time_t)host_time();
    if (to)
        *to = now;
    return now;
}
