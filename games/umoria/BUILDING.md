# Building the Umoria runtime

```sh
pnpm build:umoria          # = games/umoria/scripts/build.sh
pnpm test:engine:umoria    # after a build: known questions, key coverage, drift, native vs WebAssembly
pnpm stage:runtimes        # copy into apps/web/public/runtime/umoria/<buildId>/
pnpm dev                   # or: pnpm build && pnpm preview; the game is at #/play/umoria
```

## What the script does

1. Installs and activates the **pinned** Emscripten SDK (`tools/toolchain.env`) in `~/.cache/rogue-archive/emsdk`, shared with the other games.
2. Clones upstream at the commit in `upstream.env`. **Fails if the commit is not the pinned one.** Applies `patches/*.patch`, of which there are none ([patches/README.md](patches/README.md)).
3. Compiles the sources upstream's `CMakeLists.txt` lists, with the port's own terminal in place of ncurses and its functions in front of some of the game's (`scripts/sources.sh`). `game_save.cpp` is compiled inside `port/keep.cpp`, which calls a function that file keeps to itself.
4. Puts the game's texts, with the version and the release's date filled in as upstream's build does, and an empty table of scores into `umoria-data.data`, and links a Web Worker module: Asyncify, 16 MiB of memory that can grow, no `eval`.
5. Copies the licence texts and writes `dist/runtime-manifest.json`.

Needed: `git`, `python3`, `node` ≥ 22. The engine tests also need a host Clang with libc++ (`clang`, `lld`, `libc++-dev`, `libc++abi-dev`).

`RA_JOBS` limits how many files are compiled at once. With the source in the cache a build takes about 15 seconds with three jobs, the engine tests about 40.

## Output

| File | Size | With gzip | Contents |
|---|---|---|---|
| `umoria.wasm` | 760 KB | 259 KB | The game and the port |
| `umoria.mjs` | 72 KB | 20 KB | Emscripten's glue |
| `umoria-data.data` | 50 KB | 17 KB | The game's texts |
| `licenses/` | 38 KB | | GPL-3.0, upstream's `AUTHORS` |

**Memory and time**, measured on a phone-sized page (393×740, 3 pixels per point) of the production build (headless, `VmRSS` of the page's process from Linux's `/proc`, which runs the worker too), over 300 steps in the town with the bag opened now and then:

| | Library page | Start screen | While playing (peak) | From a key to the next question: median, and 95% of them within |
|---|---|---|---|---|
| Chromium | 140 MB | 198 MB | 247 MB | 4 ms, 9 ms |
| WebKit (WPE) | 377 MB | 455 MB | 632 MB | 7 ms, 12 ms |

The time includes writing the game to its save file. WebKit for Linux is Safari's engine but not iOS; an iPhone has not been measured.

A game in progress takes 5 to 11 KB of the browser's storage.

## Updating upstream

1. Try the newer tag: `ROGUE_ARCHIVE_UPSTREAM_REF=<tag> pnpm canary:umoria` (or `latest-release`, or `master`; `.github/workflows/upstream-canary.yml` does both every week). In December 2026 `master` built and played the same games as its native build; only the drift check and one line of the key coverage, which upstream writes in another way now, stopped it, as they should.
2. Set the tag, commit and version in `upstream.env`.
3. Run the engine tests and the browser tests. `questions.mjs` names places where the new version takes a key that the port does not know, `key-coverage.ts` commands and names that are new or gone, `upstream-drift.mjs` the files to read again (`--update` when that is done).
4. Check `LICENSES.md` against upstream's `LICENSE`, `AUTHORS` and new files.
5. The save file begins with the version. The game reads files of 5.2.2 and later up to its own version. `readSave` in `adapter/files.ts` reads the beginning of the file for the start screen: try it with a save of the version the site has.
6. Update the version in `games/catalog.json` and the documents.

## Reproducibility

- The checkout is verified by commit.
- Two builds from clean object directories give the same `buildId` (checked locally, on one machine).
