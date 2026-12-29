// SPDX-License-Identifier: GPL-3.0-or-later
//
// The part of ncurses the game uses (ncurses.h), on a screen in memory. The
// game writes to it, and the page gets it whenever the game waits for a key.
#include "headers.h"

#include <deque>

#include "host.hpp"
#include "ncurses.h"
#include "port.hpp"

struct WINDOW {
    std::uint8_t at[ra::ROWS][ra::COLUMNS];
    int y, x;
};

namespace {

WINDOW screen, saved, current;
bool bell;

std::deque<int> keys;
// The question the page has is still open.
bool asked = false;

// While the game goes on by itself the page has a turn this often.
constexpr std::uint32_t YIELD_MS = 60;
std::uint32_t last_turn = 0;

void blank(int y, int x) {
    std::memset(&screen.at[y][x], ' ', size_t(ra::COLUMNS - x));
}

void present() {
    ra::host_screen(&screen.at[0][0], ra::COLUMNS, ra::ROWS, screen.x, screen.y);
}

void take_events() {
    ra::Event event{};
    while (ra::host_poll(event)) {
        if (event.type == ra::EV_KEY) {
            keys.push_back(event.a & 0x7f);
        } else if (event.type == ra::EV_REDRAW) {
            asked = false;
            ra::present_level(true);
        }
    }
}

} // namespace

WINDOW *stdscr = &screen, *curscr = &current;
int LINES = ra::ROWS, COLS = ra::COLUMNS;

WINDOW *initscr() {
    clear();
    return stdscr;
}

// The game has one other window, to put the screen aside.
WINDOW *newwin(int, int, int, int) {
    std::memset(saved.at, ' ', sizeof saved.at);
    return &saved;
}

int endwin() {
    present();
    return OK;
}

int move(int y, int x) {
    if (y < 0 || y >= LINES || x < 0 || x >= COLS) {
        return ERR;
    }
    screen.y = y;
    screen.x = x;
    return OK;
}

int addch(int c) {
    // While the character hallucinates the game now and then draws character
    // 31, for which a terminal has no picture.
    c &= 0x7f;
    screen.at[screen.y][screen.x] = std::uint8_t(c < ' ' || c == 0x7f ? ' ' : c);
    if (screen.x + 1 < COLS) {
        screen.x++;
    } else if (screen.y + 1 < LINES) {
        screen.y++;
        screen.x = 0;
    }
    return OK;
}

int mvaddch(int y, int x, int c) {
    return move(y, x) == ERR ? ERR : addch(c);
}

int addstr(const char *text) {
    for (; *text != '\0'; text++) {
        if (*text == '\n') {
            // The rest of the line is cleared; the lines of the game's text
            // files are drawn with their ends.
            blank(screen.y, screen.x);
            if (screen.y + 1 < LINES) {
                screen.y++;
            }
            screen.x = 0;
        } else {
            addch(*text);
        }
    }
    return OK;
}

int mvaddstr(int y, int x, const char *text) {
    return move(y, x) == ERR ? ERR : addstr(text);
}

int clrtoeol() {
    blank(screen.y, screen.x);
    return OK;
}

int clrtobot() {
    clrtoeol();
    for (int y = screen.y + 1; y < LINES; y++) {
        blank(y, 0);
    }
    return OK;
}

int clear() {
    move(0, 0);
    return clrtobot();
}

int overwrite(const WINDOW *from, WINDOW *to) {
    std::memcpy(to->at, from->at, sizeof to->at);
    return OK;
}

// The page sees the screen when the game waits, or takes long.
int refresh() {
    return OK;
}

int wrefresh(WINDOW *) {
    asked = false;
    return OK;
}

int ra_cursor_y(const WINDOW *window) {
    return window->y;
}

int ra_cursor_x(const WINDOW *window) {
    return window->x;
}

int ra_select(int) {
    // Upstream waits here for a hundredth of a second between the turns of a
    // rest, so that a player at a slow terminal can stop it.
    if (keys.empty()) {
        std::uint32_t now = ra::host_ticks();
        if (now - last_turn >= YIELD_MS) {
            present();
            ra::host_yield();
            last_turn = ra::host_ticks();
        }
        take_events();
    }
    return keys.empty() ? 0 : 1;
}

ssize_t ra_bell(size_t count) {
    bell = true;
    return ssize_t(count);
}

int getch() {
    take_events();
    while (keys.empty()) {
        if (!asked) {
            static std::string question;
            static bool answered = true;
            // After EV_REDRAW the page gets the same question once more.
            if (answered) {
                question = ra::describe_wait();
                answered = false;
            }
            present();
            ra::present_level(false);
            ra::host_ask(question);
            asked = true;
            while (keys.empty() && asked) {
                ra::host_wait();
                take_events();
            }
            if (!keys.empty()) {
                answered = true;
            }
        }
    }
    asked = false;
    last_turn = ra::host_ticks();
    int key = keys.front();
    keys.pop_front();
    return key;
}

namespace ra {

const std::uint8_t *screen_row(int y) {
    return screen.at[y];
}

std::string screen_text(int y, int from, int to) {
    std::string text(reinterpret_cast<const char *>(&screen.at[y][from]), size_t(to > from ? to - from : 0));
    text.erase(text.find_last_not_of(' ') + 1);
    return text;
}

void screen_cursor(int &y, int &x) {
    y = screen.y;
    x = screen.x;
}

bool take_bell() {
    bool rang = bell;
    bell = false;
    return rang;
}

} // namespace ra
