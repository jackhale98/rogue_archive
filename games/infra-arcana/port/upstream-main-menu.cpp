// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Upstream's main_menu.cpp, unchanged, with a way to read the quote it shows.
#include "src/main_menu.cpp"

#include "ask.hpp"

namespace ra
{
std::string main_menu_quote()
{
    return s_current_quote;
}

}  // namespace ra
