/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * What the port needs from the program around it. host-web.c is the browser's
 * (and Node's) version, tests/conformance/host-script.c the native one that
 * plays a script.
 */
#ifndef RA_NLARN_HOST_H
#define RA_NLARN_HOST_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* What the player does. a, b and c are explained with each. */
typedef enum {
    EV_KEY = 1, /* a: a character, or one of curses.h's KEY_... if b */
    EV_MOUSE,   /* column a, row b, buttons c (BUTTON1_PRESSED and so on) */
    EV_KEEP,    /* write the save file, and go on */
    EV_SCORES,  /* show the hall of fame, which only the main menu has */
    /* Answers to a question as ask.c describes it, instead of keys: */
    EV_CHOOSE, /* the option a, or the item or spell a of a list */
    EV_ACT,    /* the item a of a list, and the key b of what to do with it */
    EV_COUNT,  /* the number a */
    EV_TEXT,   /* host_text() has it */
    EV_AIM,    /* the position a, b */
} ra_event_type;

typedef struct {
    int type, a, b, c;
} ra_event;

/* One square of a screen: a character and its colours, 0xRRGGBB. The highest
 * bit of the background says that it blinks. */
typedef struct {
    uint32_t glyph, fg, bg;
} ra_cell;

/* The next event, without waiting. */
bool host_poll(ra_event *);

/* The words of the last EV_TEXT, UTF-8, with a zero at the end. */
void host_text(char *to, size_t size);

/* Waits for an event, at most this many milliseconds (-1: as long as it takes). */
void host_wait(int milliseconds);

/* Lets this much time pass. */
void host_sleep(int milliseconds);

/* The whole screen with its windows, and the cursor (hidden: x is -1). */
void host_screen(const ra_cell *, int columns, int lines, int cursor_x, int cursor_y);

/* The map alone, without the windows in front of it. */
void host_map(const ra_cell *, int columns, int lines);

/* The game waits for the player: what it asks, the messages since the last
 * wait and what the player sees, as JSON (ask.c), UTF-8. */
void host_ask(const char *json, size_t length);

/* 32 bits nobody can guess, for a new game; the same ones in each game of a
 * test. And the time, which a test holds still too. */
uint32_t host_random(void);
int64_t host_time(void);

#endif
