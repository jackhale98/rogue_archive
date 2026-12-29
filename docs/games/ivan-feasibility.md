# IVAN — feasibility report

Status: **port implemented** (catalog status `experimental`). IVAN 0.60 builds from pinned source, natively and as WebAssembly, and can be played from a new game to the end by keyboard and by touch. It has not been on a real phone. Licences are reported in [`games/ivan/LICENSES.md`](../../games/ivan/LICENSES.md), how the port works in [`games/ivan/PORTING.md`](../../games/ivan/PORTING.md), how to build it in [`games/ivan/BUILDING.md`](../../games/ivan/BUILDING.md), and how its phone interface behaves in [mobile-play.md](../design/mobile-play.md#ivan).

## The three release-readiness questions

| Question | Answer | Evidence |
|---|---|---|
| Can it technically run in a browser? | **Yes.** Seven small patches for crashes that are upstream's. | Native and WebAssembly give the same questions, messages and pictures in 25 scripted games, and the same questions and messages in eight games of 1500 random answers with 15 deaths. Saved games go both ways. |
| Can Rogue Archive legally redistribute everything it ships? | **Yes: code, scripts and graphics, without music and sounds.** | `LICENSING` puts "all files contained in this release" under the GPL, version 2 or later, and lists the exceptions. Nothing contradicts it for the graphics. For the sounds nobody lists origin and licence, and one file says "Copyright 2000, Sounddogs.com"; the music has no composer named. |
| Can it deliver a polished experience? | **On a desktop, yes: it is the game's own screen. On phones, plausible but unverified on real devices.** | The port stands in front of 20 of the game's functions, and a test accounts for every place in the source where the game takes a key; so every list, text and question is a dialog of the site. A step takes about 35 ms, and the map is sharp at every zoom step. WebKit peaks at 806 to 840 MB; Cataclysm runs on an iPhone 15 Pro with about 1,100 MB in the same measurement. |

## Upstream

| Item | Value |
|---|---|
| Repository | https://github.com/Attnam/ivan, continued by the Attnam community since 2015 |
| Pinned release | tag `v060`, commit `810dbdb8f72e5929ed7930848ce37beb39b4a8f1` (6 November 2026): the newest tag and the last stable release. The one before, `v059`, is from December 2021. |
| Later on `master` | Six commits up to `4205f494` (26 December 2026). Three fix crashes: crafting a banana ([#695](https://github.com/Attnam/ivan/pull/695)), suspending the same craft twice ([#696](https://github.com/Attnam/ivan/pull/696)), an overflow in the error handler ([#697](https://github.com/Attnam/ivan/pull/697)). |
| Language / build | C++11, about 107,000 lines in the game and 15,000 in its library FeLib; CMake |
| Dependencies | SDL 2, SDL2_mixer, libpng, zlib, PCRE2; in the repository FastNoise, fantasyname, a MIDI player (`audio/`) and `xbrzscale`. The port links libpng, zlib, PCRE2, FastNoise and fantasyname. |
| Data | Scripts 1.3 MB, graphics 2.2 MB; left out: sounds 26 MB, music 1.5 MB, documents 3.4 MB |
| Threads, sockets | None in the game; only the MIDI player has a thread |
| Tests | None |

**Browser work by others.** [`Attnam/ivan-050-wasm`](https://github.com/Attnam/ivan-050-wasm) is a port of the 2004 version 0.50 with Emscripten's SDL 2. [`bethmaloney/ivan`](https://github.com/bethmaloney/ivan) is an active fork of the current game for the browser with an interface of its own in TypeScript; it changes 114 of the C++ files and is made for a desktop. [`harminoff/ivan`](https://github.com/harminoff/ivan) is a port for Android with touch. None gives this site what it needs, an unchanged game that says what it asks. The notes of the second (its `PORTING.md`) named two traps that were checked here as well: memory that is read before it is set, and effects that draw from the game's random numbers. Upstream itself has no code for Emscripten.

## Route to WebAssembly

**The platform layer.** The game draws into its own picture in memory and shows it with SDL. The port has the few SDL names it uses (`port/sdl`) and a window that compares the picture with the last one and sends what changed. SDL is not linked.

**Waiting.** The game blocks in many places, deep in its calls. As in the Infra Arcana port, Emscripten's Asyncify suspends it in a Web Worker. JSPI, the browser's own way to do this, needs Safari 27; Cataclysm uses it because its module was too large for a phone with Asyncify ([decision 0004](../decisions/0004-worker-asyncify-single-thread.md)). IVAN's module is 4.6 MB with Asyncify and a step takes 28 to 38 ms, so there is no strong reason to leave older browsers out. No threads and no shared memory.

**Saying what the game asks.** The linker's `--wrap` puts a function of the port in front of 20 of the game's: the one that takes a key, those that ask something, and a few that give messages, take settings or end a game. Each wait becomes one JSON object with the question, the new messages, the panel's numbers and where the map is in the picture. For example, shortened:

```json
{"wait":25,"ask":{"kind":"direction","topic":"In what direction do you wish to kick? [press a direction key or 'k']","required":false,"self":false,"again":107,"last":255},
 "messages":[{"n":12,"times":1,"text":"You see here a grassy ground."}],
 "status":{"name":"Tester","title":"neutral human","hp":37,"maxHp":37,"place":"New Attnam","turn":3,"body":[{"name":"left leg","hp":5,"maxHp":5,"usable":true}]},
 "view":{"at":[16,32],"squares":[64,64],"camera":[0,0],"area":[55,55],"player":[5,36],"wilderness":false}}
```

**Seen from running games:** every kind of question the port knows (`alert`, a warning about files, in the engine tests), all messages and the panel, praying to gods, shops, and later places: Attnam and its cathedral, the castle of Aslona, the fungal cave, the pyramid, the sixth level of the Gloomy Caves. A last kind, for a key asked in a place the port has no name for, has never occurred.

**Alternatives considered.** Emscripten's SDL 2 would show the desktop window as it is: 800×600 pixels with 8-pixel letters on a phone. Drawing the map from the game's objects instead of its picture would copy its light, fog and animation, which is where the other browser version changes the most files.

## Saves

The game has a save of its own (`S`, which ends the session) and an autosave every 100 turns and when the level changes. Safari can close a page at any moment, so 100 turns are too many to lose. Two ways to keep more were compared:

| | The game's own autosave, written more often | A copy of the suspended engine (as for Infra Arcana) |
|---|---|---|
| Size | about 0.5 MB in the first village, compressed | the engine uses 38 to 66 MB of memory; not measured further |
| Fits another build of the site | yes, as long as upstream's save format is the same | no; the old engine files have to be kept with it |
| What is kept | the level, the character, the random numbers | also what is on the screen, such as an open list |
| Time from the last input | about 0.8 s, of which 0.7 s is a deliberate pause | |
| Can be exported to a desktop | yes | no |

**Chosen: the autosave.** Infra Arcana needed a copy of its memory because its save has no level in it; IVAN's has. It is written when the player pauses, at the latest after 10 seconds, and when the page is hidden. The game's random numbers are put back afterwards; the engine test shows that a game that is kept goes on exactly as one that is not. All files of one moment are stored in one transaction. What is lost at worst is the last second, or a list that was open. Because it always moves forward, and dies with the character as on a desktop, it is not a way to undo a turn.

**Exchange with a desktop.** A save holds numbers in the width of the program's `long`. Upstream's switch `SAVE_COMPATIBILITY` writes 64 bits; the port sets it. So saves go to and from 64-bit builds (Linux, macOS), and not to upstream's Windows release, which is a 32-bit program. All machines this can run on store numbers in the same byte order.

## Findings

- **Every death broke the memory, until a compiler flag.** `character::Die` fills an array of `square*` and reads it as `lsquare*`. The language does not allow that, and the Clang in Emscripten 6 makes use of it: it read the zeros from before. The scripts had not found it, because nobody died in them; games played by chance did, within minutes. `-fno-strict-aliasing` cures it. The native build used for comparison has an older Clang that does not do this.
- **Four crashes are upstream's**, still on `master`, and are patched: exploring at the edge of a level, an item's page on the world map, a walk that ends in its own step, and a map note's line at the edge of the picture ([patches/README.md](../../games/ivan/patches/README.md)). None changes a rule.
- **Memory that was never set.** The game reads some members before it sets them, and saves some of them. The port hands out zeroed memory, natively as well.
- **32-bit numbers.** A `long` has 32 bits in WebAssembly, as in upstream's Windows release. That shows in the order of `std::random_shuffle`, one formula for prices and one for rain. The native build of the test calculates those as a 32-bit program does; then everything is equal.
- **Effects and random numbers.** Rain draws from the generator that decides fights, on a desktop too. The result of a turn depends on how long the player looked at the rain. Left as it is.
- **A test of our own depended on luck.** Whether "continue" is offered when walking on (`g`) depends on where a new level lies in memory: upstream compares the address of a level that is gone. The random comparison leaves that text out.

## The interface on phones

This was the design. It was built as described, with the changes listed at the end of this section; what there is now, and why the dock leads with what it does, is in [mobile-play.md](../design/mobile-play.md#ivan). It follows Infra Arcana's and Cataclysm's: the map is the page, a band says how the character is, the dock has what fits the moment, and everything that is a list or a text is a dialog of the site.

### The map

- **The game's own picture, cut to size.** The game believes its window is 1152×1200 pixels, 64×64 squares. That holds the whole first village (55×55) and most levels, so the page can follow the character smoothly and be dragged without asking the engine. Larger levels scroll in the game itself. 
- **Sharp at every step.** A tile is 16×16 pixels. It is drawn at a whole number of the screen's own pixels; pinching goes from one step to the next. On an iPhone 15 Pro (3 pixels per point) the steps are 2 to 6, a square of 11, 16, 21, 27 or 32 points. The start is 5: 14 squares across upright.
- **Drag** to look around; the next move returns to the character. The cursor is followed while looking or aiming.
- **Taps:** beside the character a step (an attack, a door, as walking there does); farther away the game's own walk to that place, which stops when something appears. While a place is asked, a tap moves the cursor and a second tap on it chooses. A long press looks at the square.

### Upright and sideways

- **Upright:** the band under the tools at the top, the map over the whole page behind everything, the dock bottom left and the pad bottom right.
- **Sideways:** dock and pad in the rails left and right, the map between them with the band over its top. No screen of the game is shown shrunk, because none has to be shown.

**The status band**, from `status`:

1. Health with a bar, the place, the time of day.
2. What is wrong, and only that: hurt or missing limbs ("left leg 2/5"), and the states the panel lists (Hungry, Burdened, Poisoned, Running).
3. The last messages, whole. A tap opens the log.

A tap on the first line opens the character: all limbs, attributes with what they are normally, gold, height, weight.

### The dock

| Context | Dock |
|---|---|
| Map, nobody hostile near | What is here first: **Pick up**, **Down** or **Up**, **Open**; then **Go** (fan: explore, to the stairs, a direction), **Bag** (fan: equipment, eat, drink, read, use), **Look**, **More**; the pad, with Wait in the centre |
| Map, an enemy in view | **Swap** weapons if a pair is set, **Throw**, **Zap**, **Kick**; Bag, Look, More |
| World map | **Enter** on a place; Bag, Look, More |
| A direction | The question in the band, the pad, the centre if the own square counts, **Same again** where the game offers it, Cancel |
| A place, looking | The pad moves the cursor; **Choose** (not when only looking), items or characters where the game has these keys, Done |
| Yes or no; one key out of some | A small dialog with a button for each |
| "Press any key" | **Continue**, wide, with what happened above it |
| Any other wait | **Escape**, **Enter**, **Type**; a message in the log, so that it is noticed |

### Dialogs

| The game's screen | Becomes |
|---|---|
| Main menu | **Continue** first if there is a game, New game, high scores, options |
| Name | A field with the name the game proposes |
| Introduction, death, help (F1) | A page to read, Continue |
| Inventory, "which item?", equipment, dropping, crafting, map notes | A list with the game's headings and colours |
| An item's page | Its description, with Read, Wield, Throw, Drop… as buttons |
| Numbers and sliders | A field, with the limits |
| Message history, skills, discovered things, scores | A page |
| Configuration | A list; options that do nothing here (window, scaling, sound, mouse: at least 23 of the 71) left out |

Two things need care. Questions with several keys have no names for them, only the text ("(r)ight or (l)eft?"): the page takes the words from there and shows the letter if it cannot. And lists show small pictures of the items, which `GameSheet` has no place for: text alone is enough to start with. **Nothing else is missing in the shared code**, and it was not changed.

### Going on after Safari closed the page

The shell already asks "Continue?" after that. The adapter then goes through the game's own menu to the newest kept game by itself, instead of showing the main menu and a list of file names. Export and import stay as they are now: upstream's files, importing only from the main menu.

### What came out differently

- **More of the moment is in the data** than "what is here" and "an enemy in view": fire, hunger, load, lost limbs, gods and when they were last asked, ways to get away, what the bag has something for, whether anything is left to explore. The dock is made from these.
- **Nothing left to explore** is a rule of its own: the first village is known from the start, and the game's exploring finds nothing there. The dock then offers the way to the stairs, if there are any.
- **A question that keeps the game busy** (a prayer, an earthquake) closes its dialog so that the map can be seen.
- **The character** is a page put together from the panel, with all limbs, attributes and what is wrong.

### Decisions

1. **Graphics under the game's licence**, by the reasoning accepted for Infra Arcana's tiles; **no music and sounds**.
2. **Keeping the game with its own autosave**, not with a copy of memory.
3. **Going on directly** after the browser closed the page, instead of through the game's list.
4. **The three crash fixes** #695 to #697 are taken from upstream's `master` as documented patches, until there is a release with them.
5. **Options that do nothing here** are hidden on phones.
6. **The item page follows the commands on the world map** (patch 0002), the one patch that takes something away.
7. **The large window stays** (1152×1200): the game's own 800×600 needs 50 to 70 MB less, and leaves black strips on an upright page and a map that jumps.
8. **IVAN before Shattered Pixel Dungeon**, against the order in the roadmap, as asked for.

## Verification

- `pnpm test:engine:ivan`: what is above under "Can it technically run", known questions, key coverage, upstream drift, saves in both directions, a game that was only kept, and that keeping changes nothing.
- `e2e/ivan.spec.ts` and `e2e/ivan.mobile.spec.ts` ([PORTING.md](../../games/ivan/PORTING.md#tests) lists what they do), and IVAN's part of the tests for landscape and for leaving.
- In a private build with upstream's wizard mode, a tester that uses only the buttons of the page, in the places named above.
- Longer games played by chance, once and not part of the test: 36 of 2500 answers each. 35 were the same natively and in WebAssembly; one (seed 34) found the fourth crash, which was patched after that run. The test now plays the three games that crashed.
- Sizes and memory: [`games/ivan/BUILDING.md`](../../games/ivan/BUILDING.md).

**Not tested:** any real phone; Firefox; the last quests and long games played by a person; bones; exchanging saves with upstream's own downloads; the three patches taken from upstream, beyond building and playing with them.

## Risks

- **Memory in Safari.** WebKit for Linux peaks at 806 to 840 MB. Cataclysm needs more and runs on an iPhone 15 Pro; older phones may close the page. The game's own window size would take 50 to 70 MB less (Decisions, 7).
- **The depth of calls in Safari.** Digging tunnels calls itself once for each square. The first dungeon level needs between 120 and 180 KB of stack in Node; the largest levels have six times as many squares. How much Safari gives a worker on an iPhone is not known here. If it is not enough, making a level fails, with a message.
- **Crashes in upstream's game.** Four were found in the first levels and patched, two of them only by longer games played by chance; three more were fixed upstream after the release. There will be more further down. What happens then is tested: a message, and the game as it was kept, usually at the last turn.
- **Long games** grow the saves, which are written at every pause. The largest seen was 0.5 MB.
- **Upstream's save format** has a number that a new version can raise; the option to import older games then has to be tried first.
