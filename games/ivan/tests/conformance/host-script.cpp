// SPDX-License-Identifier: GPL-2.0-or-later
//
// A host (port/host.hpp) without a page: it plays the lines of a script, one
// for each time the game waits, and prints what the game asked. The same script
// runs natively and, through engine.mjs, in WebAssembly.
//
//   key <code>       the game's own key code, or a character in quotes
//   pick <n>         answers with entry n of what was asked
//   text <words>     answers a question for a text or a number
//   mark <x> <y>     moves the cursor to a square; click chooses it
//   shot <file>      writes the picture as a PPM file (does not answer)
//
// When the script is over the program ends.
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <deque>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <sys/stat.h>
#include <vector>

#include "host.hpp"

int ivan_main(int, char**);

namespace
{

std::ifstream script;
std::deque<ra::Event> pending;
int wait_number;
std::vector<std::uint16_t> picture;
int width, height;

void shot(const std::string& name)
{
  std::ofstream out(name, std::ios::binary);
  out << "P6 " << width << ' ' << height << " 255\n";
  for(std::uint16_t p : picture) {
    int r = p >> 11, g = p >> 5 & 63, b = p & 31;
    out << char(r << 3 | r >> 2) << char(g << 2 | g >> 4) << char(b << 3 | b >> 2);
  }
}

void next_line()
{
  std::string line;
  while(pending.empty())
  {
    if(!std::getline(script, line))
      { std::cout << "the script is over" << std::endl; std::exit(0); }
    std::istringstream words(line);
    std::string what;
    words >> what;
    if(what == "key")
    {
      std::string key;
      words >> std::ws;
      std::getline(words, key);
      int code = key.size() == 3 && key[0] == '\'' ? key[1] : std::atoi(key.c_str());
      pending.push_back({ ra::EV_KEY, code, 0 });
    }
    else if(what == "pick")
    {
      int n;
      words >> n;
      pending.push_back({ ra::EV_PICK, wait_number, n });
    }
    else if(what == "text")
    {
      std::string text;
      words >> std::ws;
      std::getline(words, text);
      for(char c : text)
        pending.push_back({ ra::EV_CHAR, wait_number, c });
      pending.push_back({ ra::EV_SUBMIT, wait_number, 0 });
    }
    else if(what == "mark" || what == "click")
    {
      int x, y;
      words >> x >> y;
      pending.push_back({ what == "mark" ? ra::EV_MARK : ra::EV_CLICK, wait_number, x << 16 | y });
    }
    else if(what == "keep")
      pending.push_back({ ra::EV_KEEP, 0, 0 });
    else if(what == "shot")
    {
      std::string name;
      words >> name;
      shot(name);
    }
  }
}

bool asked;
int idle;

// Time only passes when the game waits for it, so that a run repeats exactly.
std::uint32_t clock_now;
// A day without a feast (the game has presents on some): 1 March 2024, noon.
const std::time_t START = 1709294400;

}

// The game reads the clock in all these ways, for animations, names of files and
// the seed of the names it proposes.
extern "C" std::time_t time(std::time_t* to) noexcept
{
  std::time_t now = START + clock_now / 1000;
  if(to)
    *to = now;
  return now;
}

extern "C" std::clock_t clock() noexcept { return std::clock_t(clock_now) * (CLOCKS_PER_SEC / 1000); }

extern "C" int clock_gettime(clockid_t which, timespec* to) noexcept
{
  to->tv_sec = clock_now / 1000 + (which == CLOCK_REALTIME ? START : 0);
  to->tv_nsec = clock_now % 1000 * 1000000L;
  return 0;
}

namespace ra
{

bool host_poll(Event& event)
{
  if(asked && pending.empty())
  {
    asked = false;
    next_line();
  }
  if(pending.empty())
    return false;
  event = pending.front();
  pending.pop_front();
  idle = 0;
  return true;
}

void host_sleep(int milliseconds, bool wake)
{
  clock_now += milliseconds > 0 ? milliseconds : 1;
  // Still waiting after a few frames of the animation: what the script gave was
  // no answer. Take its next line.
  if(wake && ++idle > 3)
    asked = true;
}

void host_wait() { asked = true; }

std::uint32_t host_ticks() { return clock_now; }
bool host_visible() { return true; }

int number_from(const char* name)
{
  const char* value = std::getenv(name);
  return value ? std::atoi(value) : 0;
}

std::uint32_t host_seed() { return number_from("IVAN_SEED"); }
int host_window_width() { return number_from("IVAN_WIDTH"); }
int host_window_height() { return number_from("IVAN_HEIGHT"); }

void host_frame(const std::uint16_t* pixels, int w, int h, const Shows&)
{
  picture.assign(pixels, pixels + w * h);
  width = w;
  height = h;
}

void host_ask(const std::string& json)
{
  wait_number = std::atoi(json.c_str() + json.find(':') + 1);
  asked = true;
  std::cout << json << std::endl;
}

}

int main(int argc, char** argv)
{
  if(argc != 3)
  {
    std::cerr << "usage: " << argv[0] << " <script> <data directory>" << std::endl;
    return 2;
  }
  script.open(argv[1]);
  setenv("XDG_DATA_HOME", argv[2], 1);
  mkdir((std::string(argv[2]) + "/ivan").c_str(), 0755);
  return ivan_main(1, argv);
}
