// See SDL.h beside this file.
#ifndef RA_IVAN_SDL_VERSION_H
#define RA_IVAN_SDL_VERSION_H
#define SDL_MAJOR_VERSION 2
#define SDL_MINOR_VERSION 26
#define SDL_PATCHLEVEL 0
#define SDL_VERSION_ATLEAST(x, y, z) \
  ((x) * 1000 + (y) * 100 + (z) <= SDL_MAJOR_VERSION * 1000 + SDL_MINOR_VERSION * 100 + SDL_PATCHLEVEL)
#endif
