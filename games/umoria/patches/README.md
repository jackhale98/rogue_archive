# Umoria patches

There are none. The port has a small curses of its own (`port/ncurses.h`, `port/curses.cpp`) in place of the library, and puts functions of its own in front of some of the game's when it links (`UMORIA_WRAPPED` in `scripts/sources.sh`, `port/ask.cpp`). Upstream's source is compiled as it is.

What was looked at and left alone:

- **Upstream's `master` after v5.7.15** (up to `3bf8abc4`): a crash at the start with newer versions of Clang (`d073e8f`) does not happen in this build, which the engine tests start hundreds of times; a build fix for `fd_set` (`3360661`) concerns code the port replaces. The other changes are to texts and to rules (the order of the character backgrounds, the skill for picking locks), and a pinned release keeps its own.
- **Found by running the native build with AddressSanitizer** over 32 games played by chance: the wizard's command to make an object from its numbers (`@`) writes eight bytes into a four-byte number on 64-bit systems. In WebAssembly a `long` has four bytes, so nothing is overwritten. A line of a character's history that is exactly 60 characters long loses the zero at its end; the port reads no more than 60. A pointer to one element before a list is made, but not read, for characters without spells.

- **"Drop all 3 Dag.ers?"** The question for a pile (`executeDropItemCommand` in `src/ui_inventory.cpp`) puts a full stop into the middle of the name: the place is counted in the name and used in the whole line. It is only text and stays; the page's dialog asks "Drop all of them?" with the name above it.

- **"Continuing with inventory command?" and No.** The game asks this when something moved in view while a thing was put on or taken off from its lists. No (or Escape) does not leave the lists: `requestAndShowInventoryScreen` in `src/ui_inventory.cpp` returns, and the command it was called for goes on and asks "which one?" again; a second Escape leaves. It stays as it is. The page's dialogs leave the lists before a command, so it is only seen on the original screen.

A patch added here has a paragraph like those in [IVAN's list](../../ivan/patches/README.md): why, what, what it means for the game, the test, and whether upstream has it.
