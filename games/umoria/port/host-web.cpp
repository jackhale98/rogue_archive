// SPDX-License-Identifier: GPL-3.0-or-later
//
// port/host.hpp for WebAssembly: host-web.js does the part that needs the page.
#include "host.hpp"

#include <cstdlib>
#include <cstring>
#include <vector>

#include <unistd.h>

int umoria_main(int, char **);

extern "C" {
int ra_poll(int *);
void ra_wait(int for_event);
double ra_now();
void ra_screen(const std::uint8_t *, int columns, int lines, int x, int y);
void ra_level(const std::uint8_t *, int width, int height);
void ra_ask(const char *, int);
}

namespace ra {

bool host_poll(Event &event) {
    int words[2];
    if (!ra_poll(words)) {
        return false;
    }
    event = {words[0], words[1]};
    return true;
}

void host_wait() { ra_wait(1); }
void host_yield() { ra_wait(0); }
std::uint32_t host_ticks() { return static_cast<std::uint32_t>(ra_now()); }
void host_ask(const std::string &json) { ra_ask(json.data(), int(json.size())); }

void host_screen(const std::uint8_t *characters, int columns, int lines, int x, int y) {
    // The page hears of a screen only if it changed.
    static std::vector<std::uint8_t> shown;
    static int at_x = -1, at_y = -1;
    std::vector<std::uint8_t> now(characters, characters + columns * lines);
    if (now == shown && x == at_x && y == at_y) {
        return;
    }
    shown.swap(now);
    at_x = x;
    at_y = y;
    ra_screen(characters, columns, lines, x, y);
}

void host_level(const std::uint8_t *characters, int width, int height) { ra_level(characters, width, height); }

} // namespace ra

int main(int argc, char **argv) {
    // The game looks for its texts, its scores and its save file (game.sav) in
    // the directory it is started from.
    if (chdir("/umoria") != 0) {
        return 1;
    }
    // The name a character gets whose player enters none.
    setenv("LOGNAME", "Adventurer", 1);
    return umoria_main(argc, argv);
}
