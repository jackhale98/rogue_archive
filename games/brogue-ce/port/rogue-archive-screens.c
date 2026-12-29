// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Brogue is asking or showing.
//
// Brogue asks for things deep inside its functions, and each question has its own
// loop waiting for a key. The functions that ask are wrapped (see WRAPPED in
// scripts/build.sh): a wrapper notes what is asked, calls Brogue's own function,
// and takes the note back. While Brogue waits, the newest note goes to the page as
// JSON with the data the question is about, read from Brogue's own structures, so
// the page can offer the right buttons, or ask in a dialog of its own. The answer
// comes back as the keys and clicks Brogue expects.
//
// Nothing here changes the game: the notes are only written while the browser
// console runs, and with the cosmetic random numbers selected, which a recording
// does not depend on.

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "Rogue.h"
#include "GlobalsBase.h"
#include "Globals.h"
#include "rogue-archive-port.h"
#include <emscripten.h>

EM_JS(void, ra_screen, (const char *json), {
    Module.raScreen(json ? UTF8ToString(json) : null);
});

// The file the player chose in the page's own list: copies its path and returns true, once.
EM_JS(int, ra_take_chosen_file, (char *path, int size), {
    var chosen = Module.raTakeChosenFile();
    if (!chosen) return 0;
    stringToUTF8(chosen, path, size);
    return 1;
});

// ---- Notes: a stack, as a question can lead to another ----

#define MAX_NOTES 16
typedef struct note {
    const char *kind;
    char *json;
} note;
static note notes[MAX_NOTES];
static int noteCount = 0;
static unsigned long serials = 0;

// The JSON being written, and the last one sent.
static char *out = NULL;
static size_t outSize = 0, outUsed = 0;
static char *lastSent = NULL;

static char *copyOf(const char *text) {
    const size_t size = strlen(text) + 1;
    char *copy = malloc(size);
    if (copy) memcpy(copy, text, size);
    return copy;
}

static void put(const char *format, ...) {
    va_list args;
    for (;;) {
        va_start(args, format);
        const int length = vsnprintf(out ? out + outUsed : NULL, out ? outSize - outUsed : 0, format, args);
        va_end(args);
        if (length < 0) return;
        if (out && outUsed + (size_t) length < outSize) {
            outUsed += (size_t) length;
            return;
        }
        outSize = (outSize ? outSize * 2 : 4096) + (size_t) length;
        out = realloc(out, outSize);
    }
}

// Brogue's text without its colour escapes (COLOR_ESCAPE and three bytes).
static void putText(const char *text) {
    put("\"");
    for (const char *p = text ? text : ""; *p; p++) {
        const unsigned char c = (unsigned char) *p;
        if (c == COLOR_ESCAPE) {
            for (int i = 0; i < 3 && p[1]; i++) p++;
        } else if (c == '"' || c == '\\') {
            put("\\%c", c);
        } else if (c < 32 || c > 126) {
            put("\\u%04x", c);
        } else {
            put("%c", c);
        }
    }
    put("\"");
}

static void putField(const char *name, const char *text) {
    put(",\"%s\":", name);
    putText(text);
}

static void putNumber(const char *name, long value) {
    put(",\"%s\":%li", name, value);
}

static void putFlag(const char *name, boolean value) {
    if (value) put(",\"%s\":true", name);
}

static short savedRNG;

// begin() ... put ... commit(): writes a note; end() takes it back.
static void begin(const char *kind) {
    savedRNG = rogue.RNG;
    rogue.RNG = RNG_COSMETIC;
    outUsed = 0;
    put("{\"kind\":\"%s\",\"serial\":%lu", kind, ++serials);
    if (noteCount < MAX_NOTES) notes[noteCount].kind = kind;
}

static void commit(void) {
    put("}");
    if (noteCount < MAX_NOTES) notes[noteCount].json = copyOf(out);
    noteCount++;
    rogue.RNG = savedRNG;
}

static void end(void) {
    if (noteCount <= 0) return;
    noteCount--;
    if (noteCount < MAX_NOTES) {
        free(notes[noteCount].json);
        notes[noteCount].json = NULL;
    }
}

static const char *current(void) {
    return noteCount > 0 && noteCount <= MAX_NOTES ? notes[noteCount - 1].kind : "";
}

static boolean asking(const char *kind) {
    return strcmp(current(), kind) == 0;
}

// Called at every wait and pause: tells the page what Brogue asks or shows now, if that changed.
void reportScreen(void) {
    const char *json = noteCount > 0 && noteCount <= MAX_NOTES ? notes[noteCount - 1].json : NULL;
    if (json == NULL && lastSent == NULL) return;
    if (json != NULL && lastSent != NULL && strcmp(json, lastSent) == 0) return;
    free(lastSent);
    lastSent = json ? copyOf(json) : NULL;
    ra_screen(json);
}

// ---- Items ----

static const char *categoryName(unsigned short category) {
    switch (category) {
        case FOOD: return "food";
        case WEAPON: return "weapon";
        case ARMOR: return "armor";
        case POTION: return "potion";
        case SCROLL: return "scroll";
        case STAFF: return "staff";
        case WAND: return "wand";
        case RING: return "ring";
        case CHARM: return "charm";
        case GOLD: return "gold";
        case AMULET: return "amulet";
        case GEM: return "gem";
        case KEY: return "key";
        default: return "other";
    }
}

static void putItemFields(item *theItem) {
    char name[COLS * 3];
    itemName(theItem, name, true, true, NULL);
    upperCase(name);
    put("\"key\":\"%c\"", theItem->inventoryLetter);
    putField("name", name);
    putField("type", categoryName(theItem->category));
    if (theItem->flags & ITEM_EQUIPPED)
        putField("used", theItem->category & WEAPON ? "in hand" : "worn");
    // Darts, javelins: what belongs to one quiver is made for throwing.
    putFlag("thrown", (theItem->category & WEAPON) && theItem->quiverNumber > 0);
    // As the inventory shows it: good or bad magic, once detected.
    if ((theItem->flags & ITEM_MAGIC_DETECTED) && !(theItem->category & PRENAMED_CATEGORY))
        putNumber("magic", itemMagicPolarity(theItem));
}

static void putPack(unsigned short categoryMask, unsigned long requiredFlags, unsigned long forbiddenFlags) {
    put(",\"pack\":[");
    boolean first = true;
    // What is in use first, as in Brogue's own list, then in the pack's order.
    for (int pass = 0; pass < 2; pass++) {
        for (item *theItem = packItems->nextItem; theItem != NULL; theItem = theItem->nextItem) {
            if (((theItem->flags & ITEM_EQUIPPED) != 0) != (pass == 0)) continue;
            put(first ? "{" : ",{");
            first = false;
            putItemFields(theItem);
            putFlag("suits", (theItem->category & categoryMask)
                && !(~(theItem->flags) & requiredFlags)
                && !(theItem->flags & forbiddenFlags));
            put("}");
        }
    }
    put("]");
}

// The question promptForItemOfType() asks, while the inventory answers it.
static const char *itemQuestion = NULL;
// The item last chosen or looked at: what a new letter is for.
static item *chosenItem = NULL;

char __real_displayInventory(unsigned short categoryMask, unsigned long requiredFlags,
                             unsigned long forbiddenFlags, boolean waitForAcknowledge, boolean includeButtons);
char __wrap_displayInventory(unsigned short categoryMask, unsigned long requiredFlags,
                             unsigned long forbiddenFlags, boolean waitForAcknowledge, boolean includeButtons) {
    if (!portActive) {
        return __real_displayInventory(categoryMask, requiredFlags, forbiddenFlags, waitForAcknowledge,
                                       includeButtons);
    }
    begin("inventory");
    if (itemQuestion && !waitForAcknowledge) putField("prompt", itemQuestion);
    itemQuestion = NULL;
    putFlag("actions", includeButtons);
    putNumber("room", MAX_PACK_ITEMS - numberOfItemsInPack());
    putPack(categoryMask, requiredFlags, forbiddenFlags);
    commit();
    const char answer = __real_displayInventory(categoryMask, requiredFlags, forbiddenFlags,
                                                waitForAcknowledge, includeButtons);
    end();
    return answer;
}

item *__real_promptForItemOfType(unsigned short category, unsigned long requiredFlags,
                                 unsigned long forbiddenFlags, char *prompt, boolean allowInventoryActions);
item *__wrap_promptForItemOfType(unsigned short category, unsigned long requiredFlags,
                                 unsigned long forbiddenFlags, char *prompt, boolean allowInventoryActions) {
    itemQuestion = prompt;
    item *answer = __real_promptForItemOfType(category, requiredFlags, forbiddenFlags, prompt,
                                              allowInventoryActions);
    itemQuestion = NULL;
    if (portActive && answer) chosenItem = answer;
    return answer;
}

unsigned long __real_printCarriedItemDetails(item *theItem, short x, short y, short width,
                                             boolean includeButtons);
static item *detailsOf = NULL;
static boolean detailsNoted = false; // by the text's box, for the wait after it
unsigned long __wrap_printCarriedItemDetails(item *theItem, short x, short y, short width,
                                             boolean includeButtons) {
    if (portActive) detailsOf = chosenItem = theItem;
    const unsigned long answer = __real_printCarriedItemDetails(theItem, x, y, width, includeButtons);
    if (detailsNoted) end();
    detailsNoted = false;
    detailsOf = NULL;
    return answer;
}

// ---- Boxes of text and buttons ----

// The buttons a player can see, with the key each answers to and its place for a click.
static void putButtons(const brogueButton *buttons, short buttonCount) {
    put(",\"buttons\":[");
    boolean first = true;
    for (int i = 0; i < buttonCount; i++) {
        const brogueButton *button = &buttons[i];
        if (!(button->flags & B_DRAW) || !(button->flags & B_ENABLED)) continue;
        put(first ? "{" : ",{");
        first = false;
        put("\"key\":%li,\"x\":%i,\"y\":%i", (long) button->hotkey[0], button->x, button->y);
        putField("text", button->text);
        put("}");
    }
    put("]");
}

static boolean asksInBox(void) {
    return asking("confirm") || asking("alert") || asking("item");
}

short __real_buttonInputLoop(brogueButton *buttons, short buttonCount, short winX, short winY,
                             short winWidth, short winHeight, rogueEvent *returnEvent);

static char *statsJson = NULL; // the statistics screen is about to wait
static void beginStats(void);

short __wrap_buttonInputLoop(brogueButton *buttons, short buttonCount, short winX, short winY,
                             short winWidth, short winHeight, rogueEvent *returnEvent) {
    // The inventory, the save list and the boxes below have their own notes.
    const boolean noted = !portActive || asksInBox() || asking("inventory") || asking("files") || asking("choice");
    if (!noted) {
        if (statsJson) {
            beginStats();
        } else {
            begin("choice");
            putButtons(buttons, buttonCount);
            commit();
        }
    }
    const short answer = __real_buttonInputLoop(buttons, buttonCount, winX, winY, winWidth, winHeight,
                                                returnEvent);
    if (!noted) end();
    return answer;
}

// The last text shown without buttons: what the next --MORE-- is about, when a recording goes wrong.
static char *notice = NULL;

short __real_printTextBox(char *textBuf, short x, short y, short width, const color *foreColor,
                          const color *backColor, brogueButton *buttons, short buttonCount);
short __wrap_printTextBox(char *textBuf, short x, short y, short width, const color *foreColor,
                          const color *backColor, brogueButton *buttons, short buttonCount) {
    boolean noted = false;
    if (portActive && detailsOf) {
        begin("item");
        put(",");
        putItemFields(detailsOf);
        detailsOf = NULL;
        putField("text", textBuf);
        putButtons(buttons, buttonCount);
        commit();
        // Without buttons Brogue draws the box and waits for a key afterwards.
        if (buttonCount == 0) detailsNoted = true;
        else noted = true;
    } else if (portActive && buttonCount == 0) {
        free(notice);
        notice = rogue.playbackOOS ? copyOf(textBuf) : NULL;
    } else if (portActive && !asksInBox()) {
        begin("choice");
        putField("text", textBuf);
        putButtons(buttons, buttonCount);
        commit();
        noted = true;
    }
    const short answer = __real_printTextBox(textBuf, x, y, width, foreColor, backColor, buttons, buttonCount);
    if (noted) end();
    return answer;
}

boolean __real_confirm(char *prompt, boolean alsoDuringPlayback);
boolean __wrap_confirm(char *prompt, boolean alsoDuringPlayback) {
    if (!portActive) return __real_confirm(prompt, alsoDuringPlayback);
    begin("confirm");
    putField("text", prompt);
    commit();
    const boolean answer = __real_confirm(prompt, alsoDuringPlayback);
    end();
    return answer;
}

void __real_dialogAlert(char *message);
void __wrap_dialogAlert(char *message) {
    if (portActive) {
        begin("alert");
        putField("text", message);
        commit();
    }
    __real_dialogAlert(message);
    if (portActive) end();
}

// ---- Typing ----

boolean __real_getInputTextString(char *inputText, const char *prompt, short maxLength, char *defaultEntry,
                                  const char *promptSuffix, short textEntryType, boolean useDialogBox);
boolean __wrap_getInputTextString(char *inputText, const char *prompt, short maxLength, char *defaultEntry,
                                  const char *promptSuffix, short textEntryType, boolean useDialogBox) {
    if (portActive) {
        begin("text");
        putField("prompt", prompt);
        putField("value", defaultEntry);
        putField("suffix", promptSuffix);
        putNumber("max", maxLength - (long) strlen(promptSuffix));
        putFlag("numbers", textEntryType == TEXT_INPUT_NUMBERS);
        putFlag("file", textEntryType == TEXT_INPUT_FILENAME);
        commit();
    }
    const boolean answer = __real_getInputTextString(inputText, prompt, maxLength, defaultEntry, promptSuffix,
                                                     textEntryType, useDialogBox);
    if (portActive) end();
    return answer;
}

// Outside typed text, only Relabel waits for a single key: the item's new letter.
char __real_nextKeyPress(boolean textInput);
char __wrap_nextKeyPress(boolean textInput) {
    const boolean noted = !portActive || asking("text");
    if (!noted) {
        begin("letter");
        if (chosenItem && itemIsCarried(chosenItem)) put(",\"of\":\"%c\"", chosenItem->inventoryLetter);
        putPack(ALL_ITEMS, 0, 0);
        commit();
    }
    const char answer = __real_nextKeyPress(textInput);
    if (!noted) end();
    return answer;
}

// ---- Files ----

boolean __real_dialogChooseFile(char *path, const char *suffix, const char *prompt);
boolean __wrap_dialogChooseFile(char *path, const char *suffix, const char *prompt) {
    if (!portActive) return __real_dialogChooseFile(path, suffix, prompt);
    // "Continue" on the title screen has already said which file.
    if (ra_take_chosen_file(path, BROGUE_FILENAME_MAX)) return true;
    begin("files");
    putField("prompt", prompt);
    putField("suffix", suffix);
    commit();
    const boolean answer = __real_dialogChooseFile(path, suffix, prompt);
    end();
    // Chosen in the page's list, which then closes this one.
    return ra_take_chosen_file(path, BROGUE_FILENAME_MAX) ? true : answer;
}

// Each variant of Brogue writes its own version into its files, and refuses the
// others'. The title screen lists all of them together, so opening one selects its
// variant, as choosing it from the title's menu would.
boolean __real_openFile(const char *path);
boolean __wrap_openFile(const char *path) {
    const boolean opened = __real_openFile(path);
    if (portActive && opened) {
        char version[16] = "";
        FILE *file = fopen(path, "rb");
        if (file) {
            if (fread(version, 1, 15, file) != 15) version[0] = '\0';
            fclose(file);
        }
        const int variant = strncmp(version, "RB ", 3) == 0 ? VARIANT_RAPID_BROGUE
            : strncmp(version, "BB ", 3) == 0 ? VARIANT_BULLET_BROGUE
            : strncmp(version, "CE ", 3) == 0 ? VARIANT_BROGUE
            : gameVariant;
        if (variant != gameVariant) {
            gameVariant = variant;
            initializeGameVariant();
        }
    }
    return opened;
}

// ---- Pages ----

void __real_printHelpScreen(void);
void __wrap_printHelpScreen(void) {
    if (portActive) {
        begin("help");
        commit();
    }
    __real_printHelpScreen();
    if (portActive) end();
}

static void putDiscoveries(unsigned short category, short count) {
    const itemTable *table = tableForItemCategory(category);
    long totalFrequency = 0;
    for (int i = 0; i < count; i++) {
        if (!table[i].identified) totalFrequency += table[i].frequency;
    }
    for (int i = 0; i < count; i++) {
        put(category == SCROLL && i == 0 ? "{" : ",{");
        put("\"type\":\"%s\"", categoryName(category));
        putField("name", table[i].name);
        if (table[i].identified) {
            putFlag("known", true);
            putField("text", table[i].description);
        } else if (table[i].frequency > 0 && totalFrequency > 0) {
            putNumber("percent", table[i].frequency * 100 / totalFrequency);
        }
        putNumber("magic", magicCharDiscoverySuffix(category, i));
        put("}");
    }
}

void __real_printDiscoveriesScreen(void);
void __wrap_printDiscoveriesScreen(void) {
    if (portActive) {
        begin("discoveries");
        put(",\"kinds\":[");
        putDiscoveries(SCROLL, gameConst->numberScrollKinds);
        putDiscoveries(POTION, gameConst->numberPotionKinds);
        putDiscoveries(RING, NUMBER_RING_KINDS);
        putDiscoveries(STAFF, NUMBER_STAFF_KINDS);
        putDiscoveries(WAND, gameConst->numberWandKinds);
        put("]");
        commit();
    }
    __real_printDiscoveriesScreen();
    if (portActive) end();
}

// All feats with how they stand, or only those achieved.
static void putFeats(boolean achievedOnly) {
    put(",\"feats\":[");
    boolean first = true;
    for (int i = 0; i < gameConst->numberFeats; i++) {
        const boolean open = rogue.featRecord[i] == featTable[i].initialValue;
        if (achievedOnly && !rogue.featRecord[i]) continue;
        put(first ? "{" : ",{");
        first = false;
        put("\"state\":\"%s\"", open ? "open" : rogue.featRecord[i] ? "achieved" : "failed");
        putField("name", featTable[i].name);
        putField("text", featTable[i].description);
        put("}");
    }
    put("]");
}

void __real_displayFeatsScreen(void);
void __wrap_displayFeatsScreen(void) {
    if (portActive) {
        begin("feats");
        putFeats(false);
        commit();
    }
    __real_displayFeatsScreen();
    if (portActive) end();
}

void __real_printHighScores(boolean hiliteMostRecent);
void __wrap_printHighScores(boolean hiliteMostRecent) {
    if (portActive) {
        rogueHighScoresEntry list[HIGH_SCORES_COUNT] = {{0}};
        const short newest = getHighScoresList(list);
        begin("scores");
        if (hiliteMostRecent) putNumber("newest", newest);
        put(",\"scores\":[");
        for (int i = 0; i < HIGH_SCORES_COUNT && list[i].score > 0; i++) {
            put(i ? ",{" : "{");
            put("\"score\":%li", list[i].score);
            putField("date", list[i].date);
            putField("text", list[i].description);
            put("}");
        }
        put("]");
        commit();
    }
    __real_printHighScores(hiliteMostRecent);
    if (portActive) end();
}

void __real_displayMessageArchive(void);
void __wrap_displayMessageArchive(void) {
    if (portActive) {
        begin("archive");
        commit();
    }
    __real_displayMessageArchive();
    if (portActive) end();
}

// The statistics screen is one of the title menu's own (static) functions. It begins by
// loading the history of runs, and frees it before it waits: the note is written here.
rogueRun *__real_loadRunHistory(void);
rogueRun *__wrap_loadRunHistory(void) {
    rogueRun *history = __real_loadRunHistory();
    if (portActive && noteCount < MAX_NOTES) {
        begin("stats");
        put(",\"runs\":[");
        for (const rogueRun *run = history; run != NULL; run = run->nextRun) {
            put(run == history ? "[" : ",[");
            // A run with seed 0 marks where the player reset the recent statistics.
            putText(run->seed == 0 ? "" : run->result);
            put(",%i,%i,%i,%i,%i]", run->score, run->gold, run->lumenstones, run->turns, run->deepestLevel);
        }
        put("]");
        commit();
        noteCount--;
        free(statsJson);
        statsJson = notes[noteCount].json;
        notes[noteCount].json = NULL;
    }
    return history;
}

static void beginStats(void) {
    notes[noteCount].kind = "stats";
    notes[noteCount].json = statsJson;
    noteCount++;
    statsJson = NULL;
}

// Any other page that waits: for any key, or for Space.
void __real_waitForKeystrokeOrMouseClick(void);
void __wrap_waitForKeystrokeOrMouseClick(void) {
    const boolean noted = !portActive || asking("discoveries") || asking("feats") || asking("item");
    if (!noted) {
        if (statsJson) {
            beginStats();
        } else {
            begin("page");
            commit();
        }
    }
    __real_waitForKeystrokeOrMouseClick();
    if (!noted) end();
}

void __real_waitForAcknowledgment(void);
void __wrap_waitForAcknowledgment(void) {
    const boolean noted = !portActive || asking("help") || asking("scores") || asking("more")
        || asking("grave") || asking("victory") || asking("notice");
    if (!noted) {
        begin("page");
        commit();
    }
    __real_waitForAcknowledgment();
    if (!noted) end();
}

// ---- The end of a game ----

static boolean dying = false;
static boolean buried = false; // past the page that says how it ended
static short victoryPage = 0; // 1 to 4 while the pages of a victory are shown
static boolean superVictoryNow = false;

static void putVictory(void) {
    putFlag("super", superVictoryNow);
    putNumber("page", victoryPage);
    if (victoryPage == 3) {
        long total = rogue.gold;
        putNumber("gold", rogue.gold);
        put(",\"items\":[");
        for (item *theItem = packItems->nextItem; theItem != NULL; theItem = theItem->nextItem) {
            const boolean birthright = theItem->category == AMULET && superVictoryNow;
            const long value = max(0, (long) itemValue(theItem) * (birthright ? 2 : 1));
            put(theItem == packItems->nextItem ? "{" : ",{");
            putItemFields(theItem);
            if (birthright) putField("title", "The Birthright of Yendor");
            putNumber("value", value);
            put("}");
            total += value;
        }
        put("]");
        putNumber("total", total);
    } else if (victoryPage == 4) {
        putFeats(true);
    }
}

void __real_displayMoreSign(void);
void __wrap_displayMoreSign(void) {
    if (portActive) {
        if (victoryPage > 0) {
            begin("victory");
            putVictory();
            victoryPage++;
        } else if (dying) {
            begin("grave");
            buried = true;
        } else if (rogue.playbackOOS && notice) {
            begin("notice");
            putField("text", notice);
        } else {
            begin("more");
        }
        commit();
    }
    __real_displayMoreSign();
    if (portActive) end();
}

// "You die...", on the map, before the page that says how.
boolean showsDeath(void) {
    return dying && !buried && !rogue.quit;
}

void __real_gameOver(char *killedBy, boolean useCustomPhrasing);
void __wrap_gameOver(char *killedBy, boolean useCustomPhrasing) {
    // Brogue comes here once more from inside, and does nothing then.
    if (!portActive || dying || (player.bookkeepingFlags & MB_IS_DYING)) {
        __real_gameOver(killedBy, useCustomPhrasing);
        return;
    }
    begin("death");
    putField("killer", killedBy);
    putFlag("phrase", useCustomPhrasing);
    putNumber("depth", rogue.depthLevel);
    putNumber("deepest", rogue.deepestLevel);
    putNumber("turns", (long) rogue.playerTurnNumber);
    const short gems = numberOfMatchingPackItems(GEM, 0, 0, false);
    putNumber("gold", rogue.gold + 500 * gems);
    putFlag("treasure", gems > 0);
    putFlag("amulet", numberOfMatchingPackItems(AMULET, 0, 0, false) > 0);
    putFeats(true);
    commit();
    dying = true;
    buried = false;
    __real_gameOver(killedBy, useCustomPhrasing);
    dying = false;
    end();
}

void __real_victory(boolean superVictory);
void __wrap_victory(boolean superVictory) {
    victoryPage = 1;
    superVictoryNow = superVictory;
    __real_victory(superVictory);
    victoryPage = 0;
}

// ---- The map ----

// What a player can see for himself, but would have to look for: what he suffers from, and
// whether Explore and the stairs would do anything. The checks are Brogue's own.

static void putEffects(void) {
    put(",\"effects\":[");
    boolean first = true;
    for (int i = 0; i < NUMBER_OF_STATUS_EFFECTS; i++) {
        if (player.status[i] <= 0 || statusEffectCatalog[i].name[0] == '\0' || i == STATUS_SEARCHING) continue;
        put(first ? "{" : ",{");
        first = false;
        // "Weakened: -" is followed by the amount (IO.c printMonsterInfo).
        if (i == STATUS_WEAKENED) put("\"name\":\"Weakened -%i\"", player.weaknessAmount);
        else if (i == STATUS_POISONED && player.status[i] * player.poisonAmount >= player.currentHP)
            put("\"name\":\"Fatal poison\"");
        else put("\"name\":\"%s\"", statusEffectCatalog[i].name);
        putNumber("id", i);
        putNumber("left", player.status[i]);
        putNumber("max", player.maxStatus[i]);
        put("}");
    }
    put("]");
}

// What `x` would do now (IO.c exploreKey, Movement.c explore), without doing it.
static const char *exploring(void) {
    static unsigned long turn = 0;
    static short depth = 0;
    static uint64_t seed = 0;
    static const char *answer = NULL;
    if (player.status[STATUS_CONFUSED]) return "confused";
    if (cellHasTerrainFlag(player.loc, T_OBSTRUCTS_PASSABILITY)) return "trapped";
    for (int dir = 0; dir < DIRECTION_COUNT; dir++) {
        const pos next = posNeighborInDirection(player.loc, dir);
        if (isPosInMap(next) && !(pmapAt(next)->flags & DISCOVERED)) return "dark";
    }
    if (answer && turn == rogue.absoluteTurnNumber && depth == rogue.depthLevel && seed == rogue.seed) return answer;
    short **map = allocGrid();
    getExploreMap(map, false);
    answer = nextStep(map, player.loc, NULL, false) == NO_DIRECTION ? "done" : "more";
    freeGrid(map);
    turn = rogue.absoluteTurnNumber;
    depth = rogue.depthLevel;
    seed = rogue.seed;
    return answer;
}

// The player has seen it, or a scroll of magic mapping has shown it.
boolean isKnown(pos loc) {
    return isPosInMap(loc) && (pmapAt(loc)->flags & (DISCOVERED | MAGIC_MAPPED));
}

static void putSituation(void) {
    putEffects();
    putField("explore", exploring());
    putFlag("amulet", numberOfMatchingPackItems(AMULET, 0, 0, false) > 0);
    if (rogue.swappedIn && rogue.swappedOut && itemIsCarried(rogue.swappedOut)) {
        char name[COLS * 3];
        itemName(rogue.swappedOut, name, false, false, NULL);
        putField("swap", name);
    }
    // A shackled monster beside the player, that could be freed by moving into it.
    for (int dir = 0; dir < DIRECTION_COUNT; dir++) {
        const pos next = posNeighborInDirection(player.loc, dir);
        creature *monst = isPosInMap(next) ? monsterAtLoc(next) : NULL;
        if (monst && (monst->bookkeepingFlags & MB_CAPTIVE) && canSeeMonster(monst)
            && !diagonalBlocked(player.loc.x, player.loc.y, monst->loc.x, monst->loc.y, true)) {
            char name[COLS];
            monsterName(name, monst, false);
            putNumber("captiveDir", dir);
            putField("captive", name);
            break;
        }
    }
    // A key, and the known place on this level where it is used up: a vault's door, an altar's cage.
    for (item *theItem = packItems->nextItem; theItem != NULL; theItem = theItem->nextItem) {
        if (theItem->category != KEY || theItem->originDepth != rogue.depthLevel) continue;
        for (int i = 0; i < KEY_ID_MAXIMUM; i++) {
            const pos loc = theItem->keyLoc[i].loc;
            if (theItem->keyLoc[i].disposableHere && (loc.x || loc.y) && isKnown(loc)) {
                put(",\"lock\":{\"x\":%i,\"y\":%i}", loc.x, loc.y);
                break;
            }
        }
        break;
    }
    // Something to apply when it matters: a staff, wand or charm, a potion or a scroll.
    for (item *theItem = packItems->nextItem; theItem != NULL; theItem = theItem->nextItem) {
        if (theItem->category & (STAFF | WAND | CHARM | POTION | SCROLL)) {
            putFlag("usable", true);
            break;
        }
    }
    // An unknown potion known to be harmful is for throwing (hallucination, once
    // known, is the one that splashes harmlessly: Items.c throwItem).
    for (item *theItem = packItems->nextItem; theItem != NULL; theItem = theItem->nextItem) {
        if ((theItem->category & POTION) && (theItem->flags & ITEM_MAGIC_DETECTED)
            && itemMagicPolarity(theItem) < 0
            && !(theItem->kind == POTION_HALLUCINATION && potionTable[theItem->kind].identified)) {
            put(",\"harmful\":\"%c\"", theItem->inventoryLetter);
            break;
        }
    }
}

// Called around moveCursor() (rogue-archive-save.c): a command, or a target on the map.
void beginMap(boolean command) {
    if (!portActive) return;
    const unsigned long serial = serials;
    begin(command ? "map" : "target");
    if (command && !rogue.playbackMode && rogue.gameInProgress) putSituation();
    commit();
    // The map is one lasting screen, not a new question every time.
    serials = serial;
    if (noteCount <= MAX_NOTES) {
        char *number = strstr(notes[noteCount - 1].json, ",\"serial\":");
        char *rest = number + strlen(",\"serial\":");
        while (*rest >= '0' && *rest <= '9') rest++;
        memmove(number, rest, strlen(rest) + 1);
    }
}

void endMap(void) {
    if (portActive) end();
}
