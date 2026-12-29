// SPDX-License-Identifier: GPL-2.0-or-later
//
// In place of upstream's sfx.cpp and audio/ (stubs/audio.h): the port has no
// sound effects and no music (LICENSES.md).
#include "audio.h"
#include "sfx.h"

cfestring& audio::GetCurrentlyPlayedFile()
{
  static const festring None;
  return None;
}

bool soundeffects::bIsEnabled = false;
long soundeffects::lSfxVol = 0;
festring soundeffects::fsDataDir;

void soundeffects::playSound(festring) { }
void soundeffects::deInitSound() { }
