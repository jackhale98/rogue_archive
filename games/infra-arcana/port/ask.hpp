// SPDX-License-Identifier: AGPL-3.0-or-later
#ifndef ROGUE_ARCHIVE_ASK_HPP
#define ROGUE_ARCHIVE_ASK_HPP

#include <string>
#include <vector>

#include "colors.hpp"
#include "host.hpp"
#include "panel.hpp"
#include "pos.hpp"

class Spell;

namespace io
{
struct InputData;
}  // namespace io

namespace config
{
class Option;
enum class OptionSubmenuType;
}  // namespace config

namespace ra
{
// A text the game drew in this frame, before it was cut into lines (io.cpp).
struct DrawnText
{
    Panel panel;
    P pos;
    std::string str;
    Color color;
};

const std::vector<DrawnText>& drawn_texts();

// What the game shows and asks now, as JSON, read from its own objects.
std::string describe(bool is_waiting);

// The next description holds the whole message history, not only what is new.
void forget_history();

// Turns an event into the input the game reads. False if it means nothing on
// this screen (it is then dropped).
bool to_input(const Event& event, io::InputData& input);

// Added to a GameCmd: an input that stands for this command, whatever keys the
// player's input mode has for it (ask.cpp, to_cmd).
inline constexpr int g_cmd_key = 1 << 24;

// What upstream keeps to its own source files (upstream-*.cpp).
const std::vector<Spell*>& learned_spells();
bool can_afford_spell(const Spell& spell);
const std::vector<const config::Option*>& current_options();
config::OptionSubmenuType current_options_submenu();
std::string main_menu_quote();

// Draws the map with characters, whatever the options say.
void use_text_mode();

}  // namespace ra

#endif  // ROGUE_ARCHIVE_ASK_HPP
