// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shared between the files of the Rogue Archive port of Brogue CE.
//
// Some of Brogue's functions are linked through wrappers in these files
// (wasm-ld's --wrap, see WRAPPED in scripts/build.sh): __wrap_f() runs in place of
// f(), and __real_f() is Brogue's own. A wrapper only looks at what the game is
// doing and always calls the real function; upstream's source is not patched.

#ifndef ROGUE_ARCHIVE_PORT_H
#define ROGUE_ARCHIVE_PORT_H

#include "Rogue.h"

// True once the browser console runs the game. The wrappers do nothing of their
// own before that, nor in the Node conformance harness (no console at all there).
extern boolean portActive;

// ---- rogue-archive-save.c: the recording Brogue saves as it plays ----

// Brogue waits for a command in mainInputLoop (not in a prompt, menu or --MORE--).
extern boolean atCommandPrompt;
// Writes the game played so far to its file, up to the last finished turn.
void flushRecording(void);
// At the command prompt: whether enough has happened, or enough time has passed
// (milliseconds waited since the last key), for the recording to be written now.
boolean recordingFlushDue(int idleMs);

// ---- rogue-archive-screens.c: what Brogue is asking or showing ----

// Around moveCursor(): the player gives a command, or chooses a target on the map.
void beginMap(boolean command);
void endMap(void);
// Tells the page what Brogue waits for, if that has changed.
void reportScreen(void);
boolean showsDeath(void);
boolean isKnown(pos loc);

#endif
