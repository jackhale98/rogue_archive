// SPDX-License-Identifier: GPL-2.0-or-later
//
// See ask.cpp.
#ifndef RA_IVAN_ASK_HPP
#define RA_IVAN_ASK_HPP

#include <string>
#include "host.hpp"

class felist;

namespace ra
{

// Writes JSON. Values and members follow one another; the commas are its own.
class Json
{
 public:
  Json& begin(char bracket);
  Json& end(char bracket);
  Json& key(const char*);
  Json& string(const char*);
  Json& number(long);
  Json& boolean(bool);
  Json& null();
  Json& color(int rgb565); // "#rrggbb"
  Json& field(const char* k, const char* v) { return key(k).string(v); }
  Json& field(const char* k, long v) { return key(k).number(v); }
  Json& flag(const char* k, bool v) { return key(k).boolean(v); }
  const std::string& text() const { return Text; }
 private:
  void separate();
  std::string Text;
  bool First = true;
};

// True while the game waits for a key: platform.cpp then lets an event end a
// delay early.
bool is_waiting();

// What the window shows at this moment.
Shows shows();

// An event that is not a key: true if it put a key in the game's own buffer.
void answer(const Event&);

// port/upstream-felist.cpp, port/upstream-charset.cpp and port/scene.cpp
void write_list(Json&, const felist&);
bool pick_from_list(felist&, int);
void write_status(Json&);
void write_scene(Json&);

}

#endif
