// SPDX-License-Identifier: GPL-2.0-or-later
//
// In place of upstream's xbrzscale/, which is GPL version 3 (LICENSES.md) and
// only used by the "xBRZ scale" setting, off by default: the same functions,
// enlarging by repeating pixels.
#ifndef RA_IVAN_LIBXBRZSCALE_H
#define RA_IVAN_LIBXBRZSCALE_H

#include "SDL.h"

class libxbrzscale
{
 public:
  static Uint32 SDL_GetPixel(SDL_Surface* s, int x, int y)
  { return static_cast<Uint32*>(s->pixels)[y * s->w + x]; }
  static void SDL_PutPixel(SDL_Surface* s, int x, int y, Uint32 pixel)
  { static_cast<Uint32*>(s->pixels)[y * s->w + x] = pixel; }
  static SDL_Surface* createARGBSurface(int w, int h)
  { return new SDL_Surface{0, w, h, w * 4, new Uint32[std::size_t(w) * h]()}; }
  static SDL_Surface* scale(SDL_Surface* to, SDL_Surface* from, int factor)
  {
    if(!to)
      to = createARGBSurface(from->w * factor, from->h * factor);
    for(int y = 0; y < to->h; ++y)
      for(int x = 0; x < to->w; ++x)
        SDL_PutPixel(to, x, y, SDL_GetPixel(from, x / factor, y / factor));
    return to;
  }
  static void setUseCache(bool) { }
  static void setDebugMsg(bool) { }
  static void setFreeSurfaceAfterScale(bool, bool) { }
};

#endif
