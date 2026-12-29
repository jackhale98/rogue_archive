// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the port needs from the program around it. host-web.cpp is the browser's
// (and Node's) version, tests/conformance/host-script.cpp the native one that
// plays a script.
#ifndef RA_IVAN_HOST_HPP
#define RA_IVAN_HOST_HPP

#include <cstdint>
#include <string>

namespace ra
{

// What the player did. Pick, Char, Submit and Mark answer a question of the
// game (port/ask.cpp) and carry that question's number in `wait`: an answer to
// an older question is dropped.
enum EventType
{
  EV_KEY = 1,    // a: the game's own key code (felibdef.h), b: 1 with Ctrl
  EV_PICK = 2,   // a: wait, b: which of the entries or answers offered
  EV_CHAR = 3,   // a: wait, b: one character of a text answer
  EV_SUBMIT = 4, // a: wait: the characters so far are the answer
  EV_MARK = 5,   // a: wait, b: x << 16 | y: moves the cursor to a square of the map
  EV_CLICK = 6,  // a: wait, b: x << 16 | y: chooses a square of the map
  EV_REDRAW = 7, // send the whole picture and the question again
  EV_SHOWN = 8,  // the page is shown again (nothing to do but look)
  EV_KEEP = 9    // write the game's autosave now, if it waits for a command
};

struct Event { int type, a, b; };

// The next event, without waiting.
bool host_poll(Event&);

// Lets the page's messages in and waits for so many milliseconds; with `wake`
// an event ends the wait early.
void host_sleep(int milliseconds, bool wake);

// Waits for an event.
void host_wait();

std::uint32_t host_ticks();

// Whether anyone can see the game (its animations stop otherwise).
bool host_visible();

// The seed for the game's random numbers; 0 leaves it to the game (the clock).
std::uint32_t host_seed();

// The size of the game's own window; 0 leaves it to the game's settings.
int host_window_width();
int host_window_height();

// What a picture of the window shows: whether a list, a text or a question lies
// over the map, and where the map is, if there is one.
struct Shows
{
  bool covered, map;
  int camera_x, camera_y, player_x, player_y;
};

// The window as the game drew it: RGB 565, w * h pixels.
void host_frame(const std::uint16_t* pixels, int w, int h, const Shows&);

// The game waits for the player: what it asks, the messages since the last
// wait and the state of the character, as JSON (port/ask.cpp).
void host_ask(const std::string& json);

}

#endif
