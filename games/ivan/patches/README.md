# IVAN patches

The port has its own files for the window, keys and (silent) sound in place of SDL and upstream's `audio/` (`port/platform.cpp`, `port/sound.cpp`), and puts functions of its own in front of a few of the game's when it links (`IVAN_WRAPPED` in `scripts/sources.sh`, `port/ask.cpp`). Upstream's source is otherwise compiled as it is, with these patches:

## 0001-autoexplore-level-edge

- **Why:** exploring (`g`, `x`) looks at the squares around those it can reach without checking that they are on the map (`autoexplore::Handle`, `Main/Source/actions.cpp`). Where a level has no wall around it, as in New Attnam, the first village, it reads outside the map and crashes: valgrind reports "Invalid read of size 8" at `level.h:172` and then a segmentation fault, in the native build as well. Master (4205f494) still has it.
- **What:** one line that skips squares outside the map.
- **Gameplay:** none. Where the game did not crash, the walk is the same.
- **Test:** `tests/conformance/scripts/explore.txt` explores in the village; without the patch both builds crash.
- **Upstream:** not reported from here (no AI-written submissions). It can go once upstream has a check of its own.

Three crash fixes that upstream itself made after 0.60 are candidates; see [docs/games/ivan-feasibility.md](../../../docs/games/ivan-feasibility.md).

If another patch is added:

- Name it `NNNN-short-description.patch` (applied in order by `scripts/sources.sh`).
- Add a section here: why it exists, whether it touches gameplay (it must not), the test demonstrating the need, and any upstream issue or pull request that could remove it.
- Keep platform changes separate from anything else.
