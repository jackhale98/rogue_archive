# How the IVAN port works

IVAN 0.60 is C++11 with SDL 2 behind a few functions of its library, FeLib. The port compiles the pinned source with four small crash fixes ([patches/README.md](patches/README.md)), with its own window that sends the changed parts of the picture to the page, and tells the page what the game is asking. Building: [BUILDING.md](BUILDING.md). Licences: [LICENSES.md](LICENSES.md). Why this route, and what comes next: [the feasibility report](../../docs/games/ivan-feasibility.md).

**Status: prototype.** The engine, its saves and its questions as data work. The page still shows the game's own screens; dialogs and the phone's dock are not made yet.

## The engine

```
upstream's game code ──▶ port/platform.cpp ──▶ port/host-web.js (Asyncify) ──▶ adapter/worker.ts ──▶ adapter/index.ts
        ▲                port/ask.cpp            waits for input here            stores the files      draws, sends input
        └── --wrap: notes which question is waiting
```

- **`port/platform.cpp`** is the SDL the game sees: a window, a queue of keys, a clock. The game draws into its own picture; the parts that changed go to the page as rectangles of RGBA pixels.
- **`port/ask.cpp`** describes each wait as JSON: what is asked, the messages since the last wait, the numbers of the panel, and where the map is in the picture. It is compiled with `-fno-access-control`, and reads the game's own objects; it never reads the picture. `adapter/ask.ts` has the types.
- **Wrappers** (`IVAN_WRAPPED` in `scripts/sources.sh`, the linker's `--wrap`): 21 symbols, for 19 functions. In front of `GetKey` one says that the game waits. In front of each function that asks something (lists, menus, pages, alerts, texts, numbers, sliders, keys, yes or no, directions, places) one notes what it was asked. The others take the messages, the line above the map, the seed and the window's size from the page.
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

An answer carries the number of the wait it is for, and is dropped if the game has moved on. `tests/conformance/questions.mjs` goes through the source for places where the game takes a key and stops the test if there is a new one. In the games played by the tests `unknown` and `alert` did not occur.

## What differs from the desktop game

- No sound and music, and no larger picture inside the game (`xbrzscale`); the page draws it larger.
- The developers' commands (wizard mode, console) are not among the page's commands. Their keys work on a keyboard as they do in upstream's release.
- A long number has 32 bits while the game runs, as in upstream's Windows release. It shows in the order of some shuffles, the highest prices and when it rains in towns.
- Rain and other effects draw their random numbers from the generator that also decides fights, as upstream does. So two games with the same seed differ if they are looked at for a different time.
- The game keeps itself while it waits (below).

## Saves

The player's files are in `/save/ivan` (upstream's `~/.ivan`): saved games, bones, scores, configuration, key bindings, what was typed before. The worker looks at that directory each time the game waits and stores what changed in IndexedDB, in one transaction, gzipped. **The page hears of a question only after what the game wrote before it is stored**, so once the main menu is there, the save is there too.

**A game in progress** is kept with the game's own autosave. Upstream writes one every 100 turns and when the level changes. The port also writes it when the player pauses (0.7 seconds after the last input, at most 10 seconds after the first turn that is not kept) and at once when the page is hidden. The game's random numbers are put back afterwards, so keeping changes nothing: a game with it and one without are the same (`replay.mjs`). After a reload the game is under *Continue Game*, as an autosave is on a desktop. The report says why this was preferred to a copy of the engine's memory.

A real save (`S`) removes the autosave, and death removes both, as upstream does.

**If the engine stops with an error**, the page says so and nothing more is stored; the last state that was kept is still there.

**Export and import** hold the files as upstream names them. Saved games can go to and from 64-bit desktop builds of 0.60 (Linux, macOS); upstream's Windows release is a 32-bit program and writes others. The tests exchange saves with the native build of the same source, not with upstream's own downloads.

## The page

| File | What it does |
|---|---|
| `adapter/worker.ts` | Runs the engine: input, time, frames, keeping and storing |
| `adapter/files.ts`, `store.ts` | What changed in the game's directory; IndexedDB |
| `adapter/screen.ts` | The picture: the whole window on a desktop; on a phone the part around the character, at a whole number of the screen's pixels |
| `adapter/input.ts` | Keys, the table of commands, answers |
| `adapter/ask.ts` | The types of what the game says |
| `adapter/index.ts` | The adapter: start, touch controls, taps, export and import |

On a phone the game believes its window is 1152×1200 pixels, 64 by 64 squares, so that its picture holds the whole first village and the page chooses the part to show.

## Tests

`pnpm test:engine:ivan` (after `pnpm build:ivan`):

1. **Known questions** (`questions.mjs`), see above.
2. **Native against WebAssembly** (`replay.mjs`): scripts of a new game, the village, exploring, the questions, the world map, quitting and the scores, with five seeds each. Every question, message and number and the last picture have to be equal. The native build has the same port with a host that reads a script, uses libc++ as Emscripten does, and calculates three things in 32 bits (`native.sh`). Both run on the script's clock.
3. **Saved games**: each build goes on with the other's, and with a game that was only kept.
4. **Keeping** changes nothing.
5. **Games played by chance** (`random.mjs`): eight games of 1500 answers in which characters fight, die and start again, played in WebAssembly and then natively from what was recorded. This and longer runs of it found four crashes that the scripts had not.

Unit tests are in `tests/*.test.ts`, browser tests in `e2e/ivan*.spec.ts`: a new game, walking, save and leave, reload and continue; a page closed in the middle of a level; an error in the engine; a phone's buttons and taps.
