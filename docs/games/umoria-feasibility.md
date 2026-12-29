# Umoria — feasibility report

Status: **port implemented** (catalog status `experimental`). Umoria 5.7.15 builds from pinned source, natively and as WebAssembly, and can be played from a new character to the crown by keyboard and by touch. It has not been on a real phone. Licences are reported in [`games/umoria/LICENSES.md`](../../games/umoria/LICENSES.md), how the port works in [`games/umoria/PORTING.md`](../../games/umoria/PORTING.md), how to build it in [`games/umoria/BUILDING.md`](../../games/umoria/BUILDING.md), and how its phone interface behaves in [mobile-play.md](../design/mobile-play.md#umoria).

## The three release-readiness questions

| Question | Answer | Evidence |
|---|---|---|
| Can it technically run in a browser? | **Yes, without a patch.** | Native and WebAssembly give the same questions, messages, status and screens in the scripted games, in 18 games played by chance, and in one that kills the Balrog and is crowned. Saved games go both ways. |
| Can Rogue Archive legally redistribute everything it ships? | **Yes.** | `LICENSE` is the text of the GPL, version 3; every source file says `GPL-3.0-or-later`; `README.md` and `AUTHORS` tell how the contributors gave their permission in 2008 (two entries name no licence: [LICENSES.md](../../games/umoria/LICENSES.md)). What the game reads as it runs are its own texts. No graphics, no sound, no library that is shipped. |
| Can it deliver a polished experience? | **On a desktop, yes: it is the game's own 80×24 screen. On phones, plausible but unverified on real devices.** | Functions of the port stand in front of 30 of the game's, and a test accounts for every place in the source where the game takes a key; so every list, text and question is a dialog of the site. The module is 760 KB, less than a tenth of the largest here, and a step takes a few milliseconds. |

## Upstream

| Item | Value |
|---|---|
| Repository | https://github.com/dungeons-of-moria/umoria |
| Pinned release | tag `v5.7.15`, commit `624a051dd368d19e86cc0c0908d658a7876809b3`: the newest release |
| Later on `master` | Up to `3bf8abc4`: a start-up crash with newer versions of Clang that this build does not have, a build fix in code the port replaces, corrections of texts and two of rules. None is taken over ([patches/README.md](../../games/umoria/patches/README.md)). |
| Language / build | C++14, about 30,000 lines in 51 source files, tables of data included; CMake |
| Dependencies | ncurses, which the port replaces |
| Data | Nine texts (splash screen, help, tomb, versions) and a table of scores with one entry, 50 KB together |
| Threads, sockets | None |
| Tests | None |
| Generative AI | Nothing is said about it. `CONTRIBUTING.md` asks to leave the game's rules alone, which this port does; nothing is submitted upstream. |

## Route to WebAssembly

**The platform layer.** The game calls some 30 functions of curses. The port has a small one of its own (`port/ncurses.h`, `port/curses.cpp`): 80×24 characters without colours, as the game was made for.

**Waiting.** The game blocks where it takes a key. As in the other ports, Emscripten's Asyncify suspends it in a Web Worker ([decision 0004](../decisions/0004-worker-asyncify-single-thread.md)). There are no threads and no shared memory.

**Saying what the game asks.** The linker's `--wrap` puts a function of the port in front of 30 of the game's: those that ask, list or tell something. The port's curses takes the key. Each wait becomes one JSON object with the question and its choices, the new messages, the character's state and what is around. For example, shortened:

```json
{"wait":31,"ask":{"kind":"item","prompt":"Quaff which potion?","list":"pack","choices":[3,4]},
 "status":{"name":"Tester","class":"Mage","hp":9,"maxHp":9,"mana":2,"maxMana":2,"depth":50,"is":["hungry"]},
 "scene":{"at":[41,12],"here":{"kind":"up","text":"an up staircase"},"monsters":[{"x":43,"y":12,"name":"Kobold"}],"pack":[{"text":"a Potion of Cure Light Wounds","sort":75}]}}
```

It holds what the screen shows and what the character carries, and nothing the player could not know: a monster is there when the game draws it, and has no name while the character hallucinates. Lists are read from the game and not from the screen. The game's state is never written.

**Alternatives considered.** ncurses itself with a terminal in the page (xterm.js) would show the desktop screen, 80 columns wide, on a phone. Reading the questions from the screen, as the port of Rogue does in part, breaks where two of them look alike.

## Saves

The game writes one save (`^X`), which ends the session, and removes nothing when it is loaded: a character who dies has the same file marked as dead, and only the memory of monsters is taken from it for the next one. A terminal that hangs up makes the game save, so upstream already has the code for a game that is interrupted.

The port calls that code whenever the game waits for a command, at the counter of a shop, and when the character has been killed but the game is not over. That takes less than a millisecond and about 10 KB, so nothing has to be chosen between often and quickly. The browser's storage gets it when the player pauses for 0.7 seconds, at the latest after 2 seconds, and at once when the page is hidden. The engine tests show that a game that is kept goes on exactly like one that is not, and that a closed page never brings a dead character back: he comes back to his tomb.

**What it costs:** a page that is closed without being hidden first loses the last 0.7 seconds, or 2 seconds of playing without a pause. Searching, which the game does not save, is switched off. As in the original, going on after more than a day changes what the shops have.

**Exchange with a desktop.** The format is the game's own and does not depend on the size of its numbers. Saves go both ways between the WebAssembly and the native build.

## Findings

- **There is no option to turn haggling off.** Angband got one later; Umoria's own list of ideas has it as one (`historical/errors.md`). Umoria has eleven options, and none is about it; the shopkeepers only stop haggling with a customer who has paid their final price often enough. The rules stay as they are, and haggling is made short instead: the dialog has the asking price and sensible offers as buttons.
- **The game's own memory.** AddressSanitizer found three mistakes in 32 games played by chance, none of which does harm in this build ([patches/README.md](../../games/umoria/patches/README.md)).
- **The number of the wizard's object.** `@` reads a number of eight bytes into one of four on 64-bit systems; the tests use another command.
- **Saving twice would count a score twice.** The game writes its last file itself when a character has died; the port must not write it again after that.

## Verification

- `pnpm test:engine:umoria`: known questions, key coverage, upstream drift, scripted games and games played by chance in both builds, saves in both directions, and that keeping changes nothing.
- `e2e/umoria.spec.ts` and `e2e/umoria.mobile.spec.ts` ([PORTING.md](../../games/umoria/PORTING.md#tests) lists what they do), and Umoria's part of the tests for landscape and for leaving.
- With the game's own wizard mode, a tester that uses only the buttons of the page deep in the mines ([late-game-testing.md](../contributing/late-game-testing.md)).

**Not tested:** any real phone; Firefox; long games played by a person; exchanging saves with upstream's own downloads.

## Risks

- **Haggling** is the part that suits a phone least. If the buttons are not enough, only a change of the rules would help, and this port has none.
- **A slow phone and storage that fails:** a warning stands over the map as long as the browser cannot store the game.
- **Upstream's save format** has a version in it; a new release has to be tried with older games first.
