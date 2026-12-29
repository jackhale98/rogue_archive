# IVAN patches

**None.** The port compiles the pinned upstream source unmodified. It has its own files for the window, keys and (silent) sound in place of SDL and upstream's `audio/` (`port/platform.cpp`, `port/sound.cpp`), and puts functions of its own in front of a few of the game's when it links (`IVAN_WRAPPED` in `scripts/sources.sh`, `port/ask.cpp`).

Three crash fixes that upstream made after 0.60 are candidates; see [docs/games/ivan-feasibility.md](../../../docs/games/ivan-feasibility.md).

If a patch is added:

- Name it `NNNN-short-description.patch` (applied in order by `scripts/sources.sh`).
- Add a section here: why it exists, whether it touches gameplay (it must not), the test demonstrating the need, and any upstream issue or pull request that could remove it.
- Keep platform changes separate from anything else.
