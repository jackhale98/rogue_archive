// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the port needs from the program it runs in: the browser's worker
// (host-web.cpp), or a test harness (tests/conformance/host-replay.cpp).
#ifndef ROGUE_ARCHIVE_HOST_HPP
#define ROGUE_ARCHIVE_HOST_HPP

#include <cstdint>
#include <string>

namespace ra
{
// One thing the game drew, in the order it drew them (20 bytes; adapter/frame.ts
// reads the same layout). Colours are r, g, b, a in memory order.
enum class OpKind : uint8_t
{
    // A character of the text screen; x, y: pixels.
    glyph = 0,
    // A filled rectangle or an outline of the text screen; pixels.
    fill = 1,
    outline = 2,
    // What stands on a map square; x, y: the square on the map.
    square = 3,
    // A filled rectangle on the map; pixels from the map's own corner, with
    // squares of the size given with the frame.
    map_fill = 4,
    // The colours of the whole map are multiplied by this one (death).
    map_tint = 5,
};

struct Op
{
    OpKind kind;
    // The character; 1 is a filled square (upstream's io::g_filled_rect_char).
    uint8_t ch;
    // gfx::TileId (squares): not drawn yet, for a tile set of the site's own.
    uint16_t tile;
    int16_t x;
    int16_t y;
    int16_t w;
    int16_t h;
    uint32_t fg;
    // Alpha 0: what is behind the character stays.
    uint32_t bg;
};

static_assert(sizeof(Op) == 20);

struct Frame
{
    const Op* ops;
    int nr_ops;
    // The text screen, and the size of its characters and of the map's squares.
    int cols;
    int rows;
    int cell_w;
    int cell_h;
    int square_w;
    int square_h;
    // The part of the text screen that shows the map, in characters.
    int map_x;
    int map_y;
    int map_w;
    int map_h;
    // Whether the game now waits for the player, and the number of this wait.
    bool waiting;
    int wait_nr;
    // What the game shows and asks, as JSON (ask.cpp); null: as before.
    const std::string* ask;
};

enum class EventType : int32_t
{
    none = 0,
    // a: a key as SDL names it, b: Mod flags.
    key = 1,
    // a: a GameCmd, whatever key is bound to it.
    cmd = 2,
    // Marks entry a of the list on show and presses key b (Return, or left and
    // right for an option).
    pick = 3,
    // Puts the marker (looking, aiming) on map square a, b.
    mark = 4,
    // The page has nothing (a level taken up again): draws the screen and
    // describes it again, with all the messages.
    redraw = 5,
    // The page has room for a text screen of a columns and b rows.
    resize = 6,
};

struct Event
{
    EventType type;
    int32_t a;
    int32_t b;
};

enum Mod : int32_t
{
    mod_shift = 1,
    mod_ctrl = 2,
    mod_alt = 4,
};

namespace host
{
// Milliseconds since the game started.
uint32_t ticks();

// Lets this much time pass (an animation).
void sleep(uint32_t ms);

// Shows a frame. Frames the game replaces at once are never shown.
void present(const Frame& frame);

// The next event, waiting at most this long (< 0: until there is one); false
// if none came.
bool wait_event(Event& event, int timeout_ms);

// Forgets the events that wait: the game threw them away.
void flush_events();

// A seed for the random numbers of a new game.
uint32_t seed();

}  // namespace host
}  // namespace ra

#endif  // ROGUE_ARCHIVE_HOST_HPP
