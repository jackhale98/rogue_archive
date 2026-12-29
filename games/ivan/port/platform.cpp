// SPDX-License-Identifier: GPL-2.0-or-later
//
// The SDL functions IVAN calls (port/sdl/SDL.h), on top of port/host.hpp: one
// window whose picture goes to the page, and the page's events. FeLib's own
// whandler.cpp and graphics.cpp are compiled as they are.
#include <cstring>
#include <deque>
#include <vector>

#include "SDL.h"
#include "ask.hpp"
#include "felibdef.h"
#include "graphics.h"
#include "host.hpp"
#include "whandler.h"

struct SDL_Window { int w, h; Uint32 flags; };
struct SDL_Renderer { SDL_Texture* shown; };
struct SDL_Texture { int w, h; std::vector<Uint16> pixels; };

namespace
{

SDL_Window window;
SDL_Renderer renderer;
std::deque<SDL_Event> events;

// When the page's messages were last let in. The game also looks for keys while
// it works (rest, search, dig): without a pause it would never see one.
Uint32 last_break;
const Uint32 BREAK_EVERY = 25;

void sleep_for(int milliseconds, bool wake)
{
  ra::host_sleep(milliseconds, wake);
  last_break = SDL_GetTicks();
}

void push_key(SDL_Keycode sym, Uint16 mod, char text)
{
  SDL_Event event;
  std::memset(&event, 0, sizeof(event));
  event.key.type = SDL_KEYDOWN;
  event.key.keysym.sym = sym;
  event.key.keysym.mod = mod;
  events.push_back(event);
  if(text)
  {
    std::memset(&event, 0, sizeof(event));
    event.text.type = SDL_TEXTINPUT;
    event.text.text[0] = text;
    events.push_back(event);
  }
  std::memset(&event, 0, sizeof(event));
  event.key.type = SDL_KEYUP;
  event.key.keysym.sym = sym;
  events.push_back(event);
}

// The game's key codes (felibdef.h) back to the keys SDL reports for them, so
// that whandler.cpp does the rest as on a desktop.
SDL_Keycode key_for(int code)
{
  switch(code)
  {
   case KEY_ENTER: return SDLK_RETURN;
   case KEY_UP: return SDLK_UP;
   case KEY_DOWN: return SDLK_DOWN;
   case KEY_LEFT: return SDLK_LEFT;
   case KEY_RIGHT: return SDLK_RIGHT;
   case KEY_HOME: return SDLK_HOME;
   case KEY_END: return SDLK_END;
   case KEY_PAGE_UP: return SDLK_PAGEUP;
   case KEY_PAGE_DOWN: return SDLK_PAGEDOWN;
   case KEY_DELETE: return SDLK_DELETE;
   case KEY_INSERT: return SDLK_INSERT;
   case KEY_SPECIAL: return SDLK_F1; // help on what has the focus
   default: return code;
  }
}

void take(const ra::Event& event)
{
  if(event.type == ra::EV_KEY)
  {
    bool ctrl = event.b & 1;
    bool printable = event.a >= 0x20 && event.a < 0x7F;
    push_key(key_for(event.a), ctrl ? KMOD_CTRL : 0, printable && !ctrl ? char(event.a) : 0);
  }
  else
    ra::answer(event);
}

}

int SDL_PollEvent(SDL_Event* event)
{
  if(events.empty())
  {
    if(!ra::is_waiting() && SDL_GetTicks() - last_break >= BREAK_EVERY)
      sleep_for(0, false);
    ra::Event next;
    while(events.empty() && ra::host_poll(next))
      take(next);
    if(events.empty())
      return 0;
  }
  *event = events.front();
  events.pop_front();
  return 1;
}

int SDL_WaitEvent(SDL_Event* event)
{
  // An answer to a question goes straight to the game's own key buffer
  // (ask.cpp) and is no SDL event: the caller then gets one that means nothing.
  if(!SDL_PollEvent(event) && !globalwindowhandler::HasKeysOnBuffer())
  {
    ra::host_wait();
    last_break = SDL_GetTicks();
    if(!SDL_PollEvent(event))
      std::memset(event, 0, sizeof(*event));
  }
  return 1;
}

void SDL_Delay(Uint32 milliseconds)
{
  if(!ra::is_waiting())
    sleep_for(int(milliseconds), false);
  else if(globalwindowhandler::HasKeysOnBuffer())
    ;
  else if(globalwindowhandler::Controls && globalwindowhandler::ControlLoopsEnabled)
    // whandler.cpp draws a frame of the animation every 40 ms and otherwise
    // looks for keys every 10: sleeping until the next frame does the same.
    sleep_for(int(40 - SDL_GetTicks() % 40), true);
  else
  {
    ra::host_wait();
    last_break = SDL_GetTicks();
  }
}

Uint32 SDL_GetTicks() { return ra::host_ticks(); }

int SDL_Init(Uint32) { return 0; }
int SDL_InitSubSystem(Uint32) { return 0; }
void SDL_Quit() { }
const char* SDL_GetError() { return ""; }
SDL_bool SDL_SetHint(const char*, const char*) { return SDL_TRUE; }

SDL_Window* SDL_CreateWindow(const char*, int, int, int w, int h, Uint32)
{
  window.w = w;
  window.h = h;
  return &window;
}

void SDL_DestroyWindow(SDL_Window*) { }
void SDL_ShowWindow(SDL_Window*) { }
int SDL_SetWindowFullscreen(SDL_Window*, Uint32) { return 0; }
void SDL_GetWindowPosition(SDL_Window*, int* x, int* y) { *x = *y = 0; }
void SDL_SetWindowPosition(SDL_Window*, int, int) { }
void SDL_GetWindowSize(SDL_Window* w, int* x, int* y) { *x = w->w; *y = w->h; }
void SDL_SetWindowSize(SDL_Window*, int, int) { }
void SDL_SetWindowIcon(SDL_Window*, SDL_Surface*) { }
int SDL_ShowCursor(int) { return 0; }

// Without the focus the game stops its animations and waits for an event.
Uint32 SDL_GetWindowFlags(SDL_Window*)
{
  return ra::host_visible() ? SDL_WINDOW_INPUT_FOCUS | SDL_WINDOW_MOUSE_FOCUS : 0;
}

SDL_Renderer* SDL_CreateRenderer(SDL_Window*, int, Uint32) { return &renderer; }
void SDL_DestroyRenderer(SDL_Renderer*) { }
int SDL_RenderSetLogicalSize(SDL_Renderer*, int, int) { return 0; }
int SDL_RenderSetScale(SDL_Renderer*, float, float) { return 0; }
int SDL_RenderClear(SDL_Renderer* r) { r->shown = 0; return 0; }

int SDL_RenderCopy(SDL_Renderer* r, SDL_Texture* t, const SDL_Rect*, const SDL_Rect*)
{
  r->shown = t;
  return 0;
}

void SDL_RenderPresent(SDL_Renderer* r)
{
  if(r->shown)
    ra::host_frame(r->shown->pixels.data(), r->shown->w, r->shown->h, ra::shows());
}

SDL_Texture* SDL_CreateTexture(SDL_Renderer*, Uint32, int, int w, int h)
{
  SDL_Texture* t = new SDL_Texture;
  t->w = w;
  t->h = h;
  t->pixels.resize(std::size_t(w) * h);
  return t;
}

void SDL_DestroyTexture(SDL_Texture* t) { delete t; }

int SDL_LockTexture(SDL_Texture* t, const SDL_Rect*, void** pixels, int* pitch)
{
  *pixels = t->pixels.data();
  *pitch = t->w * 2;
  return 0;
}

void SDL_UnlockTexture(SDL_Texture*) { }
int SDL_UpdateTexture(SDL_Texture*, const SDL_Rect*, const void*, int) { return -1; }

// The window's icon: there is no window to put it on.
SDL_Surface* SDL_LoadBMP(const char*)
{
  static SDL_PixelFormat format = { SDL_PIXELFORMAT_RGB565, 16, 2 };
  static SDL_Surface surface = { &format, 0, 0, 0, 0 };
  return &surface;
}

void SDL_FreeSurface(SDL_Surface*) { }
int SDL_SetColorKey(SDL_Surface*, int, Uint32) { return 0; }
Uint32 SDL_MapRGB(const SDL_PixelFormat*, Uint8, Uint8, Uint8) { return 0; }

Uint32 SDL_MapRGBA(const SDL_PixelFormat*, Uint8 r, Uint8 g, Uint8 b, Uint8 a)
{
  return Uint32(r) << 24 | Uint32(g) << 16 | Uint32(b) << 8 | a;
}

void SDL_GetRGBA(Uint32 pixel, const SDL_PixelFormat*, Uint8* r, Uint8* g, Uint8* b, Uint8* a)
{
  *r = Uint8(pixel >> 24);
  *g = Uint8(pixel >> 16);
  *b = Uint8(pixel >> 8);
  *a = Uint8(pixel);
}

// Also called before main(), by a global of bitmap.cpp.
SDL_PixelFormat* SDL_AllocFormat(Uint32)
{
  static SDL_PixelFormat format = { SDL_PIXELFORMAT_RGBA8888, 32, 4 };
  return &format;
}

// The page's own pointer never hovers over the game's window.
Uint32 SDL_GetMouseState(int* x, int* y)
{
  *x = *y = -1;
  return 0;
}

const Uint8* SDL_GetKeyboardState(int*)
{
  static const Uint8 none[SDL_NUM_SCANCODES] = { 0 };
  return none;
}

SDL_GameController* SDL_GameControllerOpen(int) { return 0; }
void SDL_GameControllerClose(SDL_GameController*) { }
SDL_Joystick* SDL_GameControllerGetJoystick(SDL_GameController*) { return 0; }
SDL_JoystickID SDL_JoystickInstanceID(SDL_Joystick*) { return -1; }
Sint16 SDL_GameControllerGetAxis(SDL_GameController*, int) { return 0; }
