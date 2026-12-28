// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Replaces upstream's audio.cpp: this port has no sound. The licences of
// upstream's sound files do not all allow it (games/infra-arcana/LICENSES.md).
#include "audio.hpp"

namespace audio
{
void init_mixer() {}
void cleanup_mixer() {}
void init() {}
void cleanup() {}
void play(SfxId, int, int) {}
void play_from_direction(SfxId, Dir, int) {}
void try_play_ambient(int) {}
void stop_ambient() {}
void play_music(MusId) {}
void fade_out_music() {}
void set_music_volume(int) {}

}  // namespace audio
