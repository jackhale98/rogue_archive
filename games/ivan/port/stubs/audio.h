// SPDX-License-Identifier: GPL-2.0-or-later
//
// In place of upstream's audio/, which plays MIDI files through RtMidi (and is
// GPL version 2 only, LICENSES.md): the functions the game calls, which do
// nothing. The port has no music.
#ifndef RA_IVAN_AUDIO_H
#define RA_IVAN_AUDIO_H

#include <cstdint>
#include <string>
#include <vector>

#include "festring.h"

class audio
{
 public:
  enum { STOPPED = 0, PLAYING = 1 };
  enum { MAX_INTENSITY_VOLUME = 127 };
  static void Init(cfestring&) { }
  static int GetMIDIOutputDevices(std::vector<std::string>&) { return 0; }
  static int ChangeMIDIOutputDevice(int) { return 0; }
  static cfestring& GetCurrentlyPlayedFile();
  static void SetVolumeLevel(int) { }
  static void IntensityLevel(int) { }
  static void LoadMIDIFile(cfestring&, int, int) { }
  static void ClearMIDIPlaylist(cfestring& = CONST_S("")) { }
  static void SetPlaybackStatus(std::uint8_t) { }
};

#endif
