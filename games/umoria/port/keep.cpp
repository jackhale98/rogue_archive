// SPDX-License-Identifier: GPL-3.0-or-later
//
// Keeps the game in its save file while it goes on.
//
// The game saves when its player leaves, and iOS ends a page without a word. So
// whenever the game waits for a command it is written to its save file, exactly
// as "save and quit" (saveChar) writes it, and then goes on as if nothing had
// happened. The function that writes is static, so this file is compiled with
// the game's own around it.
#include "game_save.cpp"

#include "port.hpp"

namespace ra {

bool keeping = false;

bool keep_game() {
    static Player_t player;
    static Monster_t creatures[MON_TOTAL_ALLOCATIONS];
    std::uint32_t seed = getRandomSeed();
    bool dead = game.character_is_dead;
    player = py;
    std::memcpy(static_cast<void *>(creatures), monsters, sizeof creatures);
    keeping = true;

    // What saveChar() does first, without its messages: the end of searching
    // (playerSearchOff) and of the weight of the pack.
    if ((py.flags.status & config::player::status::PY_SEARCH) != 0) {
        playerChangeSpeed(-1);
        py.flags.status &= ~config::player::status::PY_SEARCH;
        py.flags.food_digested--;
    }
    playerChangeSpeed(-py.pack.heaviness);
    py.pack.heaviness = 0;
    // Someone who was killed is written as the game does when its terminal is
    // taken away: the next start shows the tomb, and the score is still counted.
    game.character_is_dead = false;

    bool ok = false;
    fileptr = fopen(config::files::save_game.c_str(), "wb");
    if (fileptr != nullptr) {
        xor_byte = 0;
        wrByte(CURRENT_VERSION_MAJOR);
        xor_byte = 0;
        wrByte(CURRENT_VERSION_MINOR);
        xor_byte = 0;
        wrByte(CURRENT_VERSION_PATCH);
        xor_byte = 0;
        wrByte((uint8_t)(randomNumber(256) - 1));
        ok = svWrite();
        ok = fclose(fileptr) != EOF && ok;
        // The file is this character's own now: saving may write over it.
        from_save_file = 1;
    }

    keeping = false;
    game.character_is_dead = dead;
    py = player;
    std::memcpy(static_cast<void *>(monsters), creatures, sizeof creatures);
    setRandomSeed(seed - 1);
    return ok;
}

} // namespace ra
