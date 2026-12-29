/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * A host (port/host.h) without a page: it plays the lines of a script, one for
 * each time the game waits, and prints what the game asked. The same script
 * runs natively and, through engine.mjs, in WebAssembly.
 *
 * A line has the events for one wait, with tabs between them: the type and up
 * to three numbers, or for EV_TEXT the words (engine.mjs, lineForNative). When
 * the script is over the program ends.
 */
#include "host.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int nlarn_main(int, char **);

static FILE *script;
static char line[4096], words[4096];
static char *next;
static uint32_t seed = 1;

static ra_cell *screen;
static int columns, lines;

static void print_character(uint32_t c)
{
    if (c < 0x80)
        putchar((int)(c ? c : ' '));
    else if (c < 0x800)
        printf("%c%c", (int)(0xc0 | c >> 6), (int)(0x80 | (c & 63)));
    else
        printf("%c%c%c", (int)(0xe0 | c >> 12), (int)(0x80 | (c >> 6 & 63)), (int)(0x80 | (c & 63)));
}

static void next_line(void)
{
    if (!fgets(line, sizeof line, script)) {
        puts("the script is over");
        for (int y = 0; y < lines; y++) {
            for (int x = 0; x < columns; x++)
                print_character(screen[y * columns + x].glyph);
            putchar('\n');
        }
        fflush(stdout);
        _Exit(0);
    }
    line[strcspn(line, "\n")] = '\0';
    next = line;
}

bool host_poll(ra_event *event)
{
    if (!next || !*next)
        return false;
    char *end = next + strcspn(next, "\t");
    char *following = *end ? end + 1 : end;
    *end = '\0';
    *event = (ra_event){0, 0, 0, 0};
    if (atoi(next) == EV_TEXT) {
        event->type = EV_TEXT;
        strcpy(words, strchr(next, ' ') ? strchr(next, ' ') + 1 : "");
    } else {
        sscanf(next, "%d %d %d %d", &event->type, &event->a, &event->b, &event->c);
    }
    next = following;
    return true;
}

void host_text(char *to, size_t size)
{
    snprintf(to, size, "%s", words);
}

void host_wait(int milliseconds)
{
    if (milliseconds < 0)
        next_line();
}

void host_sleep(int milliseconds)
{
    (void)milliseconds;
}

void host_screen(const ra_cell *cells, int width, int height, int x, int y)
{
    (void)x;
    (void)y;
    columns = width;
    lines = height;
    screen = realloc(screen, sizeof *cells * (size_t)(width * height));
    memcpy(screen, cells, sizeof *cells * (size_t)(width * height));
}

/* A sum of it is enough to compare. */
void host_map(const ra_cell *cells, int width, int height)
{
    static uint32_t before;
    uint32_t sum = 2166136261u;
    for (int i = 0; i < width * height; i++) {
        sum = (sum ^ cells[i].glyph) * 16777619u;
        sum = (sum ^ cells[i].fg) * 16777619u;
        sum = (sum ^ cells[i].bg) * 16777619u;
    }
    if (sum != before)
        printf("map %u\n", sum);
    before = sum;
}

void host_ask(const char *json, size_t length)
{
    printf("%.*s\n", (int)length, json);
    /* What was asked before the game broke down is worth having. */
    fflush(stdout);
}

uint32_t host_random(void)
{
    seed ^= seed << 13;
    seed ^= seed >> 17;
    seed ^= seed << 5;
    return seed;
}

/* 1 March 2024, noon. */
int64_t host_time(void)
{
    return 1709294400;
}

/* nlarn <script> <directory with lib> <the player's directory> <seed> (<name>|--resume) */
int main(int argc, char **argv)
{
    if (argc != 6) {
        fprintf(stderr, "usage: %s <script> <directory with lib> <the player's directory> <seed> (<name>|--resume)\n",
                argv[0]);
        return 2;
    }
    script = fopen(argv[1], "r");
    if (!script) {
        perror(argv[1]);
        return 2;
    }
    seed = (uint32_t)strtoul(argv[4], NULL, 10);
    setenv(strcmp(argv[5], "--resume") ? "RA_NAME" : "RA_RESUME", argv[5], 1);
    setenv("LC_ALL", "C.UTF-8", 1);
    char program[4096];
    snprintf(program, sizeof program, "%s/nlarn", argv[2]);
    char *args[] = {program, "--userdir", argv[3], NULL};
    return nlarn_main(3, args);
}
