// SPDX-License-Identifier: GPL-3.0-or-later
//
// What the port needs from the program around it. host-web.cpp is the browser's
// (and Node's) version, tests/conformance/host-script.cpp the native one that
// plays a script.
#ifndef RA_UMORIA_HOST_HPP
#define RA_UMORIA_HOST_HPP

#include <cstdint>
#include <string>

namespace ra {

enum EventType {
    EV_KEY = 1,    // a: a character, as a terminal would send it
    EV_REDRAW = 2, // send the screen, the map and the question again
};

struct Event {
    int type, a;
};

// The next event, without waiting.
bool host_poll(Event &);

// Waits for an event.
void host_wait();

// Lets the page have its turn while the game goes on by itself.
void host_yield();

// Milliseconds since the start.
std::uint32_t host_ticks();

// The screen as the game drew it: COLS * LINES characters, and the cursor.
void host_screen(const std::uint8_t *characters, int columns, int lines, int cursor_x, int cursor_y);

// The whole level as the player knows it, one character for each square (0:
// unknown), when it changed since the last time.
void host_level(const std::uint8_t *characters, int width, int height);

// The game waits for the player: what it asks, the messages since the last
// wait and the state of the character, as JSON (ask.cpp).
void host_ask(const std::string &json);

} // namespace ra

#endif
