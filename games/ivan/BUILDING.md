# Building the IVAN runtime

```sh
pnpm build:ivan          # = games/ivan/scripts/build.sh
pnpm test:engine:ivan    # after a build: known questions, key coverage, drift, native vs WebAssembly
pnpm stage:runtimes      # copy into apps/web/public/runtime/ivan/<buildId>/
pnpm dev                 # or: pnpm build && pnpm preview; the game is at #/play/ivan
```

## What the script does

1. Installs and activates the **pinned** Emscripten SDK (`tools/toolchain.env`) in `~/.cache/rogue-archive/emsdk`, shared with the other games.
2. Clones upstream at the commit in `upstream.env`, without its sounds, music, and the code that plays MIDI files or enlarges pictures ([LICENSES.md](LICENSES.md)), and zlib, libpng and PCRE2 at theirs. **Fails if a commit is not the pinned one.** Applies `patches/*.patch` ([patches/README.md](patches/README.md)).
3. Compiles the sources upstream's `CMakeLists.txt` files list, with the port's own window, input and silent sound (`scripts/sources.sh`). SDL is not linked.
4. Packs `Script/` and `Graphics/` into `ivan-data.data` and links a Web Worker module: Asyncify, 32 MiB of memory that can grow, no `eval`.
5. Copies the licence texts and writes `dist/runtime-manifest.json`.

Needed: `git`, `python3`, `node` ≥ 22. The engine tests also need a host Clang with libc++ (`clang`, `lld`, `libc++-dev`, `libc++abi-dev`).

`RA_JOBS` limits how many files are compiled at once. `RA_KEEP_OBJECTS=1` compiles only what changed, for work on the port; after a change to a patch leave it out, because the game includes many of its source files in others. With the sources in the cache a build takes 1 to 1.5 minutes with three jobs, the engine tests about 2 minutes more once their own objects are there.

### Flags that matter

- **`-fno-strict-aliasing`**: the game reads a pointer to one class as a pointer to another. The pinned Clang takes that as proof that two pieces of memory are unrelated; without the flag every death on a level put the corpse nowhere and broke the memory. Older compilers, such as the one of the native build, do not.
- **`-sEXCEPTION_CATCHING_ALLOWED`** names the four functions that catch exceptions; elsewhere one passes without cleaning up. The build stops if the source has another `catch`. Catching everywhere behaves the same in the tests and makes the module a quarter larger.
- **`-DSAVE_COMPATIBILITY=1`** (upstream's own switch) writes 64-bit numbers, so saved games can be exchanged with 64-bit desktop builds.
- **`-lc++-noexcept`** for the C++ library's streams: the game writes its files a byte at a time, and saving a level took 2.2 seconds instead of 0.7.

## Output

| File | Size | With gzip | Contents |
|---|---|---|---|
| `ivan.wasm` | 4.58 MB | 1.22 MB | The game, zlib, libpng, PCRE2 and the port |
| `ivan.mjs` | 84 KB | 23 KB | Emscripten's glue |
| `ivan-data.data` | 3.36 MB | 0.88 MB | The game's scripts and graphics |
| `licenses/` | 40 KB | | GPL-2.0, upstream's `LICENSING`, FastNoise, fantasyname, zlib, libpng, PCRE2 |

**Memory**, measured on a phone-sized page (393×740, 3 pixels per point) of the production build (headless, `VmRSS` of the page's process from Linux's `/proc`, which runs the worker too), over 400 steps in the first village:

| | Library page | Main menu | In the village | While playing (peak) | A step: median, and 95% of them within |
|---|---|---|---|---|---|
| Chromium | 137 MB | 295 MB | 343 MB | 371–403 MB | 28–34 ms, 33–56 ms |
| WebKit (WPE) | 391 MB | 611 MB | 672 MB | 761–788 MB | 36–38 ms, 58–91 ms |

The ranges are several runs on a machine that did other work as well. The engine's own memory is 66 MB with the large window phones get (1152×1200 pixels), 38 MB with the game's own 800×600; WebKit then peaks at 707–718 MB. The large one stays, because the small one shows (black strips on an upright page, a map that jumps). WebKit for Linux is Safari's engine but not iOS; an iPhone has not been measured. For comparison, in the same WebKit Infra Arcana peaks at 611 MB and Cataclysm, which runs on an iPhone 15 Pro, at about 1,100 MB. Measured again with the finished phone interface (the bag opened now and then, 150 to 400 steps): Chromium 376 MB at its peak, WebKit 806–840 MB.

A game in progress takes about 0.5 MB of the browser's storage in its first village, compressed.

## Updating upstream

1. Try the newer tag: `ROGUE_ARCHIVE_UPSTREAM_REF=<tag> pnpm canary:ivan` (or `latest-release`, or `master`; `.github/workflows/upstream-canary.yml` does both every week). A canary build leaves out patches that upstream already has.
2. Set the tag, commit and version in `upstream.env`. See which patches upstream has made unnecessary.
3. Run the engine tests and the browser tests. `questions.mjs` names places where the new version takes a key that the port does not know; `key-coverage.ts` names commands, options and list titles that are new or gone; `upstream-drift.mjs` names the files to read again (`--update` when that is done); `native.sh` stops if a line changed that it calculates in 32 bits.
4. Check `LICENSES.md` against upstream's `LICENSING` and new files.
5. Upstream numbers its save format (`SAVE_FILE_VERSION`). The game refuses a save with another number, unless its option "Import old savegames" is on; then it reads older ones as far as it knows how. Before an update, try that with a save of the version the site has.
6. Update the version in `games/catalog.json` and the documents.

## Reproducibility

- The checkouts are verified by commit.
- Two builds from clean object directories, in different places, give the same `buildId` (checked locally).
