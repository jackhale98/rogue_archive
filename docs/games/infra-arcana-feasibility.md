# Infra Arcana — feasibility report

Status: **go.** The game builds from the pinned source, runs under Node and draws its main menu; seeded games play the same in a native and a WebAssembly build. Licensing is reported separately in [`games/infra-arcana/LICENSES.md`](../../games/infra-arcana/LICENSES.md); how the port works is in [`games/infra-arcana/PORTING.md`](../../games/infra-arcana/PORTING.md), and how to build it in [`games/infra-arcana/BUILDING.md`](../../games/infra-arcana/BUILDING.md).

## The three release-readiness questions

| Question | Answer | Evidence |
|---|---|---|
| Can it technically run in a browser? | **Yes, without patches.** | The pinned Emscripten compiles all of upstream's game code unchanged. Only the drawing, input and sound layer (`io*.cpp`, `audio.cpp`) is replaced by the port's own. The engine starts in about 25 ms under Node and draws its main menu about 20 ms later. |
| Can Rogue Archive legally redistribute everything it ships? | **Yes, as text and without sound.** | The code and data are AGPL-3.0-or-later, tinyxml2 is zlib, mINI is MIT. The tile set and logo are pictures by named artists with no licence stated for them, and the sounds have mixed licences, some of which do not allow this. None of these are shipped, or even downloaded by the build. (Later in December 2026 the tiles were added, as part of the game under its licence: [LICENSES.md](../../games/infra-arcana/LICENSES.md#the-tiles).) |
| Can it deliver a polished experience? | **Yes on desktop; on phones plausible, to be confirmed on a real device.** | Every screen of the game is an object whose lists and texts can be read directly, so menus, questions and descriptions become the site's own dialogs without reading the screen. The map is drawn from the game's own drawing calls, so a phone can show it alone, at any size. |

## Upstream

| Item | Value |
|---|---|
| Repository | https://gitlab.com/martin-tornqvist/ia |
| Pinned release | tag `v24.0.0`, commit `df8b0d640f39f04d93765a42890cffe072bf32f8` (the newest release) |
| Language / build | C++17, about 123,000 lines with headers; CMake |
| Dependencies | SDL 2, SDL_image, SDL_mixer (drawing, input, sound); tinyxml2 and mINI, both in the repository |
| Interfaces | One graphical window, with tiles or with text characters (an option of the game) |
| Data | 456 KB of XML and text, and `manual.txt`; 1.8 MB of pictures and fonts and 19 MB of sound, both left out |
| Tests | A Catch2 suite of 168 test cases, and a bot (`--bot`) that plays the game |
| Threads, sockets | None |
| Prior browser work | None found |

## Route to WebAssembly

**The platform layer.** Everything that touches the platform is behind `namespace io` (`include/io.hpp`) and `audio`. Upstream's own test program already links the rest of the game with stubs in their place. The port does the same with a working layer: `games/infra-arcana/port/io.cpp` records each frame as a list of drawing operations (a character at a position, a filled rectangle, a map square), and the page paints them. SDL is not linked at all; a few small headers in `port/sdl` give the game the key codes and types it names.

**Waiting.** The game's loop blocks in `io::read_input` and `io::sleep`. Emscripten's Asyncify suspends it there. It runs in a Web Worker; threads and shared memory are not needed.

**Saying what the game asks.** Each screen is a `State` with an id and private lists. `port/ask.cpp` reads them (compiled with `-fno-access-control`) and describes the screen as JSON: the entries of a list, an item's full description, the question being asked, the character's condition. The questions asked on the map (yes or no, a direction, "more") are functions in `query.cpp`; the linker's `--wrap` puts a note in front of them. Nothing in the game's source is changed.

**Alternatives considered.** SDL 2 through Emscripten would show the desktop window as it is: 80 columns of small text on a phone, and no way to give its menus to the site's dialogs. It would also bring the pictures and fonts into the build.

## Saves

Upstream saves only when the character takes the stairs. The save holds the character and the depth, not the level: loading it always starts a new level. Leaving the game anywhere else ends that character. In a browser, where a page can be closed at any moment, that would lose up to a level of play each time.

Two ways to keep a level in progress were compared:

| | Snapshot of the suspended engine | Replaying the player's input from the seed |
|---|---|---|
| What is kept | The engine's memory where it differs from the last time, and where it is suspended | The seed and every key |
| Size | 2.0 to 2.2 MB in use; about 240 KB of it changes in a turn (measured in pages of 8 KB); about 450 KB for all of it with gzip | A few KB |
| Time to keep it | 1.2 ms to find what changed | none |
| Time to take it up again | 20 to 45 ms with a new engine | seconds, growing with the length of the level |
| Can fail when | the engine is another build | anything differs: the build, the order of input and animation, an option |

**Chosen: the snapshot.** It takes the engine up exactly where it was: in the test, 250 further inputs gave the same screens as an engine that was never interrupted, from each of five moments in a game. Its one weakness, that it fits only the build that made it, is met by keeping that build's engine files next to the level: a site update does not end the game, and the new engine takes over at the main menu. The stored level always moves forward with the game and is deleted when the game is over, so it cannot be used to undo a turn. Upstream's own save on the stairs keeps working and can be exported.

## Findings

- **A seed does not give the same monsters in a 32-bit and a 64-bit build.** The game goes over its monster table, a `std::unordered_map` with text keys, when it chooses which to place, and libc++ hashes text differently where `size_t` has 32 bits. The rules and the odds are the same. The native build of the comparison test hashes as a 32-bit build does (`tests/conformance/hash32.hpp`), and then every screen is equal. Saves are not affected: they are sorted and move between both builds.
- **Animations draw from the game's random numbers.** Upstream's colour cycling uses the generator that also decides combat, so the result of a turn would depend on how long the player looked at the screen. In the port, animations have a generator of their own. No rule changes: the numbers are as random as before.
- **The map view.** The game believes its view is larger than any map, so each frame holds all that the player knows and the page chooses what to show. Upstream's drawing loop goes over the whole view; a wrapper gives it only the squares of the map, which makes drawing about sixteen times faster.
- **Moving a marker off the map** reads a terrain that is not there in one of upstream's marker screens (controlling an object). In the browser that could stop the game, so the port ignores such a step.
- **One of upstream's tests depends on luck in two ways** ("Mind leech sting has no effect if the leech is killed by thorns when attacking"). It asks a creature whether it is alive after the game has deleted it, and it fails when the creature first misses often enough for the player to take shock from something else. With random numbers from the clock it failed for about one seed in three, in a native build as in WebAssembly (valgrind shows the read). The game itself does not do this. The port's test program (`tests/conformance/test-host.cpp`) gives deleted memory back a little later and starts its clock at the same moment in every run. What is left is the second cause: of 60 starting moments five fail, the same five in both builds.
- **The date on the main menu** is the compiler's `__DATE__`; the build sets it to the date of the pinned commit, so two builds are the same.

## Verification

- `pnpm test:engine:infra-arcana`: key coverage, upstream drift, upstream's own test suite in WebAssembly, native against WebAssembly (random keys, two bot games of 6000 turns, a walk to the stairs with a save, and each build loading the other's save), and a level in progress kept and taken up by the shipped build.
- Sizes and memory: [`games/infra-arcana/BUILDING.md`](../../games/infra-arcana/BUILDING.md).

## Risks

- The descriptions read private members of upstream's screens. A new version can rename them; that stops the build rather than the player, and the drift test names the files to look at.
- A stored level needs the engine it was played with. If the browser has lost those files, the game goes on from the last stairs.
- Upstream releases often. The canary build says early when a newer version needs work.
