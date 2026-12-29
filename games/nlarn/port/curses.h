/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The part of ncurses NLarn uses, on a screen in memory (terminal.c). Found
 * before the system's through the include path. The numbers of the keys and
 * attributes are ncurses' own: the game prints some of them, combines others.
 */
#ifndef RA_NLARN_CURSES_H
#define RA_NLARN_CURSES_H

#include <stdarg.h>
#include <stdbool.h>
#include <wchar.h>

/* The game asks for the mouse in ncurses' way if this is defined. */
#define NCURSES_VERSION "6.4"

#ifndef TRUE
#define TRUE 1
#define FALSE 0
#endif
#define OK 0
#define ERR (-1)

typedef unsigned int chtype;
typedef chtype attr_t;
typedef unsigned int mmask_t;

typedef struct ra_window WINDOW;

typedef struct {
    attr_t attr;
    wchar_t chars[5];
    int ext_color;
} cchar_t;

typedef struct {
    short id;
    int x, y, z;
    mmask_t bstate;
} MEVENT;

extern WINDOW *stdscr, *curscr;
extern int LINES, COLS;

/* A character has 8 bits, its colours have 8 bits, the rest is attributes. */
#define A_CHARTEXT 0xffu
#define A_COLOR 0xff00u
#define A_STANDOUT (1u << 16)
#define A_REVERSE (1u << 18)
#define A_BLINK (1u << 19)
#define A_BOLD (1u << 21)
#define A_ALTCHARSET (1u << 22)
#define WA_REVERSE A_REVERSE
#define COLOR_PAIR(n) (((chtype)(n) << 8) & A_COLOR)
#define PAIR_NUMBER(a) ((int)(((a)&A_COLOR) >> 8))

/* The letters stand for lines, as on a VT100. */
#define ACS_LRCORNER ('j' | A_ALTCHARSET)
#define ACS_URCORNER ('k' | A_ALTCHARSET)
#define ACS_ULCORNER ('l' | A_ALTCHARSET)
#define ACS_LLCORNER ('m' | A_ALTCHARSET)
#define ACS_HLINE ('q' | A_ALTCHARSET)
#define ACS_VLINE ('x' | A_ALTCHARSET)

#define KEY_CODE_YES 0400
#define KEY_DOWN 0402
#define KEY_UP 0403
#define KEY_LEFT 0404
#define KEY_RIGHT 0405
#define KEY_HOME 0406
#define KEY_BACKSPACE 0407
#define KEY_F(n) (0410 + (n))
#define KEY_DC 0512
#define KEY_IC 0513
#define KEY_NPAGE 0522
#define KEY_PPAGE 0523
#define KEY_ENTER 0527
#define KEY_A1 0534
#define KEY_A3 0535
#define KEY_B2 0536
#define KEY_C1 0537
#define KEY_C3 0540
#define KEY_END 0550
#define KEY_MOUSE 0631
#define KEY_RESIZE 0632

/* Five bits for each button, as ncurses has them. */
#define RA_BUTTON(button, bit) ((mmask_t)(bit) << (((button)-1) * 5))
#define BUTTON1_RELEASED RA_BUTTON(1, 1)
#define BUTTON1_PRESSED RA_BUTTON(1, 2)
#define BUTTON1_CLICKED RA_BUTTON(1, 4)
#define BUTTON3_PRESSED RA_BUTTON(3, 2)
#define BUTTON3_CLICKED RA_BUTTON(3, 4)
#define BUTTON4_PRESSED RA_BUTTON(4, 2)
#define BUTTON5_PRESSED RA_BUTTON(5, 2)
#define REPORT_MOUSE_POSITION (1u << 28)

WINDOW *initscr(void);
int endwin(void);
WINDOW *newwin(int lines, int columns, int y, int x);
int delwin(WINDOW *);
int getmaxx(const WINDOW *);
int getcurx(const WINDOW *);

int wmove(WINDOW *, int y, int x);
int waddch(WINDOW *, chtype);
int waddnstr(WINDOW *, const char *, int);
int wadd_wch(WINDOW *, const cchar_t *);
int setcchar(cchar_t *, const wchar_t *, attr_t, short pair, const void *);
int wprintw(WINDOW *, const char *, ...) __attribute__((format(printf, 2, 3)));
int mvwprintw(WINDOW *, int y, int x, const char *, ...) __attribute__((format(printf, 4, 5)));
int printw(const char *, ...) __attribute__((format(printf, 1, 2)));
int mvprintw(int y, int x, const char *, ...) __attribute__((format(printf, 3, 4)));
int wclrtoeol(WINDOW *);
int wclear(WINDOW *);
int whline(WINDOW *, chtype, int);
int wvline(WINDOW *, chtype, int);
int wborder(WINDOW *, chtype, chtype, chtype, chtype, chtype, chtype, chtype, chtype);
int wbkgd(WINDOW *, chtype);
int wattron(WINDOW *, attr_t);
int wattroff(WINDOW *, attr_t);
int mvwchgat(WINDOW *, int y, int x, int n, attr_t, short pair, const void *);

#define move(y, x) wmove(stdscr, y, x)
#define clear() wclear(stdscr)
#define clrtoeol() wclrtoeol(stdscr)
#define attron(a) wattron(stdscr, a)
#define attroff(a) wattroff(stdscr, a)
#define mvwaddch(w, y, x, c) (wmove(w, y, x) == ERR ? ERR : waddch(w, c))
#define mvaddch(y, x, c) mvwaddch(stdscr, y, x, c)
#define mvwhline(w, y, x, c, n) (wmove(w, y, x) == ERR ? ERR : whline(w, c, n))
#define mvhline(y, x, c, n) mvwhline(stdscr, y, x, c, n)
#define mvwvline(w, y, x, c, n) (wmove(w, y, x) == ERR ? ERR : wvline(w, c, n))
#define mvvline(y, x, c, n) mvwvline(stdscr, y, x, c, n)

int wrefresh(WINDOW *);
int doupdate(void);
int napms(int);
int beep(void);
int flash(void);
int curs_set(int);

int start_color(void);
int init_color(int, int, int, int);
int init_pair(int, int, int);

int wgetch(WINDOW *);
int wget_wch(WINDOW *, wint_t *);
int ungetch(int);
int flushinp(void);
void wtimeout(WINDOW *, int);
int getmouse(MEVENT *);

/* How a real terminal is set up; a screen in memory has nothing to do here. */
static inline int ra_nothing(void) { return OK; }
#define raw() ra_nothing()
#define noecho() ra_nothing()
#define keypad(w, on) ((void)(w), ra_nothing())
#define meta(w, on) ra_nothing()
#define set_escdelay(ms) ra_nothing()
#define mousemask(mask, old) ((void)(mask), ra_nothing())
#define mouseinterval(ms) ra_nothing()

#endif
