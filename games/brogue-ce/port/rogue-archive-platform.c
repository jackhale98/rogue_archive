// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Rogue Archive browser platform for Brogue: Community Edition.
//
// This file implements Brogue CE's `struct brogueConsole` platform interface
// (see src/platform/platform.h upstream) for a WebAssembly build that runs in
// a Web Worker. It does not change any game rules: it only moves screen cells
// out to the browser, brings input events in, and yields to the browser event
// loop (via Asyncify) wherever the native platforms would block or sleep.
//
// Parts of this file (fontIndex, remapping, the delay logic) are adapted from
// upstream src/platform/sdl2-platform.c, which is AGPL-3.0-or-later. This file
// is therefore distributed under the same license as Brogue CE.
//
// The build compiles upstream with -DBROGUE_WEB -DwebConsole=rogueArchiveConsole
// so that upstream main.c selects this console without any source patch. The
// upstream web-platform.c (a POSIX-socket server bridge) is NOT compiled.

// Brogue's headers define true/false; include them before emscripten.h, which
// cleanly replaces existing definitions with C/JS-compatible equivalents.
#include <limits.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include "platform.h"
#include "GlobalsBase.h"
#include "rogue-archive-port.h"
#include <emscripten.h>

#define PAUSE_BETWEEN_EVENT_POLLING 36 // same cadence as the SDL platform
#define FLUSH_CHECK_MS 1000 // how often a still command prompt looks whether to write the recording
#define MAX_REMAPS 128
#define CELL_BYTES 8 // u16 sprite index (LE), fg r,g,b, bg r,g,b (0..255)

// Event record exchanged with JavaScript: type, param1, param2, ctrl, shift.
#define EVENT_FIELDS 5

struct keypair {
    char from;
    char to;
};

static struct keypair remapping[MAX_REMAPS];
static size_t nremaps = 0;
static enum graphicsModes showGraphics = TEXT_GRAPHICS;
static rogueEvent lastEvent;
static uint8_t cells[ROWS * COLS * CELL_BYTES];
static boolean cellsChanged = true;
static double lastDelayTime = 0;
boolean portActive = false;

// Read-only snapshot of game state sent with each frame, so the browser can
// offer context-aware controls and a compact status bar. Nothing here is ever
// written back to the game. Field order is mirrored in adapter/state.ts; new
// fields go at the end so existing indices stay stable.
enum {
    ST_HP, ST_MAX_HP, ST_NUTRITION, ST_STRENGTH, ST_DEPTH, ST_DEEPEST, ST_GOLD,
    ST_CURSOR_X, ST_CURSOR_Y, ST_CURSOR_MODE, ST_UP_X, ST_UP_Y, ST_DOWN_X, ST_DOWN_Y,
    ST_TEXT_INPUT, ST_COLORS_DANCE, ST_PLAYBACK, ST_WAITING,
    // Context for the touch dock, read only while Brogue waits for a command:
    ST_ENEMY_ADJACENT,   // adjacentFightingDir() finds an enemy to fight (what `x` attacks)
    ST_ENEMIES_VISIBLE,  // hostile monsters the player can see
    ST_CAN_RETHROW,      // `T` would throw again: the last thrown item is still carried
    ST_NEEDS_REST,       // `Z` would rest until better (else it rests 100 turns), as autoRest() decides
    ST_SEARCHING,        // turns of the current search (`s`); the fifth is the strong one
    ST_FOOD_LETTER,      // inventory letter of the first food carried, 0 if none
    ST_PLAYBACK_PAUSED,  // a recording's playback is paused
    ST_OMNISCIENCE,      // playback omniscience is on
    ST_FIELDS
};
static int32_t state[ST_FIELDS];
// What the game is currently doing: blocked in nextKeyOrMouseEvent (and how)
// or busy (animating, auto-exploring, generating a level).
static boolean waitingForInput = false;
static boolean waitingTextInput = false;
static boolean waitingColorsDance = false;

// ---------------------------------------------------------------------------
// JavaScript bridge. The worker installs these hooks on `Module` before main().

EM_JS(void, ra_present, (const uint8_t *buf, int len, int playerX, int playerY, int mode, int inGame,
                         const int32_t *state, int stateLen), {
    Module.raPresent(HEAPU8.slice(buf, buf + len), playerX, playerY, mode, inGame,
                     HEAP32.slice(state >> 2, (state >> 2) + stateLen));
});

EM_JS(int, ra_poll_event, (int *out), {
    var e = Module.raPollEvent();
    if (!e) return 0;
    for (var i = 0; i < 5; i++) HEAP32[(out >> 2) + i] = e[i];
    return 1;
});

// Resolves when input arrives, a host command is pending, or `ms` elapses.
EM_ASYNC_JS(void, ra_wait_for_input, (int ms), {
    await Module.raWaitForInput(ms);
});

EM_JS(int, ra_modifier_held, (int modifier), {
    return Module.raModifierHeld(modifier) ? 1 : 0;
});

// Returns non-zero once if the host asked us to make progress durable
// (for example because the page is being hidden or the player is exiting).
EM_JS(int, ra_take_flush_request, (void), {
    return Module.raTakeFlushRequest() ? 1 : 0;
});

// Persists the save directory (IDBFS) and waits for the write to complete.
EM_ASYNC_JS(void, ra_sync_fs, (void), {
    await Module.raSyncFs();
});

EM_JS(void, ra_notify, (int eventId, int data1, int data2, const char *str1, const char *str2), {
    Module.raNotify(eventId, data1, data2, str1 ? UTF8ToString(str1) : "", str2 ? UTF8ToString(str2) : "");
});

EM_JS(void, ra_graphics_mode_changed, (int mode), {
    Module.raGraphicsModeChanged(mode);
});

// Brogue's message history (GlobalsBase.c messageArchive, a ring buffer) is
// read directly by the worker for the player-facing message log. Read-only.
EM_JS(void, ra_message_archive, (const void *base, int capacity, int stride, int offsetCount, int offsetTurn,
                                 int offsetFlags, int textLength, int position), {
    Module.raMessageArchive(HEAPU8, base, capacity, stride, offsetCount, offsetTurn, offsetFlags, textLength, position);
});

EM_JS(void, ra_game_exit, (int status), {
    Module.raGameExit(status);
});

// ---------------------------------------------------------------------------

// Tell the worker when Brogue's message archive gains or updates an entry.
static void reportMessageArchive(void) {
    static short lastPosition = -1;
    static unsigned char lastCount = 0;
    static unsigned long lastTurn = 0;
    const archivedMessage *newest =
        &messageArchive[(messageArchivePosition + MESSAGE_ARCHIVE_ENTRIES - 1) % MESSAGE_ARCHIVE_ENTRIES];
    if (messageArchivePosition == lastPosition && newest->count == lastCount && newest->turn == lastTurn) return;
    lastPosition = messageArchivePosition;
    lastCount = newest->count;
    lastTurn = newest->turn;
    ra_message_archive(messageArchive, MESSAGE_ARCHIVE_ENTRIES, (int) sizeof(archivedMessage),
                       (int) offsetof(archivedMessage, count), (int) offsetof(archivedMessage, turn),
                       (int) offsetof(archivedMessage, flags), (int) sizeof(newest->message),
                       messageArchivePosition);
}

// Read-only: the same checks the game makes, none of which change state.
// Enemies in the line of sight, not those only sensed from afar (telepathy, clairvoyance).
static int32_t visibleEnemies(void) {
    int32_t count = 0;
    for (creatureIterator it = iterateCreatures(monsters); hasNextCreature(it);) {
        creature *monst = nextCreature(&it);
        if (canDirectlySeeMonster(monst) && monstersAreEnemies(&player, monst)) count++;
    }
    return count;
}

// Mirrors the condition in upstream autoRest() (Time.c) for resting until better.
static boolean restWouldHeal(void) {
    return player.currentHP < player.info.maxHP
        || player.status[STATUS_HALLUCINATING]
        || player.status[STATUS_CONFUSED]
        || player.status[STATUS_NAUSEOUS]
        || player.status[STATUS_POISONED]
        || player.status[STATUS_DARKNESS]
        || cellHasTerrainFlag(player.loc, T_OBSTRUCTS_PASSABILITY);
}

static int32_t firstFoodLetter(void) {
    for (item *theItem = packItems->nextItem; theItem != NULL; theItem = theItem->nextItem) {
        if (theItem->category & FOOD) return (int32_t) (unsigned char) theItem->inventoryLetter;
    }
    return 0;
}

static void present(void) {
    reportMessageArchive();
    if (!cellsChanged) return;
    cellsChanged = false;
    int px = -1, py = -1;
    // (The dungeon is still what the player sees while Brogue tells of his death.)
    boolean inGame = (rogue.gameInProgress && !rogue.gameHasEnded) || showsDeath();
    if (inGame) {
        px = player.loc.x;
        py = player.loc.y;
    }
    memset(state, 0, sizeof(state));
    if (inGame) {
        state[ST_HP] = player.currentHP;
        state[ST_MAX_HP] = player.info.maxHP;
        state[ST_NUTRITION] = player.status[STATUS_NUTRITION];
        state[ST_STRENGTH] = rogue.strength - player.weaknessAmount;
        state[ST_DEPTH] = rogue.depthLevel;
        state[ST_DEEPEST] = rogue.deepestLevel;
        state[ST_GOLD] = (int32_t) rogue.gold;
        // Only stairs the player knows of.
        if (isKnown(rogue.upLoc)) {
            state[ST_UP_X] = rogue.upLoc.x;
            state[ST_UP_Y] = rogue.upLoc.y;
        }
        if (isKnown(rogue.downLoc)) {
            state[ST_DOWN_X] = rogue.downLoc.x;
            state[ST_DOWN_Y] = rogue.downLoc.y;
        }
        state[ST_SEARCHING] = player.status[STATUS_SEARCHING];
        state[ST_CAN_RETHROW] = rogue.lastItemThrown != NULL && itemIsCarried(rogue.lastItemThrown) ? 1 : 0;
        state[ST_FOOD_LETTER] = firstFoodLetter();
        // Only at a command prompt: the level is complete and stable there.
        if (waitingForInput && !waitingTextInput) {
            state[ST_ENEMY_ADJACENT] = adjacentFightingDir() != NO_DIRECTION ? 1 : 0;
            state[ST_ENEMIES_VISIBLE] = visibleEnemies();
            state[ST_NEEDS_REST] = restWouldHeal() ? 1 : 0;
        }
    }
    state[ST_CURSOR_X] = rogue.cursorLoc.x;
    state[ST_CURSOR_Y] = rogue.cursorLoc.y;
    state[ST_CURSOR_MODE] = rogue.cursorMode ? 1 : 0;
    state[ST_TEXT_INPUT] = waitingTextInput ? 1 : 0;
    state[ST_COLORS_DANCE] = waitingColorsDance ? 1 : 0;
    state[ST_PLAYBACK] = rogue.playbackMode ? 1 : 0;
    state[ST_PLAYBACK_PAUSED] = rogue.playbackPaused ? 1 : 0;
    state[ST_OMNISCIENCE] = rogue.playbackOmniscience ? 1 : 0;
    state[ST_WAITING] = waitingForInput ? 1 : 0;
    ra_present(cells, (int) sizeof(cells), px, py, (int) showGraphics, inGame ? 1 : 0, state, ST_FIELDS);
}

// The page may ask at any input wait or pause for the game to be made durable (it is
// being hidden, or the player leaves). flushRecording() writes Brogue's own recording,
// as Brogue does when its buffer fills or a level changes, up to the last finished turn.
// Its settings file, which the desktop game writes when it is closed, goes with it.
static void serviceHostRequests(void) {
    if (ra_take_flush_request()) {
        flushRecording();
        writeSettingsToConfig();
        ra_sync_fs();
    }
}

static char applyRemaps(char c) {
    for (size_t i = 0; i < nremaps; i++) {
        if (remapping[i].from == c) return remapping[i].to;
    }
    return c;
}

static boolean pollBrogueEvent(rogueEvent *returnEvent, boolean textInput) {
    int raw[EVENT_FIELDS];
    returnEvent->eventType = EVENT_ERROR;
    if (!ra_poll_event(raw)) {
        return false;
    }
    returnEvent->eventType = (enum eventTypes) raw[0];
    returnEvent->param1 = raw[1];
    returnEvent->param2 = raw[2];
    returnEvent->controlKey = raw[3] ? true : false;
    returnEvent->shiftKey = raw[4] ? true : false;
    if (returnEvent->eventType == KEYSTROKE && !textInput
        && returnEvent->param1 > 0 && returnEvent->param1 < 128) {
        returnEvent->param1 = (unsigned char) applyRemaps((char) returnEvent->param1);
    }
    return true;
}

// Like SDL_Delay, but reduces the delay if time has passed since the last delay.
static void delayUpTo(int ms) {
    double now = emscripten_get_now();
    double remaining = ms - (now - lastDelayTime);
    if (remaining > 0) {
        emscripten_sleep((unsigned int) remaining);
    }
    lastDelayTime = emscripten_get_now();
}

static void ra_gameLoop(void) {
    portActive = true;
    lastEvent.eventType = EVENT_ERROR;
    int statusCode = rogueMain();
    serviceHostRequests();
    writeSettingsToConfig(); // main.c's atexit(), which a page never reaches
    ra_sync_fs();
    ra_game_exit(statusCode);
    exit(statusCode);
}

static boolean ra_pauseForMilliseconds(short ms, PauseBehavior behavior) {
    if (waitingForInput) {
        waitingForInput = false;
        cellsChanged = true; // report the state change even if nothing was redrawn
    }
    reportScreen();
    present();
    delayUpTo(ms);
    serviceHostRequests();

    if (lastEvent.eventType != EVENT_ERROR
        && (lastEvent.eventType != MOUSE_ENTERED_CELL || behavior.interuptForMouseMove)) {
        return true;
    }

    return pollBrogueEvent(&lastEvent, false)
        && lastEvent.eventType != EVENT_ERROR
        && (lastEvent.eventType != MOUSE_ENTERED_CELL || behavior.interuptForMouseMove);
}

static void ra_nextKeyOrMouseEvent(rogueEvent *returnEvent, boolean textInput, boolean colorsDance) {
    if (!waitingForInput || waitingTextInput != textInput || waitingColorsDance != colorsDance) {
        waitingForInput = true;
        waitingTextInput = textInput;
        waitingColorsDance = colorsDance;
        cellsChanged = true; // report the new input state even if nothing was redrawn
    }
    reportScreen();
    present();

    if (lastEvent.eventType != EVENT_ERROR) {
        *returnEvent = lastEvent;
        lastEvent.eventType = EVENT_ERROR;
        return;
    }

    const double waitingSince = emscripten_get_now();
    while (true) {
        serviceHostRequests();
        if (pollBrogueEvent(returnEvent, textInput)) {
            waitingForInput = false;
            break;
        }
        // Every few turns, and when the player pauses, write the recording so that a tab
        // that vanishes loses little. (The worker stores each file Brogue writes at once.)
        if (recordingFlushDue((int) min(emscripten_get_now() - waitingSince, INT_MAX))) flushRecording();

        if (colorsDance) {
            shuffleTerrainColors(3, true);
            commitDraws();
            present();
            ra_wait_for_input(PAUSE_BETWEEN_EVENT_POLLING);
        } else {
            // Nothing animates: sleep until input or a host request arrives (or, at the
            // command prompt, until the recording is due to be written).
            ra_wait_for_input(recordingFlushDue(INT_MAX) ? FLUSH_CHECK_MS : INT_MAX);
        }
        lastDelayTime = emscripten_get_now();
    }
}

// Returns the sprite index for a glyph. Sprites <256 come from the text font
// sheet, 256+ from the tiles sheet. Copied from upstream sdl2-platform.c.
static int fontIndex(enum displayGlyph glyph) {
    if (glyph == G_UP_ARROW) return 0x90;
    if (glyph == G_DOWN_ARROW) return 0x91;
    if (glyph == G_LEFT_TRIANGLE) return 0x8e;

    if (glyph < 128) {
        return glyph;
    } else if (showGraphics == TILES_GRAPHICS || (showGraphics == HYBRID_GRAPHICS && isEnvironmentGlyph(glyph))) {
        return glyph + 128 - 2;
    } else {
        unsigned int code = glyphToUnicode(glyph);
        switch (code) {
            case U_MIDDLE_DOT: return 0x80;
            case U_FOUR_DOTS: return 0x81;
            case U_DIAMOND: return 0x82;
            case U_FLIPPED_V: return 0x83;
            case U_ARIES: return 0x84;
            case U_ESZETT: return 0xdf;
            case U_ANKH: return 0x85;
            case U_MUSIC_NOTE: return 0x86;
            case U_CIRCLE: return 0x87;
            case U_LIGHTNING_BOLT: return 0x99;
            case U_FILLED_CIRCLE: return 0x89;
            case U_NEUTER: return 0x8a;
            case U_U_ACUTE: return 0xda;
            case U_CURRENCY: return 0xa4;
            case U_UP_ARROW: return 0x90;
            case U_DOWN_ARROW: return 0x91;
            case U_LEFT_ARROW: return 0x92;
            case U_RIGHT_ARROW: return 0x93;
            case U_OMEGA: return 0x96;
            case U_CIRCLE_BARS: return 0x8c;
            case U_FILLED_CIRCLE_BARS: return 0x8d;
            case U_LEFT_TRIANGLE: return 0x8e;
            default:
                brogueAssert(code < 256);
                return code;
        }
    }
}

static uint8_t toByte(short component) {
    if (component <= 0) return 0;
    if (component >= 100) return 255;
    return (uint8_t) ((component * 255 + 50) / 100);
}

static void ra_plotChar(
    enum displayGlyph inputChar,
    short x, short y,
    short foreRed, short foreGreen, short foreBlue,
    short backRed, short backGreen, short backBlue
) {
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return;
    int sprite = fontIndex(inputChar);
    uint8_t *cell = &cells[(y * COLS + x) * CELL_BYTES];
    cell[0] = (uint8_t) (sprite & 0xff);
    cell[1] = (uint8_t) ((sprite >> 8) & 0xff);
    cell[2] = toByte(foreRed);
    cell[3] = toByte(foreGreen);
    cell[4] = toByte(foreBlue);
    cell[5] = toByte(backRed);
    cell[6] = toByte(backGreen);
    cell[7] = toByte(backBlue);
    cellsChanged = true;
}

static void ra_remap(const char *from, const char *to) {
    if (nremaps < MAX_REMAPS) {
        remapping[nremaps].from = from[0];
        remapping[nremaps].to = to[0];
        nremaps++;
    }
}

static boolean ra_modifierHeld(int modifier) {
    return ra_modifier_held(modifier) ? true : false;
}

static void ra_notifyEvent(short eventId, int data1, int data2, const char *str1, const char *str2) {
    ra_notify(eventId, data1, data2, str1, str2);
}

static enum graphicsModes ra_setGraphicsMode(enum graphicsModes mode) {
    showGraphics = mode;
    refreshScreen();
    cellsChanged = true;
    ra_graphics_mode_changed((int) mode);
    return mode;
}

// Designated initializers: if upstream reorders or renames members of
// struct brogueConsole, this fails to compile instead of silently misbinding.
struct brogueConsole rogueArchiveConsole = {
    .gameLoop = ra_gameLoop,
    .pauseForMilliseconds = ra_pauseForMilliseconds,
    .nextKeyOrMouseEvent = ra_nextKeyOrMouseEvent,
    .plotChar = ra_plotChar,
    .remap = ra_remap,
    .modifierHeld = ra_modifierHeld,
    .notifyEvent = ra_notifyEvent,
    .takeScreenshot = NULL,
    .setGraphicsMode = ra_setGraphicsMode,
};
