# How the NLarn port works

NLarn 0.8.1 is C99 on a terminal of 90 by 28 characters, with GLib. The port compiles the pinned source with a small terminal of its own in place of ncurses, and tells the page what the game is asking. Building: [BUILDING.md](BUILDING.md). Licences: [LICENSES.md](LICENSES.md). Why this route: [the feasibility report](../../docs/games/nlarn-feasibility.md). How the phone's interface behaves and why: [mobile-play.md](../../docs/design/mobile-play.md#nlarn).

**Status: experimental.** It can be played from a new character to the cure by keyboard and by touch, in automated browsers. Nobody has played it on a real phone yet.

**This is a changed version of NLarn.** What upstream took from the original Larn of 1986 is not here, because its terms allow no profit. In its place are 24 levels, 20 rumours, an introduction, about 150 texts, the titles of the levels of experience and two small functions of this port's own: [LICENSES.md](LICENSES.md) has the list and the reasons.

## The engine

```
data/own-text, data/mazes … ─┐
upstream's game code ────────┴─▶ port/terminal.c ─▶ port/host-web.js (Asyncify) ─▶ adapter/worker.ts ─▶ adapter/index.ts
        ▲                        port/ask.c          waits for the player here       stores the files     draws, sends answers
        └── --wrap: notes which question is waiting
```

- **`port/terminal.c`** (with `port/curses.h` and `port/panel.h`) is the terminal the game sees: 90 by 28 characters with colours, windows, panels, keys and a mouse. The page gets the screen when the game waits and it has changed. The map (67 by 17) comes separately as well, without the windows in front of it.
- **`port/ask.c`** describes each wait as JSON: what is asked with its choices, the messages since the last wait, the character and the surroundings. `adapter/ask.ts` has the types.
- **`port/scene.c`** adds the character's numbers and effects, the time that is left, the pack as the game describes it, the spells, what lies here, what is beside the character, the places that have been found, and the monsters in view. It says nothing the game does not show its player: an unknown potion has the name the game gives it, a mimic is a thing until it is found out, a trap is there when it has been found, an invisible demon is not there. It reads, and never writes.
- **Wrappers** (`NLARN_WRAPPED` in `scripts/sources.sh`, the linker's `--wrap`): every way the game has to ask is one of a dozen functions of its `display.c`. A function of the port stands in front of each, notes what is asked, and calls the original, which draws its window and waits for keys as on any terminal. Wrappers around the seven buildings and a few others say where something is asked. The game is compiled with `-fno-inline-functions`, so that none of them is built into its callers.
- **An answer can be a choice instead of a key.** "The third thing, and drop it" arrives as data; `ask.c` moves the game's own selection to the third row, looks whether it got there, and presses the key. So the page never has to count rows of a list that the game scrolls and divides by headings.
- **`port/keep.c`** writes the game to its save file while it goes on (below). **`port/run.c`** starts one game after another, and gives the tests their dice.
- **GLib** is the real one, version 2.80.5: the 33 of its source files the game needs. `port/glib/config.h` tells it about WebAssembly, and `port/wasm/glib-calls.c` stands in front of ten of its calls through a pointer to a function with other parameters, which native machines forgive and WebAssembly does not.

### What the game can ask

| Kind | When | Answered with |
|---|---|---|
| `command` | The player's turn on the map | the key of a command, or a click on a square |
| `menu` | A new character's strengths, the bank, home, the college, the monastery, the settings, the menu of a square | a choice |
| `yesno` | A question; "Female" or "Male" too | one of the two |
| `list` | The pack, a shop, the trading post, a container, "which one?" | a thing, and what to do with it |
| `spells`, `monsters` | Which spell; which monster (the wizard's) | a choice |
| `pickup` | What is picked up on the way | one sort after another, until Escape |
| `count`, `text` | How many, how much; a note, a name, a symbol for genocide | a number, words |
| `run`, `direction` | Where to | a direction |
| `position` | A target, where to travel, looking around, a place to teleport to; with the reach of a blast | a square, or keys that move the cursor |
| `message`, `history` | Something to read: greetings, help, the hall of fame, the story of the dead | Return, Escape |

An answer carries the number of the wait it is for, and is dropped if the game has moved on. `tests/conformance/questions.mjs` goes through the source for places where the game takes a key and stops the test if there is a new one.

## What differs from upstream

- **The contents named above.** The levels follow the rules of upstream's file, so the game around them is the same: nine dead ends for stairs, places for what the last levels hide, monsters and things by chance.
- **English only.** Upstream's translations belong to the texts that were left out.
- **Seven corrections** ([patches/README.md](patches/README.md)): crashes, a character who runs into somebody for hundreds of turns, and one order of monsters at the same distance that depended on the computer's memory.
- **Nothing else in the rules or the dice.** The same source, natively built, gives the same game for the same seed and answers (`replay.mjs`). The seed is the clock's, as in the original.
- **Several characters.** Upstream has one save file; here each character has one, and the start screen lists them.
- **The story of the dead** has the last level drawn in it, 67 characters wide. The dialog on a phone leaves the drawing out and says that the memorial file has it. With the setting *Menus: as the game draws them* it is there.
- The program's options and the menu before the game (`-n`, `-g`, `--wizard` and so on; new game, scores, settings) are not offered: the page starts the game with a new or a kept character, and the rest is in the list of commands.

## Saves

NLarn has one save file, `nlarn.sav`: packed JSON of about 30 KB. Here each character has one, `<name>.sav`, in the same format.

- **The game in progress.** iOS ends a page without a word, so the game is written to its save file while it goes on, by upstream's own `game_save()`, which only reads. That takes about 50 ms on this computer (95 of 100 take less than 70), too long for every step. So it happens when the player has paused for 0.7 seconds, at the latest 3 seconds after the first command that is not stored, and at once for a new character, when the page is hidden, and at the end. A game with it and one without are the same (`replay.mjs`).
- **What a closed page costs:** what was done in the last 0.7 seconds, or in the last 3 seconds of playing without a pause, and that only if the browser ends the page without hiding it first. In 120 closings at moments chosen by chance, half in Chromium and half in WebKit, with keys pressed without a pause and the page not told, no game was lost, and what was lost of it was 1.6 seconds as a rule and 2.7 at most. The next time the character is on the map again without a key. What was open (a shop, a list) is closed then, and the command *Cast again* has forgotten the last spell, as after a save in the original.
- **Leaving** through the page keeps the game as well; the start screen then offers it, next to other characters. **`Ctrl+S`** saves and goes to the start screen, as the original.
- **Death is final**, as in the original: the save file is deleted when the game deletes it, after the story of the dead. A page that is closed before that goes on just before the end. The memorial, if the player wants one, is a text file.
- **A game that does not open** is not opened by itself a second time: the start screen offers it, so that a broken file cannot lock the player out.
- **If the browser refuses to store** (full, or private mode), a line over the map says "The game is not being stored" and why; the game goes on.
- **If the engine stops with an error**, the page says so and nothing more is stored; what was kept before is still there.

**Export and import** hold the save files, the settings (`nlarn.ini`), the hall of fame and the memorials. A desktop's `nlarn.sav` of version 0.8.1 can be imported and becomes the character who is in it; to go the other way, rename the file to `nlarn.sav`. A character never replaces another. The tests exchange saves with the native build of the same source, not with upstream's own downloads. A game from upstream goes on with the levels it has met, and gets this port's for the rest.

## The page

| File | What it does |
|---|---|
| `adapter/worker.ts` | Runs the engine, one for each game: answers, storing, import and export |
| `adapter/files.ts`, `store.ts` | Characters and files, what a save file says; IndexedDB |
| `adapter/view.ts`, `cells.ts` | The original screen on a desktop, the level around the character on a phone, a window of the game alone |
| `adapter/band.ts` | The status band on a phone, and the notice that the game is not stored |
| `adapter/dock.ts` | Which buttons a moment gets, and which one leads |
| `adapter/things.ts` | What the page knows about monsters, spells, potions and places, with the game's own names for them |
| `adapter/sheets.ts` | The dialogs: every list, menu, question, text and building; one thing, the character, the places |
| `adapter/input.ts` | Keys, the table of commands, plans of several answers |
| `adapter/text.ts` | The game's texts for the page |
| `adapter/ask.ts`, `protocol.ts` | The types of what the game says, and of what the page and the worker say to each other |
| `adapter/index.ts` | The adapter: start, controls, taps, dialogs, export and import |

**A button can be several answers** (a *plan*): the command, then the thing, then the target. Each step is only sent for the kind of question it was made for; if the game asks something else, the plan ends and the player sees the question.

**Taps are clicks.** The game itself knows what to do with a mouse: a click on a square travels there, on a monster it attacks or fires, and the right button opens a menu of what can be done there. A tap is the left button, a long press the right one.

## Tests

`pnpm test:engine:nlarn` (after `pnpm build:nlarn`):

1. **Upstream drift** (`upstream-drift.mjs`): the files the port reads from or stands in for are as they were when it was written. After an update it names those to look at again; `--update` accepts them.
2. **Known questions** (`questions.mjs`), see above.
3. **Key coverage** (`key-coverage.ts`): every command of `mainloop()`, the wizard's too, has a command here that sends its key; the names of monsters, places, things, spells and effects the page knows are the source's, and so are the numbers it judges monsters by.
4. **Own levels** (`levels.mjs`): in 60 games all 24 levels of `data/mazes` come up, whole, and every place in them can be reached.
5. **Native against WebAssembly** (`replay.mjs`): scripts of every question; a tour of everything in the town; eleven games played by chance, some with the wizard's help, down to the last level of the volcano and with deaths. Every question, message, number, map and screen has to be equal.
   - **Saved games** go on in the other build, and a game that was only kept goes on.
   - **Keeping** changes nothing.
   - **The daughter is saved** in three games: the potion is found at the bottom of the volcano and brought home. The next game is harder, as upstream has it.

Unit tests are in `tests/*.test.ts`: the levels' rules, plans and keys, the dock, dialogs, files. Browser tests are in `e2e/nlarn.spec.ts` (a new character, a walk, save and quit, reload and continue; a page closed in the middle of a level, again and again; a game that did not open; keys, commands and the mouse; a shop with the keyboard; the game's settings; another browser; a full disk; an error in the engine) and `e2e/nlarn.mobile.spec.ts` (creation, the town, travelling, looking and the pack by taps; every building; every page of the menus; a fight to the death and a new game; hidden and closed; the menus as the game draws them); `e2e/landscape.mobile.spec.ts`, `e2e/leave.spec.ts` and `e2e/late-game.mobile.spec.ts` have it too. All of these have also passed once in Playwright's WebKit on Linux, which CI does not run.
