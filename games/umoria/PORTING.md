# How the Umoria port works

Umoria 5.7.15 is C++14 on a terminal of 80 by 24. The port compiles the pinned source without a change ([patches/README.md](patches/README.md)), with a small curses of its own in place of the library, and tells the page what the game is asking. Building: [BUILDING.md](BUILDING.md). Licences: [LICENSES.md](LICENSES.md). Why this route: [the feasibility report](../../docs/games/umoria-feasibility.md). How the phone's interface behaves and why: [mobile-play.md](../../docs/design/mobile-play.md#umoria).

**Status: experimental.** It can be played from a new character to the crown by keyboard and by touch, in automated browsers. Nobody has played it on a real phone yet.

## The engine

```
upstream's game code ──▶ port/curses.cpp ──▶ port/host-web.js (Asyncify) ──▶ adapter/worker.ts ──▶ adapter/index.ts
        ▲                port/ask.cpp          waits for a key here            stores the files      draws, sends keys
        └── --wrap: notes which question is waiting
```

- **`port/curses.cpp`** (with `port/ncurses.h`) is the terminal the game sees: 80 by 24 letters in one colour, a cursor, a bell and a queue of keys. The page gets the screen when the game waits and it has changed.
- **`port/ask.cpp`** describes each wait as JSON: what is asked with its choices, the messages since the last wait, the character and the surroundings. `adapter/ask.ts` has the types.
- **`port/scene.cpp`** adds the numbers of the bottom line and of the character's page, the pack and what is worn as the game describes them, the books with the spells that can be cast, what lies here and beside the character, and the creatures the game draws. It says nothing the game does not show its player: a hidden trap or a secret door is not in it, a creature is there when it is on the map, and has no name while the character hallucinates; an unknown potion has the name the game gives it. It reads, and never writes.
- **The level**, 198 by 66 squares, is what `ask.cpp` saw the game put on its map (`panelPutTile`, `drawDungeonPanel`) and, for the parts that are not on the game's screen, what the game would draw there. The page has the part around the character, and can show the rest without asking.
- **Wrappers** (`UMORIA_WRAPPED` in `scripts/sources.sh`, the linker's `--wrap`): 30 functions that ask, list or tell something, such as `getInputConfirmationWithAbort`, `storeEnter` and `memoryRecall`. Each notes what it was asked and calls the original. The game is compiled with `-fno-inline-functions`, so that none of them is built into its callers. The key itself is taken in `curses.cpp`.
- **`port/keep.cpp`** writes the game to its save file while it goes on (below).

### What the game can ask

| Kind | When | Answered with |
|---|---|---|
| `command` | The player's turn on the map | the key of a command |
| `create` | Race, sex, the dice, class, and the finished character | the letter; Escape keeps the dice, Space rolls again |
| `more` | "-more-", and lists that wait for a key | Space |
| `yesno` | A question; with `abort` a third answer (Escape) | `y`, `n` |
| `text` | A name, an inscription, how long to rest, a file's name; at the tomb, a file for the character | text and Return |
| `haggle` | An offer, with what is asked, what was offered last and what Return alone adds | a number and Return |
| `item`, `gear`, `notice` | "Which one?" out of the pack or what is worn; the lists of both with their own keys; a line about them that wants to be seen | the letter; `/` for the other list |
| `spell`, `learn`, `book` | Casting, learning, reading in a book | the letter |
| `store`, `ware` | At a shop's counter; which ware | the shop's keys; the letter |
| `direction`, `ring` | Which direction, which hand | a direction; `l`, `r` |
| `look`, `recall`, `map`, `messages`, `file`, `splash`, `crown` | Something to read | Space or Escape |
| `symbol`, `count`, `key`, `options` | A sign to explain, a number before a command, any other key | a key |
| `character`, `record`, `scores` | The character's page, at the end too; the scores | Escape |

An answer carries the number of the wait it is for, and is dropped if the game has moved on. `tests/conformance/questions.mjs` goes through the source for places where the game takes a key and stops the test if there is a new one.

## What differs from the desktop game

- **Nothing in the rules, the texts or the dice.** Upstream's program, natively built, gives the same game for the same seed and keys (`replay.mjs`). The seed is the clock's, as in the original.
- **Haggling is as in the original.** There is no option to turn it off: that came with later descendants. The page only makes it short: [mobile-play.md](../../docs/design/mobile-play.md#umoria).
- **"Drop all …?" has its own words in the dialog**, because the game puts a full stop in the middle of the name: [patches/README.md](patches/README.md).
- **Colours** are the page's, by what a letter stands for, on phones; a desktop shows one colour as the original. The setting *Colours* changes either.
- **-more- goes on by itself on phones**, with all messages of the turn in the status band. The setting *More* changes that.
- **The table of scores is empty.** Upstream's file has an entry of a developer's test in it, and `src/scores.cpp` says that a new one is an empty file.
- **Walking to a square** is the page's: ordinary steps, one after the other, over the squares the player knows.
- The program's options are not offered: `-n` (a new game although there is a save), `-s` (a seed), `-d` (the scores alone), `-w` (a wizard from the start), `-v`. The page starts the game with a new or a kept character; the scores are in the list of commands.

## Saves

Umoria has one save file, `game.sav`. Here each character has one, `<name>.sav`, in the same format; the start screen lists them.

- **The game in progress.** iOS ends a page without a word, so the game is written to its save file every time it waits for a command or at the counter of a shop, by the code upstream uses for "save and quit" (`port/keep.cpp`). Then what that code changes is put back: searching, the weight's effect on speed, the monsters' place in the list, the dice. A game with it and one without are the same (`replay.mjs`). It takes less than a millisecond and about 10 KB. The browser's storage gets it when the player pauses for 0.7 seconds, at the latest 2 seconds after the first command that is not stored, and at once for a new character, when the page is hidden, when the character dies, and at the end.
- **What a closed page costs:** what was done in the last 0.7 seconds, or in the last 2 seconds of playing without a pause, and that only if the browser ends the page without hiding it first. In 160 pages closed at a moment picked by chance, in the middle of 40 commands a second (by hand, Chromium and WebKit), no game was lost. The next time the character is on the map again without a key. Searching is off then, as after a save in the original, and the game begins a turn when it loads, which burns one turn of light. After more than a day the shops have changed some of their wares, as in the original.
- **Leaving** through the page keeps the game as well; the start screen then offers it, next to other characters. **`^X`** saves, shows the scores and goes to the start screen, as the original.
- **Death is final.** Somebody who has been killed is kept as killed: the page that comes back shows the tomb, and the score is counted once. Only then does the game write its last file, from which the next new character takes what was learnt about monsters (upstream's "monster memory"). There is one of those: `monster memory.sav`.
- **A game that does not open** is not opened by itself a second time: the start screen offers it, so that a broken file cannot lock the player out.
- **If the browser refuses to store** (full, or private mode), a line over the map says "The game is not being stored" and why; the game goes on.
- **If the engine stops with an error**, the page says so and nothing more is stored; what was kept before is still there.

**Export and import** hold the save files, the scores and the files the player let the game write (the character's page). A desktop's `game.sav` can be imported and becomes the character who is in it; to go the other way, rename the file to `game.sav`. A character never replaces another. The tests exchange saves with the native build of the same source, not with upstream's own downloads.

## The page

| File | What it does |
|---|---|
| `adapter/worker.ts` | Runs the engine, one for each game: keys, storing, import and export |
| `adapter/files.ts`, `store.ts` | Characters and files, the beginning of a save file; IndexedDB |
| `adapter/view.ts` | The map: the original screen on a desktop, the level around the character on a phone |
| `adapter/travel.ts` | The way to a square, and what can be hit from here |
| `adapter/band.ts` | The status band on a phone, and the notice that the game is not stored |
| `adapter/dock.ts` | Which buttons a moment gets, and which one leads |
| `adapter/sheets.ts` | The dialogs: every list, question, text, shop and the character |
| `adapter/haggle.ts` | Offers for a bargain |
| `adapter/items.ts` | What can be done with a thing, and the keys of it |
| `adapter/input.ts` | Both key sets, the table of commands, plans of several keys |
| `adapter/text.ts` | The game's texts for the page |
| `adapter/ask.ts`, `protocol.ts` | The types of what the game says, and of what the page and the worker say to each other |
| `adapter/index.ts` | The adapter: start, controls, taps, dialogs, export and import |

**Both key sets.** `=` has the option "Rogue like commands", and the engine says which set is on. Buttons, dialogs and the list of commands send and show the keys of that set.

**A button can be several keys** (a *plan*): the key of the command, then the letter of the thing, then the direction. Each step is only sent for the kind of question it was made for; if the game asks something else, the plan ends and the player sees the question.

## Tests

`pnpm test:engine:umoria` (after `pnpm build:umoria`):

1. **Upstream drift** (`upstream-drift.mjs`): the 26 files the port reads from or stands in for are as they were when it was written. After an update it names those to look at again; `--update` accepts them.
2. **Known questions** (`questions.mjs`), see above.
3. **Key coverage** (`key-coverage.ts`): every command of `game_run.cpp`, the wizard's too, has a command here that sends its key in both sets; the names, categories, races, classes, shops and breaths the page knows are what the source says.
4. **Native against WebAssembly** (`replay.mjs`): scripts of the town, every question, and going on; and 18 games played by chance (`random.mjs`) with up to 3000 answers each, 13 of which end in death. Every question, message, number, level and screen has to be equal.
   - **Saved games** go on in the other build, and a game that was only kept goes on.
   - **Keeping** changes nothing.
   - **The Balrog** is slain by a wizard, who is crowned; a page that ends at the crown or at the tomb comes back to it.

Unit tests are in `tests/*.test.ts`: keys, walks, aiming, haggling, things, texts, dialogs, dock and files. Browser tests are in `e2e/umoria.spec.ts` (a new character, a walk, save and quit, reload and continue; a page closed in the middle of a level, again and again; a game that did not open; both key sets and the mouse; a shop and a bargain with the keyboard; another browser; a full disk; an error in the engine) and `e2e/umoria.mobile.spec.ts` (creation, the town, walking, looking and the pack by taps; a shop and a bargain in a few taps; every page of the menus; a fight to the death and a new game; hidden and closed; the menus as the game draws them); `e2e/landscape.mobile.spec.ts`, `e2e/leave.spec.ts` and `e2e/late-game.mobile.spec.ts` have it too. All of these have also passed once in Playwright's WebKit on Linux, which CI does not run.
