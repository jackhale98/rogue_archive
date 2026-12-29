// SPDX-License-Identifier: GPL-3.0-or-later
//
// What the game uses of ncurses, for a screen of 80 x 24 characters that is not
// a terminal (curses.cpp). The game's own curses.h includes this file, in
// ui_io.cpp only, after the system's headers: the system calls that file makes
// for the keyboard and the terminal are replaced here as well.
#ifndef RA_UMORIA_NCURSES_H
#define RA_UMORIA_NCURSES_H

#include <sys/time.h>
#include <sys/types.h>

struct WINDOW;
extern WINDOW *stdscr, *curscr;
extern int LINES, COLS;

#define ERR (-1)
#define OK 0

WINDOW *initscr();
WINDOW *newwin(int, int, int, int);
int endwin();

int addch(int);
int mvaddch(int y, int x, int);
int addstr(const char *);
int mvaddstr(int y, int x, const char *);
int move(int y, int x);
int clear();
int clrtobot();
int clrtoeol();
int overwrite(const WINDOW *from, WINDOW *to);
int refresh();
int wrefresh(WINDOW *);
int getch();

int ra_cursor_y(const WINDOW *);
int ra_cursor_x(const WINDOW *);
#define getyx(window, y, x) ((y) = ra_cursor_y(window), (x) = ra_cursor_x(window))

// A terminal's settings, which this screen does not have.
#define raw() OK
#define noecho() OK
#define nonl() OK
#define keypad(window, on) OK
#define touchwin(window) OK
#define mvcur(y, x, to_y, to_x) OK

// Whether a key is waiting. The game asks between the turns of a rest, a run or
// a repeated command.
int ra_select(int microseconds);
#define select(count, read, write, except, time) ra_select(int((time)->tv_usec))

// The terminal's bell, the only thing the game writes there itself.
ssize_t ra_bell(size_t);
#define write(file, text, count) ra_bell(count)

// The name for a character whose player enters none is the host's to say.
#define getlogin() getenv("LOGNAME")

// Nobody else's files are at stake.
#define setuid(user) 0
#define setgid(group) 0

#endif
