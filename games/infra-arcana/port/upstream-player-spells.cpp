// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Upstream's player_spells.cpp, unchanged, with a way to read the list of
// known spells (it keeps it to itself).
#include "src/player_spells.cpp"

#include "ask.hpp"

namespace ra
{
const std::vector<Spell*>& learned_spells()
{
    return s_learned_spells;
}

bool can_afford_spell(const Spell& spell)
{
    return can_fully_afford(spell);
}

}  // namespace ra
