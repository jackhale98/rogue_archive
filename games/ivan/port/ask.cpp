// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the game asks, as data. IVAN waits for the player in one function,
// globalwindowhandler::GetKey, and asks through a small number of others: lists
// (felist), questions with a key, a direction, a place, a text or a number as
// the answer, and full screens of text. The linker puts a function of this file
// in front of each (--wrap, scripts/sources.sh) which notes what is being asked
// and calls the game's own. When the game then waits, the page gets the
// question, the messages since the last wait and the state of the character as
// JSON. Upstream's code is not changed.
#include "ask.hpp"

#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <vector>

#include "area.h"
#include "char.h"
#include "error.h"
#include "felist.h"
#include "feio.h"
#include "femath.h"
#include "game.h"
#include "graphics.h"
#include "iconf.h"
#include "message.h"
#include "rawbit.h"
#include "specialkeys.h"
#include "whandler.h"

// The help window and the map screen: globals of specialkeys.cpp and game.cpp
// without a header.
extern std::vector<festring> afsHelpDialog;
extern bool bDrawMapOverlayEnabled;

namespace ra
{

// --- JSON ---------------------------------------------------------------------

void Json::separate()
{
  if(!First)
    Text += ',';
  First = false;
}

Json& Json::begin(char bracket) { separate(); Text += bracket; First = true; return *this; }
Json& Json::end(char bracket) { Text += bracket; First = false; return *this; }
Json& Json::key(const char* k) { string(k); Text += ':'; First = true; return *this; }
Json& Json::boolean(bool v) { separate(); Text += v ? "true" : "false"; return *this; }
Json& Json::null() { separate(); Text += "null"; return *this; }

Json& Json::number(long v)
{
  char buffer[24];
  std::snprintf(buffer, sizeof(buffer), "%ld", v);
  separate();
  Text += buffer;
  return *this;
}

Json& Json::string(const char* s)
{
  separate();
  Text += '"';
  for(; *s; ++s)
  {
    unsigned char c = static_cast<unsigned char>(*s);
    if(c == '"' || c == '\\')
      (Text += '\\') += char(c);
    else if(c >= 0x20 && c < 0x7F)
      Text += char(c);
    else
    {
      char buffer[8];
      std::snprintf(buffer, sizeof(buffer), "\\u%04x", c);
      Text += buffer;
    }
  }
  Text += '"';
  return *this;
}

Json& Json::color(int c)
{
  char buffer[8];
  int r = c >> 11 & 31, g = c >> 5 & 63, b = c & 31;
  std::snprintf(buffer, sizeof(buffer), "#%02x%02x%02x",
                r << 3 | r >> 2, g << 2 | g >> 4, b << 3 | b >> 2);
  return string(buffer);
}

// --- What is being asked ---------------------------------------------------------

namespace
{

// One question. They nest (a list opens a text question): the last one counts.
// A question lives as long as the call that asks it.
class Ask
{
 public:
  // `covers`: it is drawn over the map, not beside it.
  explicit Ask(bool covers = false) : Below(Top), Covers(covers || (Top && Top->Covers)) { Top = this; }
  virtual ~Ask() { if(Top == this) Top = Below; }
  virtual void write(Json&) const = 0;
  // Chooses entry or answer number i; false if there is none.
  virtual bool pick(int) { return false; }
  // Gives a text answer.
  virtual bool submit(const std::string&) { return false; }
  bool covers() const { return Covers; }
  // True for screens that look for a key now and then instead of waiting for one.
  virtual bool polls() const { return false; }
  static Ask* Top;
 private:
  Ask* Below;
  bool Covers;
};

Ask* Ask::Top = 0;

unsigned wait_number;
bool waiting;
std::string typed;

struct Message { unsigned number; int times; std::string text; };
std::vector<Message> messages;
unsigned message_number;
std::string last_message;
int last_times;

// The line the game last printed where it prints its questions.
std::string question_line;

void press(int key)
{
  // Past AddKeyToBuffer, which leaves out a key that is already in the buffer:
  // "11" would become "1".
  globalwindowhandler::KeyBuffer.push_back(key > 0xFF ? key + 0xE000 : key);
}

const char* text_of(cfestring& s) { return s.CStr(); }

// A question that takes one of a few keys. The numbers of pick() are places in
// this list.
class KeysAsk : public Ask
{
 public:
  KeysAsk(const char* kind, cfestring& topic, std::vector<int> keys, int otherwise)
  : Kind(kind), Topic(text_of(topic)), Keys(std::move(keys)), Otherwise(otherwise) { }
  void write(Json& j) const override
  {
    j.field("kind", Kind).field("topic", Topic.c_str()).key("keys").begin('[');
    for(int k : Keys)
      j.number(k);
    j.end(']').field("otherwise", Otherwise);
    // The map of the whole level, with the player's notes, is shown meanwhile.
    if(bDrawMapOverlayEnabled)
      j.flag("overview", true);
  }
  bool pick(int i) override
  {
    if(i < 0 || i >= int(Keys.size()))
      return false;
    press(Keys[i]);
    return true;
  }
 private:
  const char* Kind;
  std::string Topic;
  std::vector<int> Keys;
  int Otherwise;
};

// A question that only has a topic: any key, a direction, a place on the map.
class TopicAsk : public Ask
{
 public:
  TopicAsk(const char* kind, cfestring& topic) : Kind(kind), Topic(text_of(topic)) { }
  void write(Json& j) const override { j.field("kind", Kind).field("topic", Topic.c_str()); }
 private:
  const char* Kind;
  std::string Topic;
};

class DirectionAsk : public Ask
{
 public:
  DirectionAsk(cfestring& topic, bool required, bool self, int again, int direction)
  : Topic(text_of(topic)), Required(required), Self(self), Again(again), Direction(direction) { }
  void write(Json& j) const override
  {
    j.field("kind", "direction").field("topic", Topic.c_str());
    j.flag("required", Required).flag("self", Self);
    // The key that repeats the last direction, and that direction.
    if(Again && Direction >= 0)
      j.field("again", Again).field("last", Direction);
  }
 private:
  std::string Topic;
  bool Required, Self;
  int Again, Direction;
};

class PositionAsk : public Ask
{
 public:
  PositionAsk(cfestring& topic, bool look, bool keys) : Topic(text_of(topic)), Look(look), Keys(keys) { }
  void write(Json& j) const override
  {
    j.field("kind", "position").field("topic", Topic.c_str());
    j.flag("look", Look).flag("moreKeys", Keys);
  }
 private:
  std::string Topic;
  bool Look, Keys;
};

class ListAsk : public Ask
{
 public:
  explicit ListAsk(felist& list) : Ask(true), List(list) { }
  void write(Json& j) const override { j.field("kind", "list"); write_list(j, List); }
  bool pick(int i) override
  {
    if(!pick_from_list(List, i))
      return false;
    press(KEY_CONTROLLER_A); // "take what is selected", on whatever page it is
    return true;
  }
 private:
  felist& List;
};

class MenuAsk : public Ask
{
 public:
  MenuAsk(cfestring& topic, cfestring& items) : Ask(true), Topic(text_of(topic))
  {
    std::string item;
    for(const char* s = text_of(items); *s; ++s)
      if(*s == '\r')
        { Items.push_back(item); item.clear(); }
      else
        item += *s;
  }
  void write(Json& j) const override
  {
    j.field("kind", "menu").key("topic").begin('[');
    std::string line;
    for(char c : Topic)
      if(c != '\r')
        line += c;
      else if(!line.empty())
        { j.string(line.c_str()); line.clear(); }
    j.end(']').key("items").begin('[');
    for(const std::string& item : Items)
      j.string(item.c_str());
    j.end(']');
  }
  bool pick(int i) override
  {
    if(i < 0 || i >= int(Items.size()))
      return false;
    press('1' + i);
    return true;
  }
 private:
  std::string Topic;
  std::vector<std::string> Items;
};

class TextAsk : public Ask
{
 public:
  TextAsk(festring& input, cfestring& topic, unsigned long min, unsigned long max, bool cancel)
  : Ask(true), Input(input), Topic(text_of(topic)), Min(min), Max(max), Cancel(cancel) { }
  void write(Json& j) const override
  {
    j.field("kind", "text").field("topic", Topic.c_str()).field("value", text_of(Input));
    j.field("min", long(Min)).field("max", long(Max)).flag("cancel", Cancel);
  }
  bool submit(const std::string& text) override
  {
    std::string kept;
    for(char c : text)
      if(c >= 0x20 && c < 0x7F && (c != ' ' || !kept.empty()) && kept.size() < Max)
        kept += c;
    if(kept.size() < Min)
      return false;
    Input = kept.c_str();
    press(KEY_ENTER);
    return true;
  }
 private:
  festring& Input;
  std::string Topic;
  unsigned long Min, Max;
  bool Cancel;
};

class NumberAsk : public Ask
{
 public:
  explicit NumberAsk(cfestring& topic) : Ask(true), Topic(text_of(topic)) { }
  void write(Json& j) const override { j.field("kind", "number").field("topic", Topic.c_str()); }
  bool submit(const std::string& text) override
  {
    for(char c : text)
      if(c >= '0' && c <= '9')
        press(c);
    press(KEY_ENTER);
    return true;
  }
 protected:
  std::string Topic;
};

class RangeAsk : public NumberAsk
{
 public:
  RangeAsk(cfestring& topic, long value, long step, long min, long max)
  : NumberAsk(topic), Value(value), Step(step), Min(min), Max(max) { }
  void write(Json& j) const override
  {
    j.field("kind", "range").field("topic", Topic.c_str());
    j.field("value", Value).field("step", Step).field("min", Min).field("max", Max);
  }
 private:
  long Value, Step, Min, Max;
};

class PageAsk : public Ask
{
 public:
  PageAsk(cfestring& text, bool polls) : Ask(true), Page(text_of(text)), Polls(polls) { }
  void write(Json& j) const override { j.field("kind", "page").field("text", Page.c_str()); }
  bool polls() const override { return Polls; }
 private:
  std::string Page;
  bool Polls;
};

class AlertAsk : public Ask
{
 public:
  AlertAsk(const char* text, const std::vector<festring>& problems, bool confirm)
  : Ask(true), Alert(text), Problems(problems), Confirm(confirm) { }
  void write(Json& j) const override
  {
    j.field("kind", "alert").field("text", Alert).flag("confirm", Confirm);
    j.key("lines").begin('[');
    for(const festring& line : Problems)
      j.string(text_of(line));
    j.end(']');
  }
 private:
  const char* Alert;
  const std::vector<festring>& Problems;
  bool Confirm;
};

// --- Sending it -------------------------------------------------------------------

void note_message()
{
  const char* text = text_of(msgsystem::LastMessage);
  int times = msgsystem::Times;
  if(last_times == times && last_message == text)
    return;
  if(times > 1 && last_message == text && !messages.empty())
    messages.back().times = times;
  else if(*text)
    messages.push_back({ ++message_number, times, text });
  last_message = text;
  last_times = times;
}

bool in_game()
{
  return game::IsRunning() && !game::IsGenerating() && !game::IsLoading()
    && game::GetPlayer() && game::GetPlayer()->IsEnabled();
}

void write_point(Json& j, const char* name, v2 p)
{
  j.key(name).begin('[').number(p.X).number(p.Y).end(']');
}

// Where the map is in the window's picture, and which part of the area it shows.
void write_view(Json& j)
{
  j.begin('{');
  write_point(j, "at", v2(16, 32));
  write_point(j, "squares", v2(game::GetScreenXSize(), game::GetScreenYSize()));
  write_point(j, "camera", game::GetCamera());
  write_point(j, "area", v2(game::GetCurrentArea()->GetXSize(), game::GetCurrentArea()->GetYSize()));
  write_point(j, "player", game::GetPlayer()->GetPosSafely());
  if(game::CursorPos.X >= 0)
    write_point(j, "cursor", game::CursorPos);
  j.flag("wilderness", game::IsInWilderness());
  j.end('}');
}

void write_ask(Json& j)
{
  j.begin('{');
  if(!afsHelpDialog.empty())
  {
    j.field("kind", "help").key("lines").begin('[');
    for(const festring& line : afsHelpDialog)
      j.string(text_of(line));
    j.end(']');
  }
  else if(Ask::Top)
    Ask::Top->write(j);
  else if(game::IsInGetCommand())
    j.field("kind", "command");
  else if(!question_line.empty())
    j.field("kind", "key").field("topic", question_line.c_str());
  else
    j.field("kind", "unknown");
  j.end('}');
}

void send_ask()
{
  note_message();
  Json j;
  j.begin('{').field("wait", long(wait_number));
  j.key("ask");
  write_ask(j);
  j.key("messages").begin('[');
  for(const Message& m : messages)
    j.begin('{').field("n", long(m.number)).field("times", m.times).field("text", m.text.c_str()).end('}');
  j.end(']');
  bool playing = in_game();
  j.key("status");
  if(playing) { j.begin('{'); write_status(j); j.end('}'); } else j.null();
  j.key("scene");
  if(playing) { j.begin('{'); write_scene(j); j.end('}'); } else j.null();
  j.key("view");
  if(playing) write_view(j); else j.null();
  j.end('}');
  host_ask(j.text());
}

void begin_wait()
{
  ++wait_number;
  typed.clear();
  waiting = true;
  send_ask();
  messages.clear();
}

void end_wait()
{
  waiting = false;
  question_line.clear();
}

v2 point_of(int packed) { return v2(packed >> 16 & 0xFFFF, packed & 0xFFFF); }

// A square of the map as a movement or click of the mouse on it, which the game
// understands wherever it asks for a place, and as a step or a walk otherwise.
void point_at(v2 square, bool click)
{
  if(!in_game() || square.X >= game::GetCurrentArea()->GetXSize()
     || square.Y >= game::GetCurrentArea()->GetYSize())
    return;
  if(!game::OnScreen(square))
  {
    game::UpdateCameraX(square.X);
    game::UpdateCameraY(square.Y);
    game::DrawEverything();
  }
  mouseclick mouse;
  mouse.pos = game::CalculateScreenCoordinates(square) + v2(TILE_SIZE / 2, TILE_SIZE / 2);
  mouse.pos *= graphics::GetScale();
  // One event for both: the game forgets what is left when it asks for the next key.
  mouse.IsMotion = true;
  if(click)
    mouse.btn = 1;
  globalwindowhandler::BufferMouseEvent(mouse);
}

}

bool is_waiting() { return waiting; }

Shows shows()
{
  Shows now = { !afsHelpDialog.empty() || (Ask::Top && Ask::Top->covers()), in_game(), 0, 0, 0, 0 };
  if(now.map)
  {
    v2 camera = game::GetCamera(), player = game::GetPlayer()->GetPosSafely();
    now.camera_x = camera.X, now.camera_y = camera.Y;
    now.player_x = player.X, now.player_y = player.Y;
  }
  return now;
}

// The game's own autosave, which it writes every hundred turns: the page can
// be closed at any moment. Saving draws a number and seeds the generator with
// it; putting that back leaves the game as if it had not been saved.
void keep()
{
  if(!waiting || !in_game() || !game::IsInGetCommand())
    return;
  femath::SaveSeed();
  game::Save(game::GetAutoSaveFileName());
  femath::LoadSeed();
}

void answer(const Event& event)
{
  if(event.type == EV_KEEP)
  {
    keep();
    return;
  }
  if(event.type == EV_REDRAW)
  {
    graphics::BlitDBToScreen();
    if(waiting)
      send_ask();
    return;
  }
  if(!waiting || unsigned(event.a) != wait_number)
    return;
  switch(event.type)
  {
   case EV_PICK:
    if(Ask::Top && afsHelpDialog.empty())
      Ask::Top->pick(event.b);
    break;
   case EV_CHAR:
    typed += char(event.b);
    break;
   case EV_SUBMIT:
    if(Ask::Top && afsHelpDialog.empty())
      Ask::Top->submit(typed);
    typed.clear();
    break;
   case EV_MARK:
   case EV_CLICK:
    point_at(point_of(event.b), event.type == EV_CLICK);
    break;
  }
}

}

using namespace ra;

// The C++ library, and its version, are part of the names of functions that take
// a vector: "3__2" is Emscripten's, "3__1" that of LLVM elsewhere.
#define RA_TEXT_(x) #x
#define RA_TEXT(x) RA_TEXT_(x)
#define RA_SYMBOL_MENU "_ZN8iosystem4MenuENSt3" RA_TEXT(_LIBCPP_ABI_NAMESPACE) \
  "6vectorIP6bitmapNS0_9allocatorIS3_EEEE2v2RK8festringSA_iSA_SA_b"
#define RA_SYMBOL_ALERT "_ZN8iosystem15AlertConfirmMsgEPKcNSt3" RA_TEXT(_LIBCPP_ABI_NAMESPACE) \
  "6vectorI8festringNS2_9allocatorIS4_EEEEb"

// --- In front of the game's own functions ----------------------------------------
//
// real_x is the game's function, wrap_x the one that everyone calls instead.

#define FRONT(result, name, symbol, ...) \
  result real_##name(__VA_ARGS__) __asm__("__real_" symbol); \
  result wrap_##name(__VA_ARGS__) __asm__("__wrap_" symbol)

FRONT(int, GetKey, "_ZN19globalwindowhandler6GetKeyEb", bool);
int wrap_GetKey(bool EmptyBuffer)
{
  if(EmptyBuffer)
  {
    // The game's own way to drop what was typed too early. The player answers
    // the question from here on.
    SDL_Event Event;
    globalwindowhandler::PollEvents(&Event);
    globalwindowhandler::KeyBuffer.clear();
    globalwindowhandler::MouseBuffer = {};
  }
  else if(globalwindowhandler::HasKeysOnBuffer())
    return real_GetKey(false);
  // A question that an exception ended (quitting, leaving the area) is over.
  if(game::IsInGetCommand())
    Ask::Top = 0;
  begin_wait();
  int Key = real_GetKey(false);
  end_wait();
  return Key;
}

FRONT(int, ReadKey, "_ZN19globalwindowhandler7ReadKeyEv");
int wrap_ReadKey()
{
  if(!Ask::Top || !Ask::Top->polls())
    return real_ReadKey();
  // TextScreen with a picture that moves: it looks for a key between two frames.
  if(!waiting)
    begin_wait();
  int Key = real_ReadKey();
  if(Key)
    end_wait();
  else
    host_sleep(40, true);
  return Key;
}

FRONT(uint, ListDraw, "_ZN6felist4DrawEv", felist*);
uint wrap_ListDraw(felist* List)
{
  ListAsk Asking(*List);
  return real_ListDraw(List);
}

FRONT(int, Menu, RA_SYMBOL_MENU,
      std::vector<bitmap*>, v2, cfestring&, cfestring&, col16, cfestring&, cfestring&, truth);
int wrap_Menu(std::vector<bitmap*> BackGround, v2 Pos, cfestring& Topic, cfestring& Items,
              col16 Color, cfestring& Small1, cfestring& Small2, truth Extra)
{
  MenuAsk Asking(Topic, Items);
  return real_Menu(BackGround, Pos, Topic, Items, Color, Small1, Small2, Extra);
}

FRONT(void, TextScreen, "_ZN8iosystem10TextScreenERK8festring2v2ibbPFvP6bitmapbE",
      cfestring&, v2, col16, truth, truth, bitmapeditor);
void wrap_TextScreen(cfestring& Text, v2 Disp, col16 Color, truth GetKey, truth Fade, bitmapeditor Editor)
{
  PageAsk Asking(Text, GetKey && Editor);
  real_TextScreen(Text, Disp, Color, GetKey, Fade, Editor);
}

FRONT(bool, Alert, RA_SYMBOL_ALERT, const char*, std::vector<festring>, bool);
bool wrap_Alert(const char* Text, std::vector<festring> Problems, bool Confirm)
{
  AlertAsk Asking(Text, Problems, Confirm);
  return real_Alert(Text, Problems, Confirm);
}

FRONT(bool, AlertFix, "_ZN8bugfixdp18AlertConfirmFixMsgEPKc", const char*);
bool wrap_AlertFix(const char* Text)
{
  std::vector<festring> None;
  AlertAsk Asking(Text, None, true);
  return real_AlertFix(Text);
}

FRONT(int, StringQuestion, "_ZN8iosystem14StringQuestionER8festringRKS0_2v2immbbPFbiS1_E",
      festring&, cfestring&, v2, col16, festring::sizetype, festring::sizetype, truth, truth, stringkeyhandler);
int wrap_StringQuestion(festring& Input, cfestring& Topic, v2 Pos, col16 Color, festring::sizetype Min,
                        festring::sizetype Max, truth Fade, truth AllowExit, stringkeyhandler Handler)
{
  TextAsk Asking(Input, Topic, Min, Max, AllowExit);
  return real_StringQuestion(Input, Topic, Pos, Color, Min, Max, Fade, AllowExit, Handler);
}

FRONT(long, NumberQuestion, "_ZN8iosystem14NumberQuestionERK8festring2v2ibb", cfestring&, v2, col16, truth, truth);
long wrap_NumberQuestion(cfestring& Topic, v2 Pos, col16 Color, truth Fade, truth ReturnZeroOnEsc)
{
  NumberAsk Asking(Topic);
  return real_NumberQuestion(Topic, Pos, Color, Fade, ReturnZeroOnEsc);
}

FRONT(long, ScrollBarQuestion, "_ZN8iosystem17ScrollBarQuestionERK8festring2v2llllliiiiibPFvlE",
      cfestring&, v2, long, long, long, long, long, col16, col16, col16, int, int, truth, void (*)(long));
long wrap_ScrollBarQuestion(cfestring& Topic, v2 Pos, long Start, long Step, long Min, long Max, long Abort,
                            col16 TopicColor, col16 Color1, col16 Color2, int LeftKey, int RightKey,
                            truth Fade, void (*Handler)(long))
{
  RangeAsk Asking(Topic, Start, Step, Min, Max);
  return real_ScrollBarQuestion(Topic, Pos, Start, Step, Min, Max, Abort, TopicColor, Color1, Color2,
                                LeftKey, RightKey, Fade, Handler);
}

// Set while one question asks through another: the outer one says more.
static bool AskedAlready = false;

FRONT(int, KeyQuestion, "_ZN4game11KeyQuestionERK8festringiiz", cfestring&, int, int, ...);
int wrap_KeyQuestion(cfestring& Topic, int Default, int Count, ...)
{
  // As many as any question of the game has; more arguments than the game's
  // function reads do no harm.
  const int MOST = 16;
  int Keys[MOST] = { 0 };
  if(Count > MOST)
    ABORT("port/ask.cpp: a question with %d keys", Count);
  va_list Arguments;
  va_start(Arguments, Count);
  for(int c = 0; c < Count; ++c)
    Keys[c] = va_arg(Arguments, int);
  va_end(Arguments);
  auto Call = [&]
  {
    return real_KeyQuestion(Topic, Default, Count, Keys[0], Keys[1], Keys[2], Keys[3], Keys[4], Keys[5],
                            Keys[6], Keys[7], Keys[8], Keys[9], Keys[10], Keys[11], Keys[12], Keys[13],
                            Keys[14], Keys[15]);
  };
  if(AskedAlready)
    return Call();
  KeysAsk Asking("keys", Topic, std::vector<int>(Keys, Keys + Count), Default);
  return Call();
}

FRONT(truth, TruthQuestion, "_ZN4game13TruthQuestionERK8festringii", cfestring&, int, int);
truth wrap_TruthQuestion(cfestring& Topic, int Default, int OtherKeyForTrue)
{
  KeysAsk Asking("yesno", Topic, { 'y', 'n' }, Default == YES ? 'y' : Default == NO ? 'n' : 0);
  AskedAlready = true;
  truth Answer = real_TruthQuestion(Topic, Default, OtherKeyForTrue);
  AskedAlready = false;
  return Answer;
}

FRONT(int, AskForKeyPress, "_ZN4game14AskForKeyPressERK8festring", cfestring&);
int wrap_AskForKeyPress(cfestring& Topic)
{
  if(AskedAlready)
    return real_AskForKeyPress(Topic);
  // The game tells its three uses apart only in the text (tests/ checks that
  // every one of them in the source is known here).
  if(std::strstr(Topic.CStr(), "any key"))
  {
    TopicAsk Asking("any", Topic);
    return real_AskForKeyPress(Topic);
  }
  if(std::strstr(Topic.CStr(), "direction key"))
  {
    DirectionAsk Asking(Topic, false, true, 0, -1);
    return real_AskForKeyPress(Topic);
  }
  TopicAsk Asking("key", Topic);
  return real_AskForKeyPress(Topic);
}

FRONT(int, DirectionQuestion, "_ZN4game17DirectionQuestionERK8festringbbii", cfestring&, truth, truth, int, int);
int wrap_DirectionQuestion(cfestring& Topic, truth RequireAnswer, truth AcceptYourself, int RepeatKey, int Last)
{
  DirectionAsk Asking(Topic, RequireAnswer, AcceptYourself, RepeatKey, Last);
  AskedAlready = true;
  int Answer = real_DirectionQuestion(Topic, RequireAnswer, AcceptYourself, RepeatKey, Last);
  AskedAlready = false;
  return Answer;
}

FRONT(v2, PositionQuestion, "_ZN4game16PositionQuestionERK8festring2v2PFvS3_EPFS3_S3_iEb",
      cfestring&, v2, positionhandler, positionkeyhandler, truth);
v2 wrap_PositionQuestion(cfestring& Topic, v2 Start, positionhandler Handler, positionkeyhandler Keys, truth Zoom)
{
  PositionAsk Asking(Topic, Handler == &game::LookHandler, Keys != 0);
  return real_PositionQuestion(Topic, Start, Handler, Keys, Zoom);
}

FRONT(void, AddMessage, "_ZN9msgsystem10AddMessageEPKcz", cchar*, ...);
void wrap_AddMessage(cchar* Format, ...)
{
  char Text[1024]; // as in message.cpp
  va_list Arguments;
  va_start(Arguments, Format);
  std::vsnprintf(Text, sizeof(Text), Format, Arguments);
  va_end(Arguments);
  real_AddMessage("%s", Text);
  // What the game made of it: a capital, a full stop, "x3", or nothing yet
  // while it collects several into one.
  if(!msgsystem::BigMessageMode)
    note_message();
}

FRONT(void, Printf, "_ZNK9rawbitmap6PrintfEP6bitmap2v2tPKcz", const rawbitmap*, bitmap*, v2, packcol16, cchar*, ...);
void wrap_Printf(const rawbitmap* Font, bitmap* To, v2 Pos, packcol16 Color, cchar* Format, ...)
{
  char Text[256]; // as in rawbit.cpp
  va_list Arguments;
  va_start(Arguments, Format);
  std::vsnprintf(Text, sizeof(Text), Format, Arguments);
  va_end(Arguments);
  // Every question over the map is printed here, also those of a command that
  // waits for a key by itself.
  if(Pos.X == 16 && Pos.Y == 8 && To == DOUBLE_BUFFER)
    question_line = Text;
  real_Printf(Font, To, Pos, Color, "%s", Text);
}

// The world is taken down, the character with it, but the game keeps pointing at
// them: the next game says that it runs, and draws, before it has made its own.
// With nobody there, as before the first game, in_game() knows.
FRONT(void, TakeDown, "_ZN4game6DeInitEv");
void wrap_TakeDown()
{
  real_TakeDown();
  game::SetPlayer(0);
}

FRONT(void, SetSeed, "_ZN6femath7SetSeedEm", ulong);
void wrap_SetSeed(ulong Seed)
{
  // The first call, from main(), is the clock; the others are the game's own.
  static bool First = true;
  std::uint32_t Given = First ? host_seed() : 0;
  First = false;
  real_SetSeed(Given ? Given : Seed);
}

FRONT(void, ReadSettings, "_ZN10ivanconfig10InitializeEv");
void wrap_ReadSettings()
{
  real_ReadSettings();
  // Only for this run: the player's settings file keeps its own size.
  if(host_window_width() && host_window_height())
  {
    ivanconfig::iStartingWindowWidth = host_window_width();
    ivanconfig::iStartingWindowHeight = host_window_height();
  }
}
