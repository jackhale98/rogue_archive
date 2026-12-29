# IVAN patches

The port has its own files for the window, keys and (silent) sound in place of SDL and upstream's `audio/` (`port/platform.cpp`, `port/sound.cpp`), and puts functions of its own in front of a few of the game's when it links (`IVAN_WRAPPED` in `scripts/sources.sh`, `port/ask.cpp`). Upstream's source is otherwise compiled as it is, with these patches:

## 0001-autoexplore-level-edge

- **Why:** exploring (`g`, `x`) looks at the squares around those it can reach without checking that they are on the map (`autoexplore::Handle`, `Main/Source/actions.cpp`). Where a level has no wall around it, as in New Attnam, the first village, it reads outside the map and crashes: valgrind reports "Invalid read of size 8" at `level.h:172` and then a segmentation fault, in the native build as well. Master (4205f494) still has it.
- **What:** one line that skips squares outside the map.
- **Gameplay:** none. Where the game did not crash, the walk is the same.
- **Test:** `tests/conformance/scripts/explore.txt` explores in the village; without the patch both builds crash.
- **Upstream:** not reported from here (no AI-written submissions). It can go once upstream has a check of its own.

## 0002-item-page-on-the-world-map

- **Why:** an item's page (`i`, then the item) offers what can be done with it. On the world map it does two things there that only work on a level (`commandsystem::ShowInventory`, `Main/Source/command.cpp`). It asks the square under the character for an altar, but a square of the world map is a smaller object without one: the pointer is read from the memory of the next square. In a 64-bit build that is usually empty; in WebAssembly it is something else, and opening the scroll every new character carries stopped the game on its first turn. And it offers to throw, zap and read, which the game's own table of commands does not allow on the world map: throwing from there crashes the native build. Master (4205f494) still has both.
- **What:** the altar is only looked for on a level, as the commands for eating and drinking in the same file already do; and the page offers what the table of commands allows on the world map.
- **Gameplay:** on the world map an item can no longer be thrown, zapped, read or inscribed through its page, just as `t`, `z`, `r` and `G` refuse there. Reading and inscribing could work by luck before.
- **Test:** `tests/conformance/scripts/worldmap.txt` opens the scroll on the world map, and `replay.mjs` checks what its page offers. What the altar check does without the patch depends on what lies in memory: it stopped five of the first eight games played by chance (`tests/conformance/random.mjs`) in WebAssembly, and did nothing in others.
- **Upstream:** not reported from here.

## 0003-walk-that-ends-itself

- **Why:** when walking on (`g`, then a direction or a place), a step can end the walk, for example when the character faints. The game then deletes the walk (`action::Terminate`), but goes on using it in two places: `character::GoOn` (`Main/Source/char.cpp`) and `go::Handle` (`Main/Source/actions.cpp`), which only looks whether the character does anything at all, and an unconscious one does. AddressSanitizer reports "heap-use-after-free" for the first. Both crashed the native and the WebAssembly build. Master (4205f494) still has both.
- **What:** after the step, go on only if what the character is doing is still a walk. It asks for the kind of action and does not compare addresses, because the new action can lie where the walk was.
- **Gameplay:** none. The walk had ended.
- **Test:** the games played by chance (`tests/conformance/random.mjs`) walk like this all the time; seeds 9 and 36 crashed without the patch and are among the games of `replay.mjs`.
- **Upstream:** not reported from here.

## 0004-map-note-line-at-the-edge

- **Why:** on the map screen (`m`), a line goes from each map note to its square. The one under the mouse is drawn wide, by repeating it one pixel to each side, but `game::DrawMapNotesOverlay` (`Main/Source/game.cpp`) only checks the ends of the line itself. With an end in the top row, the copy above it is written outside the picture, into the table that says where its rows are, and the game crashes the next time it draws. Found with a watchpoint in the native build, at the same keys. Master (4205f494) still has it.
- **What:** draw the line thin where there is no room for the wide one. An end one row or column past the picture no longer counts as inside.
- **Gameplay:** none; the look of one line at the edge.
- **Test:** the games played by chance write map notes; seed 34 crashed without the patch and is among the games of `replay.mjs`.
- **Upstream:** not reported from here.

The next three are upstream's own crash fixes, made after 0.60 and taken over unchanged. They go away with the next version of the game.

## 0005-crafting-a-banana

- **Why:** trying to craft (`f`) a banana crashed the game: emptying it peeled it, which destroyed the item the message was about.
- **What:** upstream commit `4025db86` ([#695](https://github.com/Attnam/ivan/pull/695)), unchanged.
- **Gameplay:** none; the game now says that you never learned how to cook, as it meant to.
- **Test:** upstream's; not reproduced here.

## 0006-the-same-craft-put-off-twice

- **Why:** putting off a piece of craft work with the same recipe, tool and place as one already put off ended the game with an error ("this crafting was already suspended").
- **What:** upstream commit `714c1821` ([#696](https://github.com/Attnam/ivan/pull/696)), unchanged: the newer one takes the older one's place.
- **Gameplay:** none beyond that.
- **Test:** upstream's; not reproduced here.

## 0007-long-error-message

- **Why:** the function that reports a fatal error could write past the end of its own buffer when the text was long.
- **What:** upstream commit `889df9e8` ([#697](https://github.com/Attnam/ivan/pull/697)), unchanged.
- **Gameplay:** none.
- **Test:** upstream's; not reproduced here.

If another patch is added:

- Name it `NNNN-short-description.patch` (applied in order by `scripts/sources.sh`).
- Add a section here: why it exists, whether it touches gameplay (it must not), the test demonstrating the need, and any upstream issue or pull request that could remove it.
- Keep platform changes separate from anything else.
