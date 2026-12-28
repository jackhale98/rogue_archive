/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Conformance harness host for Sil-Q: the bridge port/main-web.c expects
 * (normally JavaScript in the worker), written in C, so the same display
 * module and game objects run natively and in WebAssembly (Node).
 *
 * - Keys come from RA_REPLAY_KEYS (comma-separated key codes, or the answers
 *   of port/main-web.c's RA_*), one each time the game waits for input, as a
 *   player typing. "a+b": both at once, as a command with its item.
 * - At every wait the screen (text, a hash of its colours, the cursor) and the
 *   state snapshot are printed to stdout; messages are printed as they arrive.
 *   When the keys run out the run ends.
 * - The clock and process id are fixed, so the game's random seed
 *   (dungeon.c: time(NULL) mutated by getpid()) is the same in both builds.
 *
 * - Natively, the account is hidden as the browser has none: Sil names a new
 *   character after the account name (Emscripten's getpwuid finds no user)
 *   and its savefile after the user id (Emscripten's getuid is 0).
 *
 * Not deployed.
 */
#include <pwd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

typedef unsigned char byte;

static int *keys = NULL;
/* The key after this one comes with it. */
static char *joined = NULL;
static int key_count = 0;
static int key_next = 0;
static int armed = 0;
static int frame_count = 0;

static byte last_cells[160 * 64 * 2];
static int last_cols = 0, last_rows = 0, last_cx = 0, last_cy = 0, last_cursor = 0;
static int last_state[128];
static int last_state_len = 0;

time_t time(time_t *t)
{
    if (t)
        *t = 1000000000;
    return 1000000000;
}

pid_t getpid(void)
{
    return 4242;
}

#ifndef __EMSCRIPTEN__
struct passwd *getpwuid(uid_t uid)
{
    (void)uid;
    return NULL;
}

/* Savefiles are named "<uid>.<name>"; Emscripten's getuid is 0. */
uid_t getuid(void)
{
    return 0;
}
#endif

static void load_keys(void)
{
    if (keys)
        return;
    const char *spec = getenv("RA_REPLAY_KEYS");
    if (!spec)
        spec = "";
    keys = calloc(strlen(spec) + 1, sizeof(int));
    joined = calloc(strlen(spec) + 1, 1);
    const char *p = spec;
    while (*p)
    {
        char *end;
        long code = strtol(p, &end, 10);
        if (end == p)
            break;
        joined[key_count] = *end == '+';
        keys[key_count++] = (int)code;
        p = (*end == ',' || *end == '+') ? end + 1 : end;
    }
}

void ra_present(const byte *cells, int cols, int rows, int cx, int cy, int cursor,
                const int *state, int stateLen)
{
    memcpy(last_cells, cells, (size_t)cols * rows * 2);
    last_cols = cols;
    last_rows = rows;
    last_cx = cx;
    last_cy = cy;
    last_cursor = cursor;
    last_state_len = stateLen < 128 ? stateLen : 128;
    memcpy(last_state, state, sizeof(int) * last_state_len);
}

/* What the game asks at this wait (port/ask.c), printed before its screen. */
static char *last_ask = NULL;

static void dump_frame(void)
{
    unsigned int hash = 2166136261u;
    if (last_ask)
        printf("ask %s\n", last_ask);
    printf("== frame %d cursor %d,%d,%d state", frame_count++, last_cx, last_cy, last_cursor);
    for (int i = 0; i < last_state_len; i++)
        printf(" %d", last_state[i]);
    printf("\n");
    for (int y = 0; y < last_rows; y++)
    {
        char line[161];
        int end = 0;
        for (int x = 0; x < last_cols; x++)
        {
            byte ch = last_cells[(y * last_cols + x) * 2];
            line[x] = (ch >= 32 && ch < 127) ? (char)ch : '?';
            if (ch != ' ')
                end = x + 1;
            hash = (hash ^ last_cells[(y * last_cols + x) * 2 + 1]) * 16777619u;
        }
        line[end] = '\0';
        if (end)
            printf("%02d|%s\n", y, line);
    }
    printf("colours %08x\n", hash);
}

void ra_ask(const char *json)
{
    free(last_ask);
    last_ask = *json ? strdup(json) : NULL;
}

int ra_save_request(void)
{
    return 0;
}

void ra_saved(int ok)
{
    (void)ok;
}

int ra_option_request(void)
{
    return 0;
}

int ra_poll_key(void)
{
    load_keys();
    if (!armed || key_next >= key_count)
        return 0;
    armed = joined[key_next];
    return keys[key_next++];
}

void ra_wait_for_key(void)
{
    load_keys();
    dump_frame();
    if (key_next >= key_count)
    {
        printf("== end after %d keys\n", key_count);
        fflush(stdout);
        _exit(0);
    }
    armed = 1;
}

void ra_flush_keys(void)
{
    /* Keys are handed over one per wait, so there is never a queue to drop. */
}

void ra_sleep(int ms)
{
    (void)ms;
}

void ra_service(void)
{
}

void ra_palette(const byte *table, int count)
{
    (void)table;
    (void)count;
}

void ra_message(int repeat, const char *text, int color)
{
    printf("%s %d %s\n", repeat ? "msg-repeat" : "msg", color, text);
}
