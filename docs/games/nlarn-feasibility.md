# NLarn — feasibility report

Status: **port implemented** (catalog status: see `games/catalog.json`). NLarn 0.8.1 builds from pinned source, natively and as WebAssembly, and can be played by keyboard and by touch; the engine tests win three games. It has not been on a real phone, and nobody has played it to the end by hand. Licences are reported in [`games/nlarn/LICENSES.md`](../../games/nlarn/LICENSES.md), how the port works in [`games/nlarn/PORTING.md`](../../games/nlarn/PORTING.md), how to build it in [`games/nlarn/BUILDING.md`](../../games/nlarn/BUILDING.md), and how its phone interface behaves in [mobile-play.md](../design/mobile-play.md#nlarn).

## The three release-readiness questions

| Question | Answer | Evidence |
|---|---|---|
| Can it technically run in a browser? | **Yes, with seven small corrections.** | Native and WebAssembly give the same questions, messages, status, maps, screens and saved games in scripted games, in games played by chance, and in three that are won. |
| Can Rogue Archive legally redistribute everything it ships? | **Yes, after leaving out what comes from the original Larn.** | The code is under the GPL, version 3 or later. Levels, rumours and texts that are the original's, or may be, are replaced by the port's own (below). |
| Can it deliver a polished experience? | **On a desktop, yes: it is the game's own screen. On phones, plausible but unverified on real devices.** | Every way the game has to ask is one of a dozen functions, and a function of the port stands in front of each; so every list, building and question is a dialog of the site. The game travels by itself to a tapped place. |

## Upstream

| Item | Value |
|---|---|
| Repository | https://github.com/nlarn/nlarn |
| Pinned release | tag `NLarn-0.8.1`, commit `10fbe4a3ff4d33976bba11cedfc32a800b7cd886` (19 December 2026): the newest release |
| Language / build | C99, about 37,000 lines; a Makefile |
| Dependencies | GLib 2, ncurses (wide characters, panels) or SDL with PDCurses, zlib; cJSON is in the source |
| Data | Levels, rumours, introduction, help: 40 KB |
| Threads, sockets | None |
| Tests | None |
| Generative AI | Nothing is said about it. Nothing is submitted upstream. |

## What comes from the original Larn

NLarn is GPL-3.0-or-later and calls itself a rewrite. The original Larn (Noah Morgan, 1986) may be used, changed and ported "provided that a profit is not made". That cannot be passed on under the GPL, and this project ships nothing with non-commercial terms. So before any work on the interface, everything the game contains was compared with the original's files (as in FreeBSD's old source tree: `data.c`, `fortune.c`, `help.c`, `larn.help`, `larnmaze`, `monster.c`, `store.c`, `tok.c`, `COPYRIGHT` and others). They were used for comparing only; none of them is in this repository.

**How:**

1. *Texts.* Every string in `src/`, the help, the introduction and the rumours, against every string of the original, by runs of words: 218 of 1380 texts share four words in a row or more with it. Each of those was read next to the original.
2. *Levels.* Square by square, rock or not, also turned around.
3. *Code.* Both sources without comments and with neutral names, by runs of tokens: 1.00% of NLarn's runs of 12 tokens are in the original too, 0.19% of 16, 0.06% of 20, 0.02% of 25. Then comments, and sequences of numbers in tables. What matched was read side by side.
4. *History.* When each part came in and what its commit says.

**What was found:**

| Part | Result | Done |
|---|---|---|
| The code | A rewrite: other data structures, other functions, another order of things. Two remnants: the function that carves a level's passages follows the original's `eat()`, and the table of experience has its layout and its names of levels. A few short comments are alike; they are not in the program that is shipped. | Function, names and layout replaced |
| `lib/maze`, the town | Drawn by NLarn's authors in 2009 and 2010 | Kept |
| `lib/maze`, 24 levels | 15 are the original's: 99.6–100% the same rock. The other 9 were in the first commit without a word about where they come from. | All 24 replaced |
| `lib/fortune`, 53 rumours | 34 were in the first commit; 17 of them are the original's word for word, about 9 nearly. 19 came later and are NLarn's. | The 34 left out |
| `lib/nlarn.msg` | Retells the original's introduction | Replaced |
| Texts in `src/` | About 150 are the original's or close to it: spells, effects, buildings, the college, taxes, things to see | Reworded |
| `lib/nlarn.hlp` | NLarn's own | Kept |
| Names, numbers, rules | The original's: monsters, things, spells, places, the college's courses; prices, chances, hit points | Kept: they are facts about the game, which upstream publishes under the GPL |
| Two parts from elsewhere | `enumFactory.h` (Stack Overflow) and the function that draws a circle (Wikipedia) are under CC BY-SA | Replaced |

Translations were left out with what they translate, so the port is English only.

**The new levels** are made by `games/nlarn/tools/mazes.mjs`: eight ways to lay out a level, three of each, from a fixed seed, and checked against the rules in `lib/maze_doc.txt` and what `src/map.c` looks for (nine dead ends for stairs, three places for what the last level hides). None is like one of upstream's: the squares agree to 73.7% at most, which is what two unrelated levels of that kind have in common; a copy agrees to more than 99%. The engine tests go down to the bottom in 60 games, see all 24 come up, and check that every place in them can be reached; three games are won.

## Route to WebAssembly

**The platform layer.** The game draws with ncurses and its panels. The port has a small terminal of its own with those names (`port/curses.h`, `port/panel.h`, `port/terminal.c`): 90 by 28 characters with colours.

**GLib.** The game uses about 158 names of it: lists, hash tables, strings, queues, files, options. Two ways were weighed by building them:

| | Size in the module | Licence | Verdict |
|---|---|---|---|
| The real GLib 2.80.5, 33 of its source files, unchanged | 209 KB of 1.2 MB, of which 112 KB are Unicode tables | LGPL-2.1-or-later | **Chosen.** Behaves the same in every detail, down to the order of a hash table, which the game's dice depend on; the native build that the tests compare with uses the system's GLib; a newer NLarn that calls more of it still builds. |
| A small one written for the port | perhaps 60 KB | the port's | Saves 150 KB once per player, and has to be tested against the real one for ever. |

WebAssembly stops at a call through a pointer to a function with other parameters, which GLib's old habits do in ten places; `port/wasm/glib-calls.c` stands in front of those.

**Waiting.** The game blocks where it takes a key. As in the other ports, Emscripten's Asyncify suspends it in a Web Worker ([decision 0004](../decisions/0004-worker-asyncify-single-thread.md)). There are no threads and no shared memory.

**Saying what the game asks.** The linker's `--wrap` puts a function of the port in front of each of the game's that asks. Each wait becomes one JSON object with the question and its choices, the new messages, the character's state and what is around. For example, shortened:

```json
{"wait":31,"ask":{"kind":"list","title":"DND store","about":"store","account":1980,
  "items":[{"text":"an uncursed dagger +0","sort":"IT_WEAPON","price":20,"about":"Damage: +3 …"}],
  "actions":[{"text":"(b)uy","key":"b","for":[0]}]},
 "messages":["You see a DND store here."],
 "status":{"name":"Ann","level":1,"hp":21,"maxHp":21,"left":29950,"mobul":100,"place":"Town","effects":[]},
 "scene":{"at":[14,8],"here":{"what":"LS_DNDSTORE","text":"a DND store"},"monsters":[],"landmarks":[]}}
```

It holds what the game shows its player, and nothing else: an unknown potion has the name the game gives it, a mimic is a thing until it is found out, a trap is there when it has been found. Lists are read from the game and not from the screen. The game's state is never written.

**Alternatives considered.** Upstream's own SDL build would draw the 80 columns of the desktop on a phone. ncurses with a terminal in the page would do the same.

## Saves

The game writes one save, `nlarn.sav` (JSON, packed, about 30 KB), when the player saves and leaves, when the character is new, and on the stairs. It is deleted when the character dies or wins. The port calls the game's own code for it whenever the player pauses; the tests show that a game that is kept goes on exactly like one that is not.

## Verification

- `pnpm test:engine:nlarn`: upstream drift, known questions, key coverage, the port's levels in the game, and the same games in both builds: scripts, a tour of everything in the town, games by chance, saves in both directions, three games that are won.
- `e2e/nlarn.spec.ts` and `e2e/nlarn.mobile.spec.ts` ([PORTING.md](../../games/nlarn/PORTING.md#tests) lists what they do).
- With the game's own wizard mode, a tester that uses only the buttons of the page deep in the caverns ([late-game-testing.md](../contributing/late-game-testing.md)).

**Not tested:** any real phone; Firefox; long games played by a person; exchanging saves with upstream's own downloads.

## Risks

- **Names and rules** of the original stay, as in every Larn since 1986. If the project wants to go further than upstream there, only another game would help.
- **Upstream is active.** Its texts change; `tools/own-text.mjs` stops the build when a text it replaces is another one, and the drift check names the files to read again.
- **Upstream's save format** has a version (30) in it, and the game refuses others.
