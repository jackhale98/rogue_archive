# NLarn patches

`scripts/sources.sh` applies these to the pinned upstream source, after the port's own texts (`data/own-text`, which are not corrections: see [LICENSES.md](../LICENSES.md)). All seven were found by the engine tests, which play games by chance in the native build with AddressSanitizer and UndefinedBehaviorSanitizer and compare them with the WebAssembly build. What only looks wrong on a desktop can end the game in a browser: WebAssembly stops at a call through a wrong pointer and at a read outside its memory.

Nothing has been sent upstream (see "Contribution policy" in [LICENSES.md](../LICENSES.md)).

| Patch | Why | What it means for the game |
|---|---|---|
| `0001-stop-running-into-people` | Running or travelling into one of the people in the town bumped into them again and again, each time for a turn, until they moved away or the 300 mobuls were over. | Running and travelling stop when the character is still where he was. |
| `0002-lists-without-items` | A list without any item read the first one all the same: the trading post when there is nothing to sell. The game crashed. | The list ends at once; the message before it is shown as ever. |
| `0003-running-at-the-edge` | Running beside the edge of the map looked for passages outside of it. | None: what lies outside is no passage. |
| `0004-title-without-a-level` | Somebody who loses the first level dies, and the memorial asked for the title of level 0, which there is none of. | The title of the first level is given. |
| `0005-forget-the-dead` | A monster that is killed stayed in the lists of monsters in view and of the monsters of others, and was read again after its memory was given back. | None: it is gone from the lists. |
| `0006-same-order-everywhere` | Monsters at the same distance came in the order of their places in the computer's memory. Which one is attacked or named first could differ from one start of the program to the next. | They come from top to bottom and from left to right. |
| `0007-items-that-go-meanwhile` | Putting on, taking off, reading, drinking, picking up, dropping and packing take a turn or more. In that time a dragon's fire can burn the thing, or a thief can take it; then the game went on with a thing that was gone. This also happened with the potion the game is about. | The action ends without an effect when the thing is not there any more. What was in a container that burns while it is open lies on the floor. |

A patch is the output of `git diff` in a checkout with the port's texts and the patches before it applied. The canary build skips one that is in the newer upstream already.

Tests: `tests/conformance/replay.mjs`. Its games by chance run into people and meet monsters that are killed; the game that is won with seed 2 stopped without `0007`. [BUILDING.md](../BUILDING.md) says how to run them with the sanitizers.
