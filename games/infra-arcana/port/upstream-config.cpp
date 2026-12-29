// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Upstream's config.cpp, unchanged, with a way to read which options the
// options screen shows (it keeps them to itself), and to say that the game is
// played with text: whether the map is drawn with tiles is the page's choice
// (adapter/tiles.ts), which each frame has the numbers for.
#include "src/config.cpp"

#include "ask.hpp"

namespace ra
{
void use_text_mode()
{
    s_is_tiles_mode = false;

    update_render_dims();
}

const std::vector<const config::Option*>& current_options()
{
    static std::vector<const config::Option*> options;

    options.assign(std::begin(s_current_options), std::end(s_current_options));

    return options;
}

config::OptionSubmenuType current_options_submenu()
{
    return s_current_submenu;
}

}  // namespace ra
