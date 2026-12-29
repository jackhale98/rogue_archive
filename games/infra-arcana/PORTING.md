# How the Infra Arcana port works

Infra Arcana 24.0.0 is C++17 with SDL 2 behind one namespace, `io`. The port compiles the pinned source **without patches**, with its own `io` that has no window: it sends each frame as a list of what the game drew, and what the game is asking, and the page shows both. Building: [BUILDING.md](BUILDING.md). Licences: [LICENSES.md](LICENSES.md). Why this route: [the feasibility report](../../docs/games/infra-arcana-feasibility.md).

## The engine

```
upstream's game code ──▶ port/io.cpp ──▶ port/host-web.js (Asyncify) ──▶ adapter/worker.ts ──▶ adapter/index.ts
        ▲                port/ask.cpp        waits for input here            stores the game      draws, dialogs, dock
        └── --wrap: notes which question is waiting
```

- **`port/io.cpp`** replaces `io*.cpp`. A frame is a list of `Op` (`port/host.hpp`, 20 bytes each): a character of the text screen, a rectangle, a map square. Frames the game replaces at once are not shown.
- **The map is not cut to a window.** The game is told that its view is larger than any map, so every frame holds all that the character knows. The page picks the part to show: around the character on a phone, as the game would on a desktop.
- **`port/ask.cpp`** describes the screen on top as JSON, from the game's own objects: a list with its keys, an item with its full description, a question, the marker, the character's numbers, what is around. It is compiled with `-fno-access-control`, because the screens keep their lists private. It reads and changes nothing. `adapter/ask.ts` has the types.
- **Wrappers** (`IA_WRAPPED` in `scripts/sources.sh`, the linker's `--wrap`) note which of `query.cpp`'s questions is waiting, limit the drawing loop to squares that exist, let the page name a command whatever its key is, and take the seed of a new game from the host.
- **`port/upstream-*.cpp`** include one upstream file each, to read data the file keeps to itself.
- **`port/audio.cpp`** is silent. SDL is not linked; `port/sdl` has the names the game uses.

## What differs from the desktop game

No rule is changed. These differences can be noticed:

- No sound. The options for the tile set, the font, the window and the graphics card are left out of the dialogs, because they do nothing here: whether the map is text or tiles is the site's setting *Display*.
- In tiles, an explosion is one picture. Upstream shows a second one after it, the only thing the game itself does differently with tiles (`explosion.cpp`); here the game always believes it is shown as text, so that the setting can change at any moment and a level in progress does not depend on it.
- Animations draw their random numbers from a generator of their own. Upstream takes them from the one that decides combat, which would make a turn depend on how long the screen was looked at.
- A marker that controls an object cannot leave the map. Upstream reads outside its map there.
- Upstream keeps one save, made on the stairs. Here the level in progress is kept as well (below).

## Saves

**Upstream's own save** is made on the stairs (Save and quit) and by the game itself, in `/ia-user`. The worker looks at that directory each time the game waits, and stores what changed in IndexedDB. **What the game shows after writing a file is held back until the file is stored**, so once the main menu is there, the save is there too.

**The level in progress** is the engine itself, taken while it waits for the player (`adapter/engine.ts`): its memory, Asyncify's record of the suspended calls and the stack pointer. Upstream's save has no level in it, so there is nothing smaller to keep. Replaying the player's input from the seed was the alternative; [the report](../../docs/games/infra-arcana-feasibility.md#saves) compares them.

- After each turn the pages of 8 KB that changed are found and stored: 300 ms after the last input, at most 2 seconds after the first turn that is not stored, and at once when the page is hidden or left.
- It is one record that always moves forward, so it cannot be used to undo a turn. It is deleted when the game is over.
- It fits only the build that made it. The engine files of that build are therefore stored with it, and used to go on. The build the site has now takes over at the main menu.
- A level that stops the game three times before it is shown is given up, with a notice. Upstream's own save is then still there.
- If the browser refuses to store the game, a notice says so and play goes on. Leaving then warns.

**Export and import** hold upstream's files and `level-in-progress.ialevel`. The level can be imported only by the same build, the other files by any. Import is refused while a game is in progress.

## The page

| File | What it does |
|---|---|
| `adapter/worker.ts` | Runs the engine: input, time, frames, storing |
| `adapter/engine.ts`, `store.ts`, `level-file.ts` | The level in progress, IndexedDB, the exported level |
| `adapter/frame.ts`, `renderer.ts`, `camera.ts` | A frame's parts, drawing them, the part of the map in view |
| `adapter/tiles.ts` | The map in tiles: colours them and draws them by upstream's rules (`io.cpp`), from the sheet `scripts/tile-sheet.py` makes |
| `adapter/ask.ts` | The game's screens as the site's dialogs, and what each answer sends |
| `adapter/input.ts` | Keys, commands, and the dock for what the game is asking |
| `adapter/hud.ts` | On a phone: the band with the side panel's numbers and the messages, the minimap's legend, notices |
| `adapter/history.ts` | The message log |

- **Keys** go to the game as SDL would send them, for each of its three input modes (standard, vi keys, numpad). Buttons send commands by name (`GameCmd`), so they are right in every mode. `tests/conformance/key-coverage.ts` checks both against `game_commands.cpp`.
- **An answer belongs to a screen.** Input that answers a dialog carries the number of the wait it was given at, and is dropped if the game has moved on. Commands on the map may be given ahead.
- **Actions from the item page** that the game offers only from another list (Throw, Drop) are a plan of steps: close the inventory, open the game's own list, pick the same item. A step is given only if the game is on the screen it is for.
- **Dialogs** on phones and tablets; on a desktop the game's own drawing. The setting *Menus* changes that.

The phone layout is described in [docs/design/mobile-play.md](../../docs/design/mobile-play.md#infra-arcana).

## Tests

`pnpm test:engine:infra-arcana` (after `pnpm build:infra-arcana`):

1. **Key coverage:** every `GameCmd` has a command and a key.
2. **Drift:** hashes of the upstream files the port reads. If one changes, read it again.
3. **Upstream's own suite:** 168 Catch2 cases in WebAssembly. `test-host.cpp` gives it a clock that starts at the same moment every time. One case ("Mind leech sting…") depends on luck; the [report](../../docs/games/infra-arcana-feasibility.md#findings) says why.
4. **Native against WebAssembly:** scripted and random keys, two bot games of 6000 turns, a save on the stairs, and each build loading the other's save. Every screen and description is compared, and the save, byte for byte. The harness gives both builds the same clock and date (a save holds when its game began). The native build uses Clang and libc++, as Emscripten does, and `hash32.hpp`, because the order of a hash table with text keys differs between 32 and 64 bits.
5. **A level in progress:** the shipped build is taken up in a new engine at five moments, and must go on exactly as the engine that was never interrupted.

Unit tests are in `tests/*.test.ts`, browser tests in `e2e/infra-arcana*.spec.ts`.
