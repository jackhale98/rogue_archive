# Building the Infra Arcana runtime

```sh
pnpm build:infra-arcana          # = games/infra-arcana/scripts/build.sh
pnpm test:engine:infra-arcana    # after a build: key coverage, drift, upstream's suite, native vs WebAssembly, resuming
pnpm stage:runtimes              # copy into apps/web/public/runtime/infra-arcana/<buildId>/
pnpm dev                         # or: pnpm build && pnpm preview
```

## What the script does

1. Installs and activates the **pinned** Emscripten SDK (`tools/toolchain.env`) in `~/.cache/rogue-archive/emsdk`, shared with the other games.
2. Clones upstream at the tag in `upstream.env`, without its sounds, fonts and logo, and **fails if the tag is not the pinned commit**. Applies `patches/*.patch` (none).
3. Compiles the sources upstream's `CMakeLists.txt` lists, without `io*.cpp` and `audio.cpp`, and the port's own (`scripts/sources.sh`).
4. Packs `data/` and `manual.txt` into `ia-data.data`, puts the map tiles into `tiles.png` (`scripts/tile-sheet.py`), and links a Web Worker module: Asyncify, 16 MiB of memory that can grow, no `eval`.
5. Copies the licence texts and writes `dist/runtime-manifest.json`.

Needed: `git`, `python3`, `node` ≥ 22. The engine tests also need a host Clang with libc++ (`clang`, `libc++-dev`, `libc++abi-dev`).

`RA_JOBS` limits how many files are compiled at once. `RA_KEEP_OBJECTS=1` compiles only what changed, for work on the port.

A first build takes about 2.5 minutes with two jobs, the engine tests about 7 minutes (2 once their objects are there, with `RA_KEEP_OBJECTS=1`).

## Output

| File | Size | With gzip | Contents |
|---|---|---|---|
| `infra-arcana.wasm` | 3.2 MB | 0.89 MB | The game and the port's display |
| `infra-arcana.mjs` | 75 KB | 21 KB | Emscripten's glue |
| `ia-data.data` | 430 KB | 45 KB | The game's texts, rooms, monsters and manual |
| `tiles.png` | 13 KB | 7 KB | The 249 map tiles; downloaded when Display is set to Tiles, or with the game for offline play |
| `licenses/` | 37 KB | | AGPL-3.0, tinyxml2, mINI, upstream's credits |

**Memory**, measured on a phone-sized page of the production build (headless, `VmRSS` of the page's process from Linux's `/proc`, which runs the worker too), over about 2000 commands at 40 a second:

| | Library page | Main menu | On the map | While playing (peak) |
|---|---|---|---|---|
| Chromium | 146 MB | 236 MB | 280 MB | 340 MB (373) |
| WebKit (WPE) | 393 MB | 511 MB | 545 MB | 600 MB (611) |

The engine's own memory stays at its first 16 MB; it uses about 3 MB of that. The rest is the page, the compiled module and the browser's garbage. WebKit for Linux is Safari's engine but not iOS; an iPhone has not been measured.

`--one-caller-inline-max-function-size=400` at the link keeps WebKit's peak at 611 MB. Without it, everything that sets up a new game was inlined into one function of 196 KB, and optimising it took WebKit to 813 MB for a moment. It costs 20 KB.

A level in progress takes 2.0 to 2.2 MB of the browser's storage, and the engine files kept with it 3.7 MB. As an exported file a level is about 450 KB.

## Updating upstream

1. Try the newer tag: `ROGUE_ARCHIVE_UPSTREAM_REF=<tag> pnpm canary:infra-arcana`.
2. Set the tag, commit and version in `upstream.env`. Read the files the drift test names, then record them again with `--update`.
3. Run the engine tests and the browser tests, and check `LICENSES.md` against upstream's licence files.
4. Update the version in `games/catalog.json` and the documents.

A level in progress goes on with the engine it was played with until the next main menu, whatever the site ships by then. Upstream's save on the stairs has no version number in it (`saving.cpp`), so before an update, check that a save of the old version loads in the new one.

## Reproducibility

- The checkout is verified by commit.
- `__DATE__`, which the game shows, is the date of the pinned commit (`SOURCE_DATE_EPOCH`).
- Two builds from a clean object directory give the same `buildId` (checked locally).
