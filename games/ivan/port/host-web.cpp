// SPDX-License-Identifier: GPL-2.0-or-later
//
// port/host.hpp for WebAssembly: host-web.js does the part that needs the page.
#include "host.hpp"

#include <cstdlib>
#include <cstring>
#include <sys/stat.h>
#include <vector>

#include "save.h"

int ivan_main(int, char**);

extern "C"
{
int ra_poll(int*);
void ra_wait(int milliseconds, int wake);
double ra_now();
int ra_visible();
int ra_setting(int);
void ra_frame(int w, int h, const int* rects, int count, const std::uint8_t* pixels, int bytes, const int* shows);
void ra_ask(const char*, int);
}

namespace ra
{

bool host_poll(Event& event)
{
  int words[3];
  if(!ra_poll(words))
    return false;
  event = { words[0], words[1], words[2] };
  return true;
}

void host_sleep(int milliseconds, bool wake) { ra_wait(milliseconds > 0 ? milliseconds : 0, wake); }
void host_wait() { ra_wait(-1, 1); }
std::uint32_t host_ticks() { return static_cast<std::uint32_t>(ra_now()); }
bool host_visible() { return ra_visible(); }
std::uint32_t host_seed() { return ra_setting(0); }
int host_window_width() { return ra_setting(1); }
int host_window_height() { return ra_setting(2); }
void host_ask(const std::string& json) { ra_ask(json.data(), int(json.size())); }

// Only what changed goes to the page: the picture is compared in blocks of the
// size of a square of the map, which also start where the squares do (16, 32).
void host_frame(const std::uint16_t* pixels, int w, int h, const Shows& shows)
{
  const int BLOCK = 16;
  static std::vector<std::uint16_t> shown;
  static std::vector<int> rects;
  static std::vector<std::uint8_t> changed;
  bool all = shown.size() != std::size_t(w) * h;
  if(all)
    shown.assign(pixels, pixels + std::size_t(w) * h);
  rects.clear();
  changed.clear();
  for(int y = 0; y < h; y += BLOCK)
  {
    int bh = y + BLOCK > h ? h - y : BLOCK;
    int from = -1;
    for(int x = 0; x < w + BLOCK; x += BLOCK)
    {
      bool differs = false;
      if(x < w)
      {
        std::size_t bytes = std::size_t(x + BLOCK > w ? w - x : BLOCK) * 2;
        differs = all;
        for(int row = y; !differs && row < y + bh; ++row)
          differs = std::memcmp(&shown[std::size_t(row) * w + x], pixels + std::size_t(row) * w + x, bytes) != 0;
      }
      if(differs)
      {
        if(from < 0)
          from = x;
        continue;
      }
      if(from < 0)
        continue;
      int bw = (x < w ? x : w) - from;
      rects.insert(rects.end(), { from, y, bw, bh });
      std::size_t at = changed.size();
      changed.resize(at + std::size_t(bw) * bh * 4);
      std::uint8_t* to = &changed[at];
      for(int row = y; row < y + bh; ++row)
      {
        const std::uint16_t* line = pixels + std::size_t(row) * w + from;
        std::memcpy(&shown[std::size_t(row) * w + from], line, std::size_t(bw) * 2);
        for(int c = 0; c < bw; ++c, to += 4)
        {
          int p = line[c], r = p >> 11, g = p >> 5 & 63, b = p & 31;
          to[0] = std::uint8_t(r << 3 | r >> 2);
          to[1] = std::uint8_t(g << 2 | g >> 4);
          to[2] = std::uint8_t(b << 3 | b >> 2);
          to[3] = 255;
        }
      }
      from = -1;
    }
  }
  if(rects.empty())
    return;
  const int what[] = { shows.covered, shows.map, shows.camera_x, shows.camera_y, shows.player_x, shows.player_y };
  ra_frame(w, h, rects.data(), int(rects.size() / 4), changed.data(), int(changed.size()), what);
}

}

int main(int argc, char** argv)
{
  // Where the game keeps its settings, high scores and saves (save.cpp).
  setenv("XDG_DATA_HOME", "/save", 1);
  mkdir("/save", 0755);
  mkdir("/save/ivan", 0755);
  // Upstream writes each file under another name, copies it to its own a
  // character at a time, and keeps a copy of the one before, in case the
  // program stops half way. These files are in memory and are stored together
  // when the game waits (adapter/), so that is only time and space here.
  outputfile::saveOnNewFileAlways = false;
  outputfile::bakcupBeforeSaving = false;
  return ivan_main(argc, argv);
}
