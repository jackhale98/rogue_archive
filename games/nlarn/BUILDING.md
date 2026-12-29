# Building the NLarn runtime

```sh
pnpm build:nlarn          # = games/nlarn/scripts/build.sh
pnpm test:engine:nlarn    # after a build: known questions, key coverage, drift, the levels, native vs WebAssembly
pnpm stage:runtimes       # copy into apps/web/public/runtime/nlarn/<buildId>/
pnpm dev                  # or: pnpm build && pnpm preview; the game is at #/play/nlarn
```

## What the script does

1. Installs and activates the **pinned** Emscripten SDK (`tools/toolchain.env`) in `~/.cache/rogue-archive/emsdk`, shared with the other games.
2. Clones NLarn and GLib at the commits in `upstream.env`. **Fails if a commit is not the pinned one.**
3. Puts the port's own texts, tables and two functions in (`data/own-text`, `tools/own-text.mjs`) and applies `patches/*.patch` ([patches/README.md](patches/README.md)). Each text names the one it replaces: if upstream has another one there, the build stops.
4. Compiles the 33 files of GLib (`scripts/glib.sh`), the game and the port, with the port's own terminal in place of ncurses and its functions in front of some of the game's (`scripts/sources.sh`).
5. Packs the help, the town's map and the port's levels, rumours and introduction into `nlarn-data.data`, and links a Web Worker module: Asyncify, 32 MiB of memory that can grow, no `eval`. A function with only one caller is taken into it only when it is small (`--one-caller-inline-max-function-size`): what WebKit needs to compile the largest function decides how much memory the page needs at most (725–731 MB without it).
6. Copies the licence texts and writes `dist/runtime-manifest.json`.

Needed: `git`, `python3`, `node` ≥ 22. The engine tests also need a host Clang with GLib and zlib (`clang`, `lld`, `libglib2.0-dev`, `zlib1g-dev`).

`RA_JOBS` limits how many files are compiled at once. A build takes about 30 seconds with two jobs and an empty cache (the SDK is not counted), the engine tests three to four minutes.

**The levels** in `data/mazes` are written by `node games/nlarn/tools/mazes.mjs` from a fixed seed; a unit test compares the file with what the generator makes, and checks the rules of `lib/maze_doc.txt`.

**With the sanitizers:** `NLARN_NATIVE_FLAGS="-fsanitize=address,undefined" bash games/nlarn/tests/conformance/native.sh` prints the path of a native build to run `replay.mjs` with. That is how the seven corrections were found. (AddressSanitizer wants `detect_leaks=0`: the game leaves some memory to the system.)

## Output

| File | Size | With gzip | Contents |
|---|---|---|---|
| `nlarn.wasm` | 1218 KB | 499 KB | The game, GLib and the port |
| `nlarn.mjs` | 74 KB | 20 KB | Emscripten's glue |
| `nlarn-data.data` | 71 KB | 21 KB | Help, maps, rumours, introduction, licence |
| `licenses/` | 60 KB | | GPL-3.0, GLib's LGPL-2.1, cJSON's MIT |

**Memory and time**, measured on a phone-sized page (393×740, 3 pixels per point) of the production build (headless, `VmRSS` of the page's process from Linux's `/proc`, which runs the worker too), over 250 steps in the town and 250 in the caverns:

| | Library | Start screen | Most while playing | From a key to the next question |
|---|---|---|---|---|
| Chromium | 139–143 MB | 185–189 MB | 238–250 MB | 4 ms (95 of 100 within 10 ms) |
| WebKit | 393–398 MB | 465–468 MB | 611–632 MB | 7–8 ms (95 of 100 within 15 ms) |

WebKit's numbers are those of its Linux build. A phone was not measured.

A game in progress takes about 30 KB of the browser's storage.

## Updating upstream

1. Try the newer tag: `ROGUE_ARCHIVE_UPSTREAM_REF=<tag> pnpm canary:nlarn` (or `latest-release`, or `master`; `.github/workflows/upstream-canary.yml` does both every week). There, a text that upstream has changed is only a note, and a patch that upstream has already is left out; one that does not fit stops the build. In December 2026 the newest release and `master` are both the pinned commit, so the run passes, but nothing newer could be tried yet.
2. Set the tag, commit and version in `upstream.env`.
3. **Compare new texts, levels and rumours with the original Larn's** as [the feasibility report](../../docs/games/nlarn-feasibility.md#what-comes-from-the-original-larn) describes, and renew `data/own-text`. The build does not take upstream's levels, rumours or introduction by itself.
4. Run the engine tests and the browser tests. `questions.mjs` names places where the new version takes a key that the port does not know, `key-coverage.ts` commands and names that are new or gone, `upstream-drift.mjs` the files to read again (`--update` when that is done).
5. Check `LICENSES.md` against upstream's `LICENSE`, `debian/copyright` and new files.
6. The save file has a version (`SAVEFILE_VERSION`), and the game takes no other. If it is another one, players have to be told before the update that their games in progress will not open, or the older engine has to stay for them.
7. Update the version in `games/catalog.json` and the documents.

## Reproducibility

- Both checkouts are verified by commit.
- Two builds, one of them with an empty cache in another directory, give the same `buildId` (checked locally, on one machine).
