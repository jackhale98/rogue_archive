// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Keeping the game in progress on disk.
//
// A Brogue save is a recording: a header with the number of turns played, then
// every command, with a checksum of the random numbers (RNG_CHECK) at the end of
// each turn. Loading plays it back. Brogue itself writes the file when its buffer
// is full, on a new level, on saving and on dying. A browser tab can vanish at
// any moment, so the port also writes it when the page is hidden and every few
// turns.
//
// The file must only ever be written up to a point where a playback can stop: the
// command prompt, or the end of a turn. In the middle of a turn (a message's
// --MORE--) the header's turn count is already raised but the turn's checksum is
// not recorded yet, and in the middle of a command (a question such as "Venture
// into flame?") the command's keys may still be taken back (cancelKeystroke).

#include <string.h>
#include <sys/stat.h>
#include "Rogue.h"
#include "GlobalsBase.h"
#include "rogue-archive-port.h"

boolean atCommandPrompt = false;

// The last point where the recording can be cut: how much of the buffer belongs to
// it, and the header values of that moment. `fileLength` tells whether Brogue has
// written the buffer itself since then.
static struct {
    short buffered;
    unsigned long fileLength;
    unsigned long turn;
    short deepestLevel;
} safePoint;

// The game turn of the last write, and whether anything was recorded since.
static unsigned long lastFlushTurn = 0;
#define FLUSH_EVERY_TURNS 10
#define FLUSH_AFTER_IDLE_MS 1500

static boolean isRecording(void) {
    return rogue.recording && !rogue.playbackMode;
}

static void markSafePoint(void) {
    safePoint.buffered = locationInRecordingBuffer;
    safePoint.fileLength = lengthOfPlaybackFile;
    safePoint.turn = rogue.playerTurnNumber;
    safePoint.deepestLevel = rogue.deepestLevel;
}

// moveCursor() is where Brogue waits for input on the map: called by mainInputLoop with
// its buttons (a command), and by chooseTarget without (a target for a throw or a spell).
boolean __real_moveCursor(boolean *targetConfirmed, boolean *canceled, boolean *tabKey, pos *targetLoc,
                          rogueEvent *event, buttonState *state, boolean colorsDance, boolean keysMoveCursor,
                          boolean targetCanLeaveMap);
boolean __wrap_moveCursor(boolean *targetConfirmed, boolean *canceled, boolean *tabKey, pos *targetLoc,
                          rogueEvent *event, buttonState *state, boolean colorsDance, boolean keysMoveCursor,
                          boolean targetCanLeaveMap) {
    const boolean wasAtCommandPrompt = atCommandPrompt;
    atCommandPrompt = portActive && state != NULL;
    if (atCommandPrompt && isRecording()) markSafePoint();
    beginMap(state != NULL);
    const boolean result = __real_moveCursor(targetConfirmed, canceled, tabKey, targetLoc, event, state,
                                             colorsDance, keysMoveCursor, targetCanLeaveMap);
    endMap();
    atCommandPrompt = wasAtCommandPrompt;
    return result;
}

void flushRecording(void) {
    if (!isRecording()) return;
    if (atCommandPrompt) markSafePoint();
    if (safePoint.fileLength != lengthOfPlaybackFile || safePoint.buffered > locationInRecordingBuffer) {
        // Brogue wrote the file itself since the last safe point (a new level, the
        // end of the game): what it wrote is complete, and there is nothing to add yet.
        return;
    }
    if (safePoint.buffered > 0) {
        // Write up to the safe point; keep what was recorded after it in the buffer, where
        // Brogue still expects it (it may take the last keystroke back).
        static unsigned char unfinished[INPUT_RECORD_BUFFER_MAX_SIZE];
        const short unfinishedLength = locationInRecordingBuffer - safePoint.buffered;
        const unsigned long turn = rogue.playerTurnNumber;
        const short deepestLevel = rogue.deepestLevel;
        memcpy(unfinished, inputRecordBuffer + safePoint.buffered, unfinishedLength);
        locationInRecordingBuffer = safePoint.buffered;
        rogue.playerTurnNumber = safePoint.turn;
        rogue.deepestLevel = safePoint.deepestLevel;
        flushBufferToFile();
        rogue.playerTurnNumber = turn;
        rogue.deepestLevel = deepestLevel;
        memcpy(inputRecordBuffer, unfinished, unfinishedLength);
        locationInRecordingBuffer = unfinishedLength;
        safePoint.buffered = 0;
        safePoint.fileLength = lengthOfPlaybackFile;
    }
    lastFlushTurn = safePoint.turn;
}

// Also at a question or a page: what was finished before it is worth keeping too.
boolean recordingFlushDue(int idleMs) {
    if (!isRecording()) return false;
    if (atCommandPrompt) markSafePoint();
    if (safePoint.buffered <= 0 || safePoint.fileLength != lengthOfPlaybackFile
        || safePoint.buffered > locationInRecordingBuffer) {
        return false;
    }
    if (safePoint.turn < lastFlushTurn) lastFlushTurn = 0; // a new game
    return idleMs >= FLUSH_AFTER_IDLE_MS || safePoint.turn >= lastFlushTurn + FLUSH_EVERY_TURNS;
}

// ---- Loading ----

// Earlier versions of this port could write the file in the middle of a turn, which
// left a save that lacks only the last turn's checksum. Brogue then declared the
// whole game out of sync. Such a file is complete in every other way, so while a
// save loads, a check at the very end of the file with nothing left to compare
// passes, and its value is added to the new recording that Brogue makes of a loaded
// game. (If loading fails, Brogue leaves the save as it was.)
static boolean loadingSave = false;
static unsigned long loadedFileSize = 0;
#define MAX_MISSING_CHECKS 8
static unsigned char missingChecks[MAX_MISSING_CHECKS];
static short missingCheckCount = 0;

void __real_RNGCheck(void);
void __wrap_RNGCheck(void) {
    if (loadingSave && rogue.playbackMode
        && (recordingLocation >= lengthOfPlaybackFile || recordingLocation >= loadedFileSize)
        && missingCheckCount < MAX_MISSING_CHECKS) {

        // The same random number RNGCheck() draws, so the game goes on exactly as it would have.
        const short oldRNG = rogue.RNG;
        rogue.RNG = RNG_SUBSTANTIVE;
        missingChecks[missingCheckCount++] = (unsigned char) rand_range(0, 255);
        rogue.RNG = oldRNG;
        return;
    }
    __real_RNGCheck();
    // The end of a turn: a playback can stop here.
    if (portActive && isRecording()) markSafePoint();
}

boolean __real_loadSavedGame(void);
boolean __wrap_loadSavedGame(void) {
    struct stat file;
    missingCheckCount = 0;
    loadedFileSize = stat(currentFilePath, &file) == 0 ? (unsigned long) file.st_size : 0;
    loadingSave = portActive && loadedFileSize > 0;
    const boolean loaded = __real_loadSavedGame();
    loadingSave = false;
    if (portActive && loaded && isRecording()) {
        // The new recording is a copy of what was played back: say so in its header, which
        // still has the loaded file's length (longer, if the file ended in an unfinished command).
        lengthOfPlaybackFile = recordingLocation - locationInRecordingBuffer;
        // Put the checks the file lacked before the "saved game loaded" mark Brogue just recorded.
        const short added = 2 * missingCheckCount;
        memmove(inputRecordBuffer + added, inputRecordBuffer, locationInRecordingBuffer);
        for (short i = 0; i < missingCheckCount; i++) {
            inputRecordBuffer[2 * i] = RNG_CHECK;
            inputRecordBuffer[2 * i + 1] = missingChecks[i];
        }
        locationInRecordingBuffer += added;
        recordingLocation += added;
        lastFlushTurn = 0;
    }
    return loaded;
}
