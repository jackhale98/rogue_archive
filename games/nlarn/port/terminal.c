/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The part of ncurses and its panels the game uses (curses.h, panel.h), on a
 * screen in memory. The page gets the screen whenever the game waits.
 */
#include "curses.h"

#include <glib.h>
#include <stdlib.h>
#include <string.h>

#include "host.h"
#include "panel.h"
#include "port.h"

#include "map.h"

enum { ROWS = 28, COLUMNS = 90 };

typedef struct {
    gunichar ch;
    attr_t attr; /* with the colours */
} square;

struct ra_window {
    int y, x, h, w, cy, cx;
    unsigned id;
    attr_t attr, background;
    int timeout;
    square *at;
};

static square screen_squares[ROWS * COLUMNS];
static WINDOW screen = {.h = ROWS, .w = COLUMNS, .timeout = -1, .at = screen_squares};
WINDOW *stdscr = &screen, *curscr = &screen;
int LINES = ROWS, COLS = COLUMNS;

static GPtrArray *panels; /* the last is in front */
static WINDOW *cursor_in = &screen;
static int cursor_shape;
static bool bell;

/* *** colours *** */

static guint32 palette[256];
static struct {
    guint8 fg, bg;
} pairs[256];

static void palette_init(void)
{
    /* The colours of a terminal with 256: 16 of its own, a cube, greys. */
    static const guint32 own[16] = {0x000000, 0x800000, 0x008000, 0x808000, 0x000080, 0x800080,
                                    0x008080, 0xc0c0c0, 0x808080, 0xff0000, 0x00ff00, 0xffff00,
                                    0x0000ff, 0xff00ff, 0x00ffff, 0xffffff};
    static const guint8 step[6] = {0, 95, 135, 175, 215, 255};
    memcpy(palette, own, sizeof own);
    for (int i = 0; i < 216; i++)
        palette[16 + i] = step[i / 36] << 16 | step[i / 6 % 6] << 8 | step[i % 6];
    for (int i = 0; i < 24; i++)
        palette[232 + i] = (guint32)(8 + 10 * i) * 0x10101;
    /* What has no colour of its own is light grey on black. */
    pairs[0].fg = 7;
}

int start_color(void)
{
    return OK;
}

int init_color(int colour, int red, int green, int blue)
{
    if (colour < 0 || colour > 255)
        return ERR;
#define PART(n) ((guint32)((n)*255 + 500) / 1000)
    palette[colour] = PART(red) << 16 | PART(green) << 8 | PART(blue);
#undef PART
    return OK;
}

int init_pair(int pair, int fg, int bg)
{
    if (pair < 1 || pair > 255)
        return ERR;
    pairs[pair].fg = (guint8)fg;
    pairs[pair].bg = (guint8)bg;
    return OK;
}

/* *** windows *** */

WINDOW *initscr(void)
{
    palette_init();
    panels = g_ptr_array_new();
    wclear(stdscr);
    return stdscr;
}

int endwin(void)
{
    return OK;
}

WINDOW *newwin(int lines, int columns, int y, int x)
{
    static unsigned windows;
    WINDOW *window = g_new0(WINDOW, 1);
    window->h = MAX(lines, 1);
    window->w = MAX(columns, 1);
    window->y = y;
    window->x = x;
    window->id = ++windows;
    window->timeout = -1;
    window->at = g_new0(square, window->h * window->w);
    wclear(window);
    return window;
}

int delwin(WINDOW *window)
{
    if (cursor_in == window)
        cursor_in = stdscr;
    g_free(window->at);
    g_free(window);
    return OK;
}

int getmaxx(const WINDOW *window)
{
    return window->w;
}

int getcurx(const WINDOW *window)
{
    return window->cx;
}

int terminal_height(const WINDOW *window)
{
    return window->h;
}

int terminal_width(const WINDOW *window)
{
    return window->w;
}

unsigned terminal_id(const WINDOW *window)
{
    return window->id;
}

bool terminal_exists(unsigned id)
{
    for (guint i = 0; panels && i < panels->len; i++)
        if (((WINDOW *)g_ptr_array_index(panels, i))->id == id)
            return true;
    return false;
}

char *terminal_row(WINDOW *window, int y, int from, int to)
{
    GString *text = g_string_new(NULL);
    for (int x = from; x < to; x++)
        g_string_append_unichar(text, window->at[y * window->w + x].ch);
    return g_strchomp(g_string_free(text, false));
}

PANEL *new_panel(WINDOW *window)
{
    g_ptr_array_add(panels, window);
    return window;
}

int hide_panel(PANEL *panel)
{
    return g_ptr_array_remove(panels, panel) ? OK : ERR;
}

int del_panel(PANEL *panel)
{
    hide_panel(panel);
    return OK;
}

int show_panel(PANEL *panel)
{
    hide_panel(panel);
    g_ptr_array_add(panels, panel);
    return OK;
}

int move_panel(PANEL *panel, int y, int x)
{
    panel->y = y;
    panel->x = x;
    return OK;
}

void update_panels(void) {}

/* *** writing *** */

/* What a window adds to a character: its background's colours and attributes
 * where the character has none. */
static attr_t rendered(const WINDOW *window, attr_t attr)
{
    attr_t both = attr | window->attr;
    attr_t colour = attr & A_COLOR;
    if (!colour)
        colour = window->attr & A_COLOR;
    if (!colour)
        colour = window->background & A_COLOR;
    return (both & ~(A_COLOR | A_CHARTEXT)) | colour;
}

int wmove(WINDOW *window, int y, int x)
{
    if (y < 0 || y >= window->h || x < 0 || x >= window->w)
        return ERR;
    window->cy = y;
    window->cx = x;
    return OK;
}

static int put(WINDOW *window, gunichar ch, attr_t attr)
{
    if (ch == '\n') {
        wclrtoeol(window);
        window->cx = 0;
        if (window->cy + 1 >= window->h)
            return ERR;
        window->cy++;
        return OK;
    }
    if (g_unichar_iszerowidth(ch))
        return OK;
    square *at = &window->at[window->cy * window->w + window->cx];
    at->ch = g_unichar_isprint(ch) ? ch : ' ';
    at->attr = rendered(window, attr);
    if (window->cx + 1 < window->w) {
        window->cx++;
    } else if (window->cy + 1 < window->h) {
        window->cx = 0;
        window->cy++;
    } else {
        return ERR;
    }
    return OK;
}

static gunichar shape(chtype ch)
{
    if (!(ch & A_ALTCHARSET))
        return ch & A_CHARTEXT;
    switch (ch & A_CHARTEXT) {
    case 'j': return 0x2518;
    case 'k': return 0x2510;
    case 'l': return 0x250c;
    case 'm': return 0x2514;
    case 'q': return 0x2500;
    case 'x': return 0x2502;
    default: return ' ';
    }
}

int waddch(WINDOW *window, chtype ch)
{
    return put(window, shape(ch), ch & ~(A_CHARTEXT | A_ALTCHARSET));
}

int setcchar(cchar_t *to, const wchar_t *chars, attr_t attr, short pair, const void *more)
{
    (void)more;
    memset(to, 0, sizeof *to);
    to->chars[0] = chars[0];
    to->attr = attr;
    to->ext_color = pair;
    return OK;
}

int wadd_wch(WINDOW *window, const cchar_t *ch)
{
    return put(window, (gunichar)ch->chars[0], (ch->attr & ~A_COLOR) | COLOR_PAIR(ch->ext_color));
}

int waddnstr(WINDOW *window, const char *text, int bytes)
{
    const char *end = text + (bytes < 0 ? (int)strlen(text) : bytes);
    while (text < end) {
        gunichar ch = g_utf8_get_char_validated(text, end - text);
        if (ch >= 0xfffffffe)
            ch = (guchar)*text++;
        else
            text = g_utf8_next_char(text);
        if (put(window, ch, 0) == ERR)
            return ERR;
    }
    return OK;
}

static int print(WINDOW *window, const char *format, va_list values)
{
    char *text = g_strdup_vprintf(format, values);
    int result = waddnstr(window, text, -1);
    g_free(text);
    return result;
}

#define PRINT(window)                                                                              \
    va_list values;                                                                                \
    va_start(values, format);                                                                      \
    int result = print(window, format, values);                                                    \
    va_end(values);                                                                                \
    return result

int wprintw(WINDOW *window, const char *format, ...)
{
    PRINT(window);
}

int printw(const char *format, ...)
{
    PRINT(stdscr);
}

int mvwprintw(WINDOW *window, int y, int x, const char *format, ...)
{
    if (wmove(window, y, x) == ERR)
        return ERR;
    PRINT(window);
}

int mvprintw(int y, int x, const char *format, ...)
{
    if (wmove(stdscr, y, x) == ERR)
        return ERR;
    PRINT(stdscr);
}

int wclrtoeol(WINDOW *window)
{
    for (int x = window->cx; x < window->w; x++)
        window->at[window->cy * window->w + x] = (square){' ', window->background};
    return OK;
}

int wclear(WINDOW *window)
{
    for (int i = 0; i < window->h * window->w; i++)
        window->at[i] = (square){' ', window->background};
    window->cy = window->cx = 0;
    return OK;
}

int wbkgd(WINDOW *window, chtype background)
{
    window->background = background & ~A_CHARTEXT;
    for (int i = 0; i < window->h * window->w; i++)
        if (!(window->at[i].attr & A_COLOR))
            window->at[i].attr |= window->background;
    return OK;
}

static void set(WINDOW *window, int y, int x, chtype ch)
{
    if (y >= 0 && y < window->h && x >= 0 && x < window->w)
        window->at[y * window->w + x] =
            (square){shape(ch), rendered(window, ch & ~(A_CHARTEXT | A_ALTCHARSET))};
}

int whline(WINDOW *window, chtype ch, int n)
{
    for (int i = 0; i < n; i++)
        set(window, window->cy, window->cx + i, ch);
    return OK;
}

int wvline(WINDOW *window, chtype ch, int n)
{
    for (int i = 0; i < n; i++)
        set(window, window->cy + i, window->cx, ch);
    return OK;
}

int wborder(WINDOW *window, chtype left, chtype right, chtype top, chtype bottom, chtype top_left,
            chtype top_right, chtype bottom_left, chtype bottom_right)
{
    int h = window->h - 1, w = window->w - 1;
    for (int x = 1; x < w; x++) {
        set(window, 0, x, top);
        set(window, h, x, bottom);
    }
    for (int y = 1; y < h; y++) {
        set(window, y, 0, left);
        set(window, y, w, right);
    }
    set(window, 0, 0, top_left);
    set(window, 0, w, top_right);
    set(window, h, 0, bottom_left);
    set(window, h, w, bottom_right);
    return OK;
}

int wattron(WINDOW *window, attr_t attr)
{
    if (attr & A_COLOR)
        window->attr &= ~A_COLOR;
    window->attr |= attr;
    return OK;
}

int wattroff(WINDOW *window, attr_t attr)
{
    if (attr & A_COLOR)
        window->attr &= ~A_COLOR;
    window->attr &= ~(attr & ~A_COLOR);
    return OK;
}

int mvwchgat(WINDOW *window, int y, int x, int n, attr_t attr, short pair, const void *more)
{
    (void)more;
    if (wmove(window, y, x) == ERR)
        return ERR;
    for (int i = x; i < window->w && (n < 0 || i < x + n); i++)
        window->at[y * window->w + i].attr = (attr & ~A_COLOR) | COLOR_PAIR(pair);
    if (window == stdscr && attr & A_STANDOUT)
        ask_cursor(y, x);
    return OK;
}

int wrefresh(WINDOW *window)
{
    cursor_in = window;
    return OK;
}

/* *** the page's side *** */

static ra_cell coloured(square at)
{
    guint32 fg = palette[pairs[PAIR_NUMBER(at.attr)].fg], bg = palette[pairs[PAIR_NUMBER(at.attr)].bg];
    if (at.attr & (A_REVERSE | A_STANDOUT)) {
        guint32 other = fg;
        fg = bg;
        bg = other;
    }
    return (ra_cell){at.ch, fg, bg | (at.attr & A_BLINK ? 0x80000000u : 0)};
}

static void present(void)
{
    static ra_cell cells[ROWS * COLUMNS], map[MAP_MAX_Y * MAP_MAX_X];
    for (int i = 0; i < ROWS * COLUMNS; i++)
        cells[i] = coloured(screen.at[i]);
    for (int y = 0; y < MAP_MAX_Y; y++)
        memcpy(&map[y * MAP_MAX_X], &cells[y * COLUMNS], MAP_MAX_X * sizeof *cells);
    for (guint n = 0; panels && n < panels->len; n++) {
        WINDOW *window = g_ptr_array_index(panels, n);
        for (int y = 0; y < window->h; y++)
            for (int x = 0; x < window->w; x++)
                if (window->y + y >= 0 && window->y + y < ROWS && window->x + x >= 0 && window->x + x < COLUMNS)
                    cells[(window->y + y) * COLUMNS + window->x + x] = coloured(window->at[y * window->w + x]);
    }
    host_map(map, MAP_MAX_X, MAP_MAX_Y);
    host_screen(cells, COLUMNS, ROWS, cursor_shape ? cursor_in->x + cursor_in->cx : -1,
                cursor_in->y + cursor_in->cy);
}

/* The page sees the screen when the game waits, or shows something on its way. */
int doupdate(void)
{
    return OK;
}

int napms(int milliseconds)
{
    present();
    host_sleep(milliseconds);
    return OK;
}

int beep(void)
{
    bell = true;
    return OK;
}

int flash(void)
{
    return beep();
}

bool terminal_bell(void)
{
    bool rang = bell;
    bell = false;
    return rang;
}

int curs_set(int shape)
{
    int before = cursor_shape;
    cursor_shape = shape;
    return before;
}

/* *** keys *** */

typedef struct {
    int code;
    bool special;
    MEVENT mouse;
} pressed;

static GQueue keys = G_QUEUE_INIT;
static MEVENT mouse;
/* The page has the question, and no answer came yet. */
static bool asked;

static void push(int code, bool special, MEVENT event, bool front)
{
    pressed *key = g_new0(pressed, 1);
    key->code = code;
    key->special = special;
    key->mouse = event;
    if (front)
        g_queue_push_head(&keys, key);
    else
        g_queue_push_tail(&keys, key);
}

void terminal_push(int code, bool special)
{
    push(code, special, (MEVENT){0}, false);
}

void terminal_click(int x, int y)
{
    push(KEY_MOUSE, true, (MEVENT){.x = x, .y = y, .bstate = BUTTON1_PRESSED}, false);
}

int ungetch(int code)
{
    push(code, code >= KEY_CODE_YES, mouse, true);
    return OK;
}

int flushinp(void)
{
    g_queue_clear_full(&keys, g_free);
    return OK;
}

void wtimeout(WINDOW *window, int milliseconds)
{
    window->timeout = milliseconds;
}

int getmouse(MEVENT *event)
{
    *event = mouse;
    return OK;
}

static void take_events(void)
{
    ra_event event;
    while (host_poll(&event)) {
        switch (event.type) {
        case EV_KEY:
            terminal_push(event.a, event.b != 0);
            break;
        case EV_MOUSE:
            push(KEY_MOUSE, true, (MEVENT){.x = event.a, .y = event.b, .bstate = (mmask_t)event.c}, false);
            break;
        default:
            ask_answer(&event);
            asked = false;
        }
    }
}

static bool next_key(WINDOW *window, int *code, bool *special)
{
    guint waited = 0;
    take_events();
    while (g_queue_is_empty(&keys)) {
        if (window->timeout >= 0) {
            /* The game looks whether something came: a mouse button that is held. */
            if (waited)
                return false;
            present();
            host_wait(window->timeout);
            waited = 1;
        } else if (!ask_go_on(window)) {
            present();
            if (!asked)
                ask_again(window);
            asked = true;
            host_wait(-1);
        }
        take_events();
    }
    asked = false;
    pressed *key = g_queue_pop_head(&keys);
    *code = key->code;
    *special = key->special;
    mouse = key->mouse;
    g_free(key);
    ask_passed(*code);
    return true;
}

int wgetch(WINDOW *window)
{
    int code;
    bool special;
    /* A letter beyond a byte can not be told from a special key here; the game
     * reads text with wget_wch(). */
    do {
        if (!next_key(window, &code, &special))
            return ERR;
    } while (!special && code > 0xff);
    return code;
}

int wget_wch(WINDOW *window, wint_t *ch)
{
    int code;
    bool special;
    if (!next_key(window, &code, &special))
        return ERR;
    *ch = (wint_t)code;
    return special ? KEY_CODE_YES : OK;
}
