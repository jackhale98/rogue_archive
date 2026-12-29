/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * port/host.h for WebAssembly: host-web.js does the part that needs the page.
 */
#include "host.h"

#include <stdlib.h>
#include <string.h>

int nlarn_main(int, char **);

int ra_poll(int *);
void ra_text(char *, int);
void ra_wait(int milliseconds, int sleep);
void ra_cells(int map, const void *, int columns, int lines, int x, int y);
void ra_ask(const char *, int);
unsigned ra_random(void);
double ra_time(void);

bool host_poll(ra_event *event)
{
    int words[4];
    if (!ra_poll(words))
        return false;
    *event = (ra_event){words[0], words[1], words[2], words[3]};
    return true;
}

void host_text(char *to, size_t size)
{
    ra_text(to, (int)size);
}

void host_wait(int milliseconds)
{
    ra_wait(milliseconds, 0);
}

void host_sleep(int milliseconds)
{
    ra_wait(milliseconds, 1);
}

/* The page hears of a screen only if it changed. */
static void send(int map, const ra_cell *cells, int columns, int lines, int x, int y)
{
    static ra_cell *shown[2];
    static int at_x[2], at_y[2];
    size_t size = sizeof *cells * (size_t)(columns * lines);
    if (!shown[map])
        shown[map] = calloc(1, size);
    if (memcmp(shown[map], cells, size) == 0 && at_x[map] == x && at_y[map] == y)
        return;
    memcpy(shown[map], cells, size);
    at_x[map] = x;
    at_y[map] = y;
    ra_cells(map, cells, columns, lines, x, y);
}

void host_screen(const ra_cell *cells, int columns, int lines, int x, int y)
{
    send(0, cells, columns, lines, x, y);
}

void host_map(const ra_cell *cells, int columns, int lines)
{
    send(1, cells, columns, lines, 0, 0);
}

void host_ask(const char *json, size_t length)
{
    ra_ask(json, (int)length);
}

uint32_t host_random(void)
{
    return ra_random();
}

int64_t host_time(void)
{
    return (int64_t)ra_time();
}

/* [name of a new character], or "--resume": the save file is there. */
int main(int argc, char **argv)
{
    char *args[] = {"/nlarn/nlarn", "--userdir", "/user", NULL};
    if (argc > 1)
        setenv(strcmp(argv[1], "--resume") ? "RA_NAME" : "RA_RESUME", argv[1], 1);
    /* A character's memorial goes to the player's home directory. */
    setenv("HOME", "/memorials", 1);
    setenv("LANG", "C.UTF-8", 1);
    return nlarn_main(3, args);
}
