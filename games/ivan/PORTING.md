# How the IVAN port works

IVAN 0.60 is C++11 with SDL 2 behind a few functions of its library, FeLib. The port compiles the pinned source with seven small crash fixes ([patches/README.md](patches/README.md)), with its own window that sends the changed parts of the picture to the page, and tells the page what the game is asking. Building: [BUILDING.md](BUILDING.md). Licences: [LICENSES.md](LICENSES.md). Why this route: [the feasibility report](../../docs/games/ivan-feasibility.md). How the phone's interface behaves and why: [mobile-play.md](../../docs/design/mobile-play.md#ivan).

**Status: experimental.** It can be played from a new game to the end by keyboard and by touch, in automated browsers. Nobody has played it on a real phone yet.

## The engine

```
upstream's game code ──▶ port/platform.cpp ──▶ port/host-web.js (Asyncify) ──▶ adapter/worker.ts ──▶ adapter/index.ts
        ▲                port/ask.cpp            waits for input here            stores the files      draws, sends input
        └── --wrap: notes which question is waiting
```

- **`port/platform.cpp`** is the SDL the game sees: a window, a queue of keys, a clock. The game draws into its own picture; the parts that changed go to the page as rectangles of RGBA pixels.
- **`port/ask.cpp`** describes each wait as JSON: what is asked, the messages since the last wait, the numbers of the panel, and where the map is in the picture. It is compiled with `-fno-access-control`, and reads the game's own objects; it never reads the picture. `adapter/ask.ts` has the types.
- **`port/scene.cpp`** adds, while the player has a turn on the map, what is around the character: what lies and stands here, doors, water and people beside them, enemies in view, what they carry (something to eat, to read, to get away with), the gods they know, hunger, load, fire. It says only what the game shows the player as well, in a list, a message or the panel. States that the game keeps to itself, such as leprosy, worms and the mood of a god since the last prayer, are not in it. Reading changes nothing: a game with it and one without are the same (`replay.mjs`).
- **Wrappers** (`IVAN_WRAPPED` in `scripts/sources.sh`, the linker's `--wrap`): 22 symbols, for 20 functions. In front of `GetKey` one says that the game waits. In front of each function that asks something (lists, menus, pages, alerts, texts, numbers, sliders, keys, yes or no, directions, places) one notes what it was asked. The others take the messages, the line above the map, the seed and the window's size from the page, and forget the character when the game takes its world down: it points at them until the next game has made its own, and says that it runs before that. A game played by chance read that freed memory at the start of its third game and stopped there (seed 3 in `tests/conformance/replay.mjs`).
- **`port/upstream-*.cpp`** include one upstream file each, to read data the file keeps to itself (a list's entries, the panel).
- **`port/memory.cpp`** hands out zeroed memory, because the game reads some members before it sets them, and saves some of them.
- **`port/sound.cpp`** and `port/stubs` are silent. `port/sdl` has the names of SDL the game uses.

### What the game can ask

| Kind | When | Answered with |
|---|---|---|
| `command` | The player's turn on the map | a key, or a place (next to the character a step, farther away the game's own way there) |
| `menu` | Main menu, "incompatible save" | the entry's number |
| `list` | Inventory, equipment, crafting, configuration, saved games, message history, scores, an item's page | the entry's number, or Escape |
| `yesno`, `keys` | One key out of some, with the one any other key stands for | the key |
| `direction` | Kick, throw, zap, open, chat… and whether the own square counts | a direction |
| `position` | Look, routes, aiming, map notes | a place, moved to or chosen |
| `text`, `number`, `range` | Names, engraving; a number; a slider with its limits | the text or number at once |
| `page`, `help`, `any`, `alert` | The introduction, death; F1 on a list; "press any key"; warnings | any key |
| `key` | Go (`g`), engraving, choosing a key in the configuration | a key; the text says which |
| `unknown` | The game takes a key in a place the port has no name for | a key |

An answer carries the number of the wait it is for, and is dropped if the game has moved on. `tests/conformance/questions.mjs` goes through the source for places where the game takes a key and stops the test if there is a new one. `alert` is a warning about files, for example about a saved game with a backup; `replay.mjs` makes one. `unknown` has not been seen.

## What differs from the desktop game

- **An item's page offers less on the world map.** Upstream's page has throw, zap, read and inscribe there, which its own commands refuse on the world map; throwing from there crashed. Patch 0002 makes the page follow the commands. The other patches only stop crashes.
- **Options that change nothing here are left out** of the list of options on a phone: window size, scaling, 3D, fonts of the desktop screen, sound (`NO_USE` in `adapter/sheets.ts`; the engine test checks that each of them is still in the source). A desktop, and *Menus: as the game draws them*, show all.
- **Questions as the game draws them** fill a phone's width: the game's lists are at the top left of its large window, menus and pages in the middle, and only that part (688×690 pixels, 80 of its letters wide) is shown (`questionPart` in `adapter/screen.ts`). The letters are still small on an upright phone.
- No sound and music, and no larger picture inside the game (`xbrzscale`); the page draws it larger.
- The developers' commands (wizard mode, console) are not among the page's commands. Their keys work on a keyboard as they do in upstream's release.
- A long number has 32 bits while the game runs, as in upstream's Windows release. It shows in the order of some shuffles, the highest prices and when it rains in towns.
- Rain and other effects draw their random numbers from the generator that also decides fights, as upstream does. So two games with the same seed differ if they are looked at for a different time.
- The game keeps itself while it waits (below).

## Saves

The player's files are in `/save/ivan` (upstream's `~/.ivan`): saved games, bones, scores, configuration, key bindings, what was typed before. The worker looks at that directory each time the game waits and stores what changed in IndexedDB, in one transaction, gzipped. **The page hears of a question only after what the game wrote before it is stored**, so once the main menu is there, the save is there too.

**A game in progress** is kept with the game's own autosave. Upstream writes one every 100 turns and when the level changes. The port also writes it when the player pauses (0.7 seconds after the last input, at most 10 seconds after the first turn that is not kept) and at once when the page is hidden. The game's random numbers are put back afterwards, so keeping changes nothing: a game with it and one without are the same (`replay.mjs`). The report says why this was preferred to a copy of the engine's memory.

**After a reload the game goes on by itself**: the adapter answers the main menu and the list of saved games, and the player is on the map again. If the last attempt to open a kept game did not get as far as the map, the main menu is shown instead, so that a game that stops the engine cannot lock the player out. After `S` the main menu is shown, as upstream does, with *Continue game* first.

A real save (`S`) removes the autosave, and death removes both, as upstream does.

**If the browser refuses to store** (full, or private mode), the band says "The game is not being stored" and why; the game goes on.

**If the engine stops with an error**, the page says so and nothing more is stored; the last state that was kept is still there.

**Export and import** hold the files as upstream names them. Saved games can go to and from 64-bit desktop builds of 0.60 (Linux, macOS); upstream's Windows release is a 32-bit program and writes others. The tests exchange saves with the native build of the same source, not with upstream's own downloads.

## The page

| File | What it does |
|---|---|
| `adapter/worker.ts` | Runs the engine: input, time, frames, keeping and storing |
| `adapter/files.ts`, `store.ts` | What changed in the game's directory; IndexedDB |
| `adapter/screen.ts` | The picture: the whole window on a desktop; on a phone the part around the character, at a whole number of the screen's pixels |
| `adapter/band.ts` | The status band on a phone, and the notice that the game is not stored |
| `adapter/dock.ts` | Which buttons a moment gets, and which one leads |
| `adapter/sheets.ts` | The dialogs: every list, page, question, option and the character |
| `adapter/text.ts` | The game's texts for the page: names, titles, choices named in a question |
| `adapter/input.ts` | Keys, the table of commands, answers |
| `adapter/ask.ts` | The types of what the game says |
| `adapter/index.ts` | The adapter: start, controls, taps, dialogs, export and import |

**A dialog answers once.** When its answer keeps the game busy on the map for more than a quarter of a second (an earthquake after a prayer takes two), the dialog closes so that the player sees what happens, and the dock waits.

**The window.** On a phone the game believes its window is 1152×1200 pixels, 64 by 64 squares of map: its picture then holds the whole first village and most levels, and the page follows the character and can be dragged without asking the engine. The game's own 800×600 would save 50 to 70 MB of memory. It was tried and not taken: an upright page then has black strips above and below the map, and the map jumps when the game scrolls it.

**Commands** send upstream's own keys (`Main/Source/command.cpp`). The game can give commands other keys (option "Custom command and movement", file `CustomCommandKeys.cfg`). The buttons do not follow that, so the option is not in the phone's list; someone who imports such a file, or sets it with the game's own menus, gets buttons that press the old keys. The commands for developers are left out, and `Z`, a view in 3D that is not part of the port.

## Tests

`pnpm test:engine:ivan` (after `pnpm build:ivan`):

1. **Known questions** (`questions.mjs`), see above.
2. **Key coverage** (`key-coverage.ts`): every command and direction key of the source has a command here that sends it; the options that are left out, the titles of the lists and the main menu are still what the source says.
3. **Upstream drift** (`upstream-drift.mjs`): the 17 files the port reads from or copies are as they were when it was written. After an update it names those to look at again; `--update` accepts them.
4. **Native against WebAssembly** (`replay.mjs`): scripts of a new game, the village, exploring, the questions, the world map, quitting and the scores, with five seeds each. Every question, message and number and the last picture have to be equal. The native build has the same port with a host that reads a script, uses libc++ as Emscripten does, and calculates three things in 32 bits (`native.sh`). Both run on the script's clock.
   - **Saved games**: each build goes on with the other's, and with a game that was only kept.
   - **Keeping** changes nothing.
   - **Games played by chance** (`random.mjs`): eight games of 1500 answers in which characters fight, die and start again, played in WebAssembly and then natively from what was recorded. This and longer runs of it found five crashes that the scripts had not: four of upstream's and one of the port's. What it reads from freed memory mostly looks right, so a build with AddressSanitizer (by hand, not in CI) played ten of these games as well; with the fix it found nothing.

Unit tests are in `tests/*.test.ts`: input, texts, dialogs, dock, picture and files. Browser tests are in `e2e/ivan.spec.ts` (a new game, walking, a click, save and leave, reload and continue, a page closed in the middle of a level, export and import, a full disk, an error in the engine) and `e2e/ivan.mobile.spec.ts` (creation, the map, looking, the bag, every page of the menus, a fight to the death and a new game by touch alone, hidden and closed, the menus as the game draws them); `e2e/landscape.mobile.spec.ts` and `e2e/leave.spec.ts` have it too.

**Deeper in the game** nothing in the shipped build leads there quickly. Upstream's wizard mode does, in a private build with `-DWIZARD` ([late-game-testing.md](../../docs/contributing/late-game-testing.md)); mobile-play.md says which places were visited that way.
