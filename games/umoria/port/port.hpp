// SPDX-License-Identifier: GPL-3.0-or-later
//
// How the files of the port work together. Include "headers.h" (the game's)
// before this.
#ifndef RA_UMORIA_PORT_HPP
#define RA_UMORIA_PORT_HPP

#include <cstdint>
#include <string>

namespace ra {

constexpr int ROWS = 24, COLUMNS = 80;

// curses.cpp: the screen.
const std::uint8_t *screen_row(int y);
std::string screen_text(int y, int from = 0, int to = COLUMNS); // without spaces at its end
void screen_cursor(int &y, int &x);
bool take_bell(); // whether the bell rang since the last time

// ask.cpp: what the game asks as it waits for a key, as JSON. Called once for
// each wait, before the player hears of it.
std::string describe_wait();

// scene.cpp: the state of the character and what it sees, as JSON; "null"
// before there is a character.
class Json;
void add_status(Json &);
void add_person(Json &, bool whole);
void add_scene(Json &);
void add_ware(Json &, InventoryRecord_t const &);
std::string describe(Inventory_t const &item);
// The character for a remembered square outside of the part of the level on the
// screen, as caveGetTileSymbol() has it.
char remembered_tile(Coord_t const &);
void present_level(bool all);

// keep.cpp: writes the game to its save file as it is, and changes nothing.
bool keep_game();
extern bool keeping;

// ask.cpp: what the map shows now (0: nothing, or not known).
extern std::uint8_t shown_tiles[MAX_HEIGHT][MAX_WIDTH];

// Writes JSON. Commas come by themselves.
class Json {
  public:
    std::string out;

    Json &key(const char *name) {
        text(name);
        out += ':';
        return *this;
    }
    Json &open(char bracket) {
        comma();
        out += bracket;
        return *this;
    }
    Json &close(char bracket) {
        out += bracket;
        return *this;
    }
    Json &text(const std::string &words) {
        comma();
        out += '"';
        for (unsigned char c : words) {
            if (c == '"' || c == '\\') {
                out += '\\';
                out += char(c);
            } else if (c < 32 || c > 126) {
                // The game's own texts are ASCII.
                static const char digits[] = "0123456789abcdef";
                out += "\\u00";
                out += digits[c >> 4];
                out += digits[c & 15];
            } else {
                out += char(c);
            }
        }
        out += '"';
        return *this;
    }
    Json &number(long n) {
        comma();
        out += std::to_string(n);
        return *this;
    }
    Json &truth(bool yes) {
        comma();
        out += yes ? "true" : "false";
        return *this;
    }
    Json &field(const char *name, const std::string &words) { return key(name).text(words); }
    Json &field(const char *name, const char *words) { return key(name).text(words); }
    Json &field(const char *name, int n) { return key(name).number(n); }
    Json &flag(const char *name, bool yes) { return yes ? key(name).truth(true) : *this; }

  private:
    void comma() {
        if (out.empty()) {
            return;
        }
        char last = out[out.size() - 1];
        if (last != '{' && last != '[' && last != ':') {
            out += ',';
        }
    }
};

} // namespace ra

#endif
