// SPDX-License-Identifier: GPL-3.0-or-later
//
// A host (port/host.hpp) without a page: it plays the lines of a script, one
// for each time the game waits, and prints what the game asked. The same script
// runs natively and, through engine.mjs, in WebAssembly.
//
// A line is the keys for one wait: \e Escape, \r Return, \b Backspace, \\ a
// backslash, ^A Ctrl+A, ^^ a caret. When the script is over the program ends.
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <deque>
#include <fstream>
#include <iostream>
#include <string>

#include "host.hpp"

int umoria_main(int, char **);

namespace {

std::ifstream script;
std::deque<int> pending;
std::string picture;

void next_line() {
    std::string line;
    if (!std::getline(script, line)) {
        std::cout << "the script is over\n" << picture << std::flush;
        std::_Exit(0);
    }
    for (std::size_t i = 0; i < line.size(); i++) {
        char c = line[i];
        if (c == '\\' && i + 1 < line.size()) {
            c = line[++i];
            pending.push_back(c == 'e' ? 27 : c == 'r' ? 13 : c == 'b' ? 8 : c);
        } else if (c == '^' && i + 1 < line.size()) {
            c = line[++i];
            pending.push_back(c == '^' ? c : c & 31);
        } else {
            pending.push_back(c);
        }
    }
}

} // namespace

// The game reads the clock for the shops, a character's age and the scores: it
// stands at noon on 1 March 2024 here.
extern "C" std::time_t time(std::time_t *to) noexcept {
    const std::time_t now = 1709294400;
    if (to != nullptr) {
        *to = now;
    }
    return now;
}

namespace ra {

bool host_poll(Event &event) {
    if (pending.empty()) {
        return false;
    }
    event = {EV_KEY, pending.front()};
    pending.pop_front();
    return true;
}

void host_wait() { next_line(); }
void host_yield() {}
std::uint32_t host_ticks() { return 0; }

void host_screen(const std::uint8_t *characters, int columns, int lines, int, int) {
    picture.clear();
    for (int y = 0; y < lines; y++) {
        std::string line(reinterpret_cast<const char *>(characters + y * columns), std::size_t(columns));
        line.erase(line.find_last_not_of(' ') + 1);
        picture += line + "\n";
    }
}

void host_level(const std::uint8_t *characters, int width, int height) {
    // A sum of it is enough to compare.
    std::uint32_t sum = 2166136261u;
    for (int i = 0; i < width * height; i++) {
        sum = (sum ^ characters[i]) * 16777619u;
    }
    std::cout << "level " << width << ' ' << height << ' ' << sum << '\n';
}

void host_ask(const std::string &json) { std::cout << json << '\n'; }

} // namespace ra

// umoria <script> [the game's own arguments...], in a directory with its files
int main(int argc, char **argv) {
    if (argc < 2) {
        std::cerr << "usage: " << argv[0] << " <script> [arguments]\n";
        return 2;
    }
    script.open(argv[1]);
    setenv("LOGNAME", "Adventurer", 1);
    argv[1] = argv[0];
    return umoria_main(argc - 1, argv + 1);
}
