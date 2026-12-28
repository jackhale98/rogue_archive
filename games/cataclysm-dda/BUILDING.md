# Building Cataclysm: DDA for Rogue Archive

```sh
pnpm build:cataclysm-dda        # games/cataclysm-dda/scripts/build.sh → games/cataclysm-dda/dist
pnpm test:engine:cataclysm-dda  # games/cataclysm-dda/scripts/test-engine.sh
pnpm stage:runtimes             # copy into apps/web/public/runtime/cataclysm-dda/<buildId>/
```

**Time.** The first build compiles about 430 large C++ files with upstream's Makefile: about 45 minutes on four cores (each job takes up to about 1.5 GB). The link (`-O1`) and the separate `wasm-opt -O2` step then take about 5 minutes. Later builds recompile only what changed (upstream's Makefile tracks dependencies; the objects live in `~/.cache/rogue-archive/cataclysm-dda/obj-<commit>-<compiler>`, outside the source tree, keyed on the compiler wrapper because make does not track flags), then relink and optimise. The patched source is stamped, so an unchanged patch set does not touch the files again. The optimised module is kept next to the objects, keyed on the linked module and the `wasm-opt` flags: a change that leaves the module alone (the glue, the data) skips the optimisation. `ROGUE_ARCHIVE_JOBS` sets the number of parallel compile jobs (default: all cores).

## What the script does

1. Installs/activates the **pinned** Emscripten SDK (`tools/toolchain.env`) in `~/.cache/rogue-archive/emsdk`, and supplies the Emscripten ports upstream's build uses (`scripts/ports.sh`: SDL2, SDL2_image, SDL2_ttf, FreeType and zlib from git at the tags the pinned Emscripten's recipes name; libpng and HarfBuzz downloaded by Emscripten itself, sha512-checked).
2. Fetches the pinned upstream commit (`upstream.env`) as a sparse, blob-less checkout (without `lang/`, `doc/`, `data/screenshots/`: about 320 MB instead of 1.3 GB) and **fails if it is not at that commit**; fetches the release tag (upstream's Makefile names the build after it); resets tracked files and applies `patches/*.patch` ("Memory" below), once.
3. Runs upstream's Makefile as upstream's `build-scripts/build-emscripten.sh` does (`make NATIVE=emscripten BACKTRACE=0 TILES=1 TESTS=0 RUNTESTS=0 RELEASE=1 LINTJSON=0`), with objects outside the tree, `scripts/emcc-compile.sh` as the compiler (`-DEMSCRIPTEN -Wno-error`, WebAssembly exceptions; see `PORTING.md`) and `scripts/emcc-link.sh` as the linker (`em++`, JSPI, plus the port's additions).
4. Compiles `port/*.cpp` with the flags upstream's Makefile prints (`scripts/print.mk`).
5. Assembles the game data as upstream's `build-scripts/prepare-web.sh` does (same directories; obsolete mods and `MA` dropped by `scripts/drop-obsolete-mods.mjs`, which reads each `modinfo.json` as upstream's `jq` filter does), with the two shipped tilesets and the files at the top of `gfx/`, and packs it with Emscripten's file packager (`--lz4`).
6. Links (upstream's link command and flags, then the port's: its objects, the link-time wrappers, the data loader as `--pre-js`, an ES module factory, the exports, `-O1` with function names, `-sDYNAMIC_EXECUTION=0`, the memory settings in "Memory"), optimises the module with `wasm-opt -O2` (static constructors not inlined; names dropped), gzips the data package, copies the licences and writes `dist/runtime-manifest.json`.

Requirements: `git`, `make`, `python3`, `node` ≥ 22, `gzip`; about 6 GB of free memory. No native compiler is needed.

## Runtime files

| File | Size | Compressed |
|---|---|---|
| `cataclysm-tiles.wasm` | 28.0 MB | 8.9 MB gzip -9 |
| `cataclysm-tiles.mjs` (glue and data loader, with the package's file list) | 1.7 MB | 0.42 MB gzip |
| `cataclysm-data.data.gzip` (the LZ4 data package, gzipped) | 26.9 MB (42.4 MB LZ4 package of 85 MB of files: 5,728 files) | sent as is |
| `licenses/` | < 0.1 MB | |

Later visits use the browser cache (runtime files are content-addressed). The Asyncify build's module was 78 MB (26 MB gzip).

## Load time (measured)

Headless browsers on a four-core Linux container, served locally by `vite preview` (download time not included): page open to the main menu about 4 s; Play Now! to the map 16 s in Text and 30 s in Tiles (Playwright's WebKit), 35 s in Text (Chromium, with other work running).

## Memory

The game must fit in what a phone gives one page. An iPhone 15 Pro closed the first build's page while the world was made. Measured in Playwright's WebKit for Linux (JavaScriptCore, Safari's engine; WebGL is drawn in software inside the web process there, so textures count) at an iPhone's screen size: the web process's anonymous memory, highest in each phase, MB. An empty page is about 220.

| Phase | Asyncify build, Tiles | This build, Tiles | Asyncify build, Text | This build, Text |
|---|---|---|---|---|
| Main menu | | 654 | | 656 |
| Play Now! to the map, and a few turns | **2,100** | **1,101** | **1,883** | **1,067** |
| Linear memory | 640 | 448 | 576 | 384 |

What changed, the largest first (the reasons are in `PORTING.md`, "Memory"):

1. **JSPI and WebAssembly exceptions** instead of Asyncify and JavaScript exceptions: the module went from 78 to 28 MB, and the engine's own copies, metadata and compiled code with it. Text peak 1,883 → 1,248, Tiles 2,100 → 1,770.
2. **Tile textures on demand** (`patches/0003`): the default tileset is 91 MB of pixels, and upstream makes five colour variants of all of it when it loads. The port keeps the sheets compressed and makes a piece of a variant when something on the screen needs it.
3. **Map generators set up when used** (`patches/0001`): upstream expands every one of them when the data loads, about 160 MB for places most games never see.
4. **No cache of parsed JSON on disk** (`patches/0002`): on the web that "disk" is memory.
5. Before that, with the Asyncify build: static constructors out of line (Chromium's compiler needed 3 GB for the one function they had become), no second copies of the downloads, the WebGL renderer instead of upstream's software one, and smaller steps of memory growth.

`tests/memory-profile.mjs` measures phase by phase in Chromium or WebKit (`RA_BROWSER=webkit`): the page's process from Linux's `/proc`, the linear memory's size, the JavaScript heap, the GPU process.

These are not a phone's numbers. This build has not been run on an iPhone yet.

## Reproducibility

The `buildId` is a hash of every output file. Inputs are pinned: upstream commit, Emscripten version, the ports' tags (checked against the Emscripten recipes) and archives (sha512). The file packager sorts files by path. A second run of the build has been compared for earlier builds (the same `buildId`), not for this one; a build on another machine (CI) has not been compared.
