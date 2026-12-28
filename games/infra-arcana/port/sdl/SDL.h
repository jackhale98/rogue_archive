// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The few SDL 2 names Infra Arcana uses outside its own io*.cpp and audio.cpp,
// which this port replaces: key codes, the colour struct and a millisecond
// clock. No SDL code is used; the numbers are SDL 2's, so that keys mean the
// same to the game as they do on the desktop.
#ifndef ROGUE_ARCHIVE_SDL_H
#define ROGUE_ARCHIVE_SDL_H

#include <cstdint>

using Uint8 = uint8_t;
using Uint16 = uint16_t;
using Uint32 = uint32_t;

struct SDL_Color
{
    Uint8 r;
    Uint8 g;
    Uint8 b;
    Uint8 a;
};

constexpr int SDL_ALPHA_OPAQUE = 255;

// SDL's codes for keys without a character: the scancode with bit 30 set.
constexpr int ra_scancode_key(const int scancode)
{
    return scancode | (1 << 30);
}

enum SDL_KeyCode
{
    SDLK_BACKSPACE = 8,
    SDLK_TAB = 9,
    SDLK_RETURN = 13,
    SDLK_ESCAPE = 27,
    SDLK_SPACE = 32,
    SDLK_DELETE = 127,

    SDLK_F1 = ra_scancode_key(58),
    SDLK_F2 = ra_scancode_key(59),
    SDLK_F3 = ra_scancode_key(60),
    SDLK_F4 = ra_scancode_key(61),
    SDLK_F5 = ra_scancode_key(62),
    SDLK_F6 = ra_scancode_key(63),
    SDLK_F7 = ra_scancode_key(64),
    SDLK_F8 = ra_scancode_key(65),
    SDLK_F9 = ra_scancode_key(66),
    SDLK_F10 = ra_scancode_key(67),
    SDLK_INSERT = ra_scancode_key(73),
    SDLK_HOME = ra_scancode_key(74),
    SDLK_PAGEUP = ra_scancode_key(75),
    SDLK_END = ra_scancode_key(77),
    SDLK_PAGEDOWN = ra_scancode_key(78),
    SDLK_RIGHT = ra_scancode_key(79),
    SDLK_LEFT = ra_scancode_key(80),
    SDLK_DOWN = ra_scancode_key(81),
    SDLK_UP = ra_scancode_key(82),
    SDLK_KP_ENTER = ra_scancode_key(88),
    SDLK_KP_1 = ra_scancode_key(89),
    SDLK_KP_2 = ra_scancode_key(90),
    SDLK_KP_3 = ra_scancode_key(91),
    SDLK_KP_4 = ra_scancode_key(92),
    SDLK_KP_5 = ra_scancode_key(93),
    SDLK_KP_6 = ra_scancode_key(94),
    SDLK_KP_7 = ra_scancode_key(95),
    SDLK_KP_8 = ra_scancode_key(96),
    SDLK_KP_9 = ra_scancode_key(97),
    SDLK_KP_0 = ra_scancode_key(98),
};

// Milliseconds since the game started (port/io.cpp).
Uint32 SDL_GetTicks();

#endif  // ROGUE_ARCHIVE_SDL_H
