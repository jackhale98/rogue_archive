# Porting playbook

How a game is ported to Rogue Archive, distilled from the Brogue CE port (`games/brogue-ce`), which is the reference implementation. [adding-a-game.md](adding-a-game.md) is the short procedure; this is the standard every port is held to and the reasoning behind it. When a section says "Brogue:", the named file is a working example to copy from.

Contents: [1. Package layout](#1-package-layout) · [2. Build](#2-build) · [3. Platform layer](#3-the-platform-layer-inside-the-engine) · [4. Adapter](#4-the-adapter-browser-side) · [5. Phones](#5-phones-the-standard-mobile-experience) · [6. Verification](#6-verification-ladder) · [7. Updates](#7-staying-current-with-upstream) · [8. Definition of done](#8-definition-of-done) · [9. Lessons learned](#9-lessons-learned)

---

## 1. Package layout

```
games/<id>/
  upstream.env              pinned repository, tag AND commit, version
  package.json              name @rogue-archive/game-<id>, license = the game's license
  scripts/
    upstream.sh             resolves the pin (or a canary ref) — copy from Brogue
    build.sh                reproducible WASM build → dist/ + runtime-manifest.json
    test-engine.sh          engine conformance (see §6)
  port/                     files added to the upstream build (platform layer)
  patches/                  NNNN-*.patch + README.md (aim for none)
  adapter/                  TypeScript: index.ts (GameAdapter), worker.ts, renderer, input, state…
  tests/                    unit tests; conformance/ scripts; recordings/ fixtures
  BUILDING.md  PORTING.md  LICENSES.md
docs/games/<id>-feasibility.md
```

Register the lazy import in `apps/web/src/app/adapters.ts` (the only shared-code change a game should need) and add the catalog entry in `games/catalog.json`.

## 2. Build

| Rule | Why | Brogue |
|---|---|---|
| Pin tag **and** commit; verify the commit after cloning | Tags can move; builds must be reproducible | `upstream.env`, `scripts/upstream.sh`, `build.sh` |
| Pin the toolchain in `tools/toolchain.env` | Same inputs → same bytes | Emscripten 6.0.13 |
| Read source lists / include paths from **upstream's own build system** | New upstream files (e.g. a vendored library) must not break the build | `build.sh` asks upstream's Makefile for `sources` and `cflags` |
| Prefer adding files over patching upstream | Patches rot; added files are reviewable | No patches; `port/rogue-archive-platform.c` |
| Write `runtime-manifest.json` with SHA-256 per file; `buildId` is a content hash | Clients verify before executing; deploy dirs are immutable | `tools/write-runtime-manifest.mjs` |
| Single-threaded WASM, no SharedArrayBuffer | GitHub Pages cannot send COOP/COEP headers | ADR 0004 |
| Link the same object files into a Node **test harness** | Conformance tests must exercise the code we ship | `harness-<commit>/brogue-node.cjs` |
| Check reproducibility: rebuild and compare `buildId` | Proves the build is deterministic | Identical locally and in CI |

## 3. The platform layer (inside the engine)

Most roguelikes already separate the game from its platform (Brogue: `struct brogueConsole`; NetHack: window ports; Angband: `term`; DCSS: its console/tiles front ends). Implement **that** interface in one added file.

- **Select it without patching** where possible (Brogue reuses the `BROGUE_WEB` branch of `main.c` with `-DwebConsole=rogueArchiveConsole`). Use **designated initializers** for interface structs so a reordered upstream struct fails to compile.
- **Blocking input → Asyncify.** The engine's own loop stays intact; waits yield to the worker's event loop (`EM_ASYNC_JS`, `emscripten_sleep`). Sleep until input arrives when nothing animates; keep upstream's cadence when it does.
- **Output:** send the whole screen buffer (cells: glyph/sprite, foreground, background) at each wait or pause; the browser renders it.
- **Read-only state snapshot** with every frame: whatever the UI needs that the screen doesn't express cleanly (HP, nutrition, depth, cursor, the kind of input being waited for). **Never write game state.** Brogue: `ST_*` in `port/rogue-archive-platform.c`, parsed in `adapter/state.ts`.
- **Message history** from the engine's own archive, not screen scraping. Brogue: `reportMessageArchive()` → worker reads the ring buffer → `adapter/messages.ts`.
- **Saves:** mount the save directory on IDBFS with `autoPersist`; expose a "flush" the host can call on page hide/exit (Brogue calls upstream's own `flushBufferToFile()` at an input wait).

## 4. The adapter (browser side)

Implement `GameAdapter` (`packages/game-api`). Feature checklist, with Brogue examples:

| Feature | Brogue |
|---|---|
| Worker hosting the engine; download → verify SHA-256 → instantiate from a blob URL (pass `locateFile`) | `adapter/worker.ts` |
| Renderer in the mount the shell gives you; WebGL2, whole-pixel cells; game's own glyphs/tiles | `adapter/renderer.ts`, `atlas.ts` |
| Keyboard mapping that mirrors upstream's native platform exactly | `adapter/input.ts` (`keyToBrogue` mirrors `sdl2-platform.c`) |
| `commands`: every command with its **original key** (shown on buttons) | `BROGUE_COMMANDS` |
| Context detection → `touch-layout` events (dock actions with long-press `alternates`, pad on/off) | `adapter/state.ts` (`detectContext`, `controlsFor`) |
| `setPresentation` → phone layout (§5) | `adapter/views.ts`, `hud.ts` |
| `message-log` events | `adapter/messages.ts` |
| `persist`, `exportSaves`/`importSaves` (and `replacesOnImport`, `false` when both files are kept), `nativeSaveExtensions` (raw files usable by the desktop game) | `adapter/index.ts`, `worker.ts` |
| `settings` descriptors (`lowMemory` on the one that saves memory), `resumeHint`, `exitPrompt`/`exitWith` (leaving: the game's own save and quit; `saved` when `persist` already keeps the game), `cycleView` (desktop zoom) | `adapter/index.ts` |
| Debug hook (`?debug` / dev only): screen text, context, views, cell↔client mapping | `debug` in `adapter/index.ts` |

Keep the shared platform game-agnostic: if you need something the contract lacks, extend `packages/game-api` (with docs in `docs/architecture/game-api.md`) rather than special-casing a game in `apps/web`.

## 5. Phones: the standard mobile experience

Decided with the project owner for Brogue and the default for every game (details: [docs/design/mobile-play.md](../design/mobile-play.md)):

1. **Compact mode** (shell): touch + shorter side < 600 px. The shell hides its header, floats its tools top-right, overlays the dock and pad, and calls `setPresentation({ compact, insets, topRightReserve })`. Desktop and tablets keep the original screen.
2. **Recompose the screen from the game's own cells**, don't redesign it:
   - main view (map) full-bleed at a readable size, pinch to resize, drag to look, camera on the player within the area not covered by controls;
   - status band (health etc. from the state snapshot) + latest messages;
   - text the game draws over the main view: **modal sheet** when an answer is needed (menus, yes/no; tap outside = cancel); otherwise (descriptions) read the text out of the cells into a **reader** with large, re-flowed text — opened directly on long-press, offered with a small chip when the game shows it by itself — and draw what was underneath on the main view (Brogue: `adapter/describe.ts`, `reader.ts`). Closing the reader must not send input to the game;
   - side panels (Brogue's sidebar) as a drawer.
3. **Controls:** context-aware **dock** (tap = main action, long-press fans related actions, slide-and-release to choose) and a floating **thumb pad** (press-and-slide, hold to repeat). Every control sends the game's original keys. Contexts at minimum: exploring, targeting, `--MORE--`-style acknowledgement, yes/no, menus/typing, busy (Stop). Modifiers the game uses (Shift, Ctrl) are **latching toggles** that apply to the next action only (Brogue: `#setStickyShift` in `adapter/index.ts`).
4. **Message log** from the engine's history.
5. Safe areas: apply `env(safe-area-inset-*)` **once** (the compact shell is edge-to-edge; controls inset themselves).

## 6. Verification ladder

Every port climbs all of these; each step catches what the previous can't.

| Level | What it proves | Brogue |
|---|---|---|
| Unit tests | Input mapping equals upstream's; layout/camera/context logic | `games/brogue-ce/tests/*.test.ts` |
| **Engine equivalence** | The WASM engine behaves like upstream's | Upstream's own regression data (`test/seed_catalogs`) regenerated exactly by the Node harness |
| **Save/replay equivalence** | Same inputs → same game; saves interchangeable with the desktop game | `tests/recordings/*` replayed by native and WASM builds, identical output to the end |
| **Interface completeness (source-driven)** | Every input upstream defines is reachable | `tests/conformance/key-coverage.ts` parses `Rogue.h` |
| **Upstream drift** | Nothing we copied or rely on changed | `tests/conformance/upstream-drift.ts` |
| End-to-end (Playwright, desktop + phone emulation) | Real games start, play, save, reload, load, export/import; touch contexts; log | `e2e/<game>.spec.ts`, `e2e/<game>.mobile.spec.ts` (e.g. `brogue`, `dcss`) |
| Late game | The buttons offered deep in a game, reached with its own debug mode; nothing gets stuck ([late-game testing](late-game-testing.md)) | `e2e/late-game.mobile.spec.ts` |
| Real devices | Comfort, performance, memory | A physical phone (iOS Safari or Android Chrome) required before `playable` |

Prefer the game's **own** test data (seed catalogs, recordings, replay modes, regression suites) over inventing checks: they are what "behaves like the original" means.

## 7. Staying current with upstream

- **Weekly canary**: add a job for the game to `.github/workflows/upstream-canary.yml` (latest release + development branch; never deploys). Locally: `ROGUE_ARCHIVE_UPSTREAM_REF=latest-release pnpm canary:brogue`.
- **Drift check** names exactly what to re-review when upstream changes something the port copied.
- **Saves across versions**: find out the game's compatibility rule (Brogue: same minor version) and decide before shipping an incompatible update (warn players, or keep the previous build playable for its saves).
- Updates are one reviewed PR per game: [updating-a-game.md](updating-a-game.md).

## 8. Definition of done

A game moves to `experimental` when all of these hold, and to `playable` when, in addition, it has been played on a physical phone (iOS Safari or Android Chrome; the other is still worth testing, and recorded in the compatibility table when it is):

- [ ] Feasibility report and complete license/provenance inventory (code, data, tiles, fonts, audio, docs/screenshots, third-party code, generated artifacts)
- [ ] Upstream's README and contribution guide say nothing against generative AI in ports or versions of the game; where they do, the game is left alone (as Shattered Pixel Dungeon was)
- [ ] Pinned, reproducible build reading upstream's build system; runtime manifest with hashes; Node test harness
- [ ] Platform layer with read-only state snapshot and message history; no game rules changed
- [ ] Adapter: original keys, commands, contexts and dock, phone layout, message log, saves with flush/export/import (native files if the desktop game can use them)
- [ ] Verification ladder levels 1–6 in CI; canary job added
- [ ] `BUILDING.md`, `PORTING.md`, `LICENSES.md`, catalog entry (compatibility and known limitations filled honestly), cover captured from the running game
- [ ] Bundle sizes and memory recorded

## 9. Lessons learned

Things that cost time on Brogue; check for their equivalents in every port.

- **Blob-URL glue** needs `locateFile` (Emscripten otherwise resolves the `.wasm` relative to `import.meta.url`).
- **Persist immediately**: periodic syncs lose saves on reload; use IDBFS `autoPersist` plus an explicit flush on hide/exit.
- **"Text input" flags lie**: Brogue waits in text-input mode for every menu, not just typing. Better than guessing from flags and the screen: link the engine's own menu, question and page functions through wrappers (`--wrap`) that say what is open (`port/rogue-archive-screens.c`), and test each context.
- **Text drawn over the main view is in the same buffer** as the map: lifting it into a card means also drawing what was underneath, or it appears twice.
- **Don't float text over the action**: Brogue shows descriptions by itself mid-fight. Offer them (chip) instead of opening them; open directly only when the player asked (long-press).
- **Translucent boxes**: map glyphs show through a box's gaps; compare with the pre-box screen to separate text from map.
- **`[hidden]` vs author CSS**: a class that sets `display` overrides the `hidden` attribute; add `[hidden]{display:none}` for every element you toggle.
- **`performance.now()` starts at page load**: initialize "last time X happened" timestamps to `-Infinity`, not 0.
- **Compatibility clicks**: after a touch, the browser may send a `click` to whatever is now under the finger; suppress it on the game surface (`touchend` → `preventDefault`) and ignore taps on just-appeared UI.
- **Keys during transitions** are consumed by the game (Brogue's level fade-in): tests must wait for "waiting for input", not just "in game".
- **Acknowledgement keys differ** per game (Brogue's `--MORE--` takes Space/Escape/click, not Enter).
- **Focus**: after shell UI (menus, toolbar) return keyboard focus to the game; the shell must not treat the on-screen keyboard field as a shell control *and* forward its keys.
- **Service workers bypass Playwright `page.route`**: block them in tests that intercept requests.
- **Safe-area insets** applied at two levels double the margin.
- Brogue's debug screen text shows `?` for any non-text glyph and dialog boxes keep map glyphs in their "spaces": match contiguous substrings in tests.

### From DCSS

- **Look for an upstream browser front end first.** DCSS's WebTiles client already renders every screen from a JSON protocol. Running the game headless in the worker and serving that client unmodified (in an iframe, with a small host for the lobby's modules) gave the full official interface. A custom renderer would have taken far longer. The same may hold for other games with web front ends.
- **Use upstream's build system in its cross-compiling mode** (`CROSSHOST=wasm32-emscripten` plus one-line compiler wrappers) rather than re-deriving sources and flags. Command-line make variables reach sub-makes, so don't set ones a host-side tool must not see (e.g. `NO_PKGCONFIG`, which broke `rltiles`). Read printed make variables with `| tail -n 1`: make may first report regenerating included files.
- **Replace system calls at link time instead of patching**: defining `socket`, `sendto`, `recvfrom`, `select`, `usleep`… in an added file overrides the C library's. Link C++ with `em++`. Headless builds still link their terminal library; inert stubs suffice (`port/compat/`).
- **C++ exceptions + Asyncify:** use Emscripten's JavaScript exception handling (`-fexceptions`, everywhere: compile and link); wasm exceptions don't combine with Asyncify. (They do with JSPI: see Cataclysm below.)
- **Don't name runtime files `.gz`:** some servers (Vite's included) send them with `Content-Encoding: gzip`, so the browser inflates them before the integrity check. Use `.gzip` and inflate in the worker.
- **An `<iframe>` is a replaced element:** with `width/height: auto` and insets it stays 300×150. Set its size explicitly.
- **Hidden panels can break upstream code**: `display:none` gave upstream's minimap a zero-size canvas, and the error aborted every map update. Wrap the one function at runtime rather than hiding the problem.
- **Option bounds:** game options often have minimums (`msg_min_height` ≥ 7). Change the presentation in the client host instead of fighting the game's options.
- **Build caches at build time, not on the device.** DCSS builds level and description caches before its first game: 10–15 s on a desktop, a minute or more on a phone, and on iOS the work plus 13 MB written to IndexedDB crashed Safari's tab ("A problem repeatedly occurred"; Safari then reloads the page, which looks like the game asking for your name again). Generate such files with the game's own tool (`-builddb`), run by the WebAssembly build in Node (formats can depend on word size), and ship them read-only. If the game checks them against data files' modification times, pin those times in the build and in the worker. Keep caches out of IndexedDB.
- **Never leave the screen blank** while a game starts: show what is happening and the time elapsed (a player took DCSS's blank wait for a broken game).
- **Test on iOS Safari early**: its per-tab memory limit is far below desktop Chromium's, and Playwright's mobile emulation does not reproduce it.
- **A launcher may be needed:** servers often start games with arguments a player never sees (WebTiles: the player name). Provide the equivalent (start screen) instead of hoping the game asks.
- **Upstream test suites may need debug builds.** Native-vs-WebAssembly replay of seeded games through the same platform interface (key script in, message stream out) is a strong, cheap alternative.
- **Service workers answer navigations with the app shell.** A runtime page loaded in a frame (DCSS's client) is a navigation too; the shared worker serves runtime paths as runtime files first. Tests that start without the worker in control pass even with this bug, so run the full suite against a production build.
- **Know where the game keeps saves.** DCSS uses `SAVEDIR/saves/<name>.cs`, not `SAVEDIR` itself; a save downloaded or imported on its own goes back there.

### From Sil-Q

- **Angband-family games have a front-end interface** (`z-term.c`'s term hooks). Writing one more front end (`port/main-web.c`) beats patching: select it through upstream's own `main.c` with build flags (`-DUSE_GCU -Dinit_gcu=init_web`) so not even `main.c` changes.
- **Write the host bridge so it can also be C.** Guarding the `EM_JS` bridge with `#ifndef RA_REPLAY` let the same display module link natively with a C replay host; native vs WebAssembly then compares every screen, message and savefile.
- **Fix what the game seeds from**, in the harness only: link-time `time()`, `getpid()` (and natively `getpwuid()`/`getuid()`, which name characters and savefiles) give both builds the same seed and files.
- **Startup privilege drops fail in Emscripten** (`setregid` etc. report errors and Unix builds quit); link-time definitions that succeed fix it.
- **Merged repeats in message logs**: Sil rewrites its newest message as "… <2x>" instead of adding one. Send that as a replacement, or the log is resent.
- **"In the dungeon" flags can outlive the game**: `character_dungeon` stays set at the title menu after a game ends; combine it with `p_ptr->playing`.
- **Verify every command's key against the source.** The key-coverage check found `*` (target) commented out of Sil-Q's command switch.
- **Ghost clicks after opening UI from a touch**: an action run on pointerup that opens a dialog receives the touch's compatibility click on whatever is now under the finger. The shared dock now cancels `touchend`; do the same for any custom touch button that opens UI.

### From Rogue

- **Curses can be data, not just display.** Rogue keeps the monster map in a curses window and reads it back (`mvwinch`), and saves windows into the savefile. A small curses of your own with real in-memory windows (refresh copies to the screen and presents it; `wgetch` blocks for the page's key) is simpler than porting ncurses and keeps the game unchanged. Implement exactly what the game links against; missing functions fail at link time, not in play.
- **K&R function pointers trap in WebAssembly.** Calling a `void (*)()` with an argument the function doesn't declare works natively and traps in WebAssembly ("function signature mismatch"). `-sEMULATE_FUNCTION_POINTER_CASTS` fixes it without a patch; find the call with `--profiling-funcs`.
- **Pin the C dialect for old sources.** GCC 15 defaults to C23, where `void (*f)()` means "no arguments", so a K&R call with an argument is a compile error on a newer CI runner while it still builds locally. Pass `-std=gnu17` to both the WebAssembly and the native conformance builds.
- **The C library reads the environment once.** Emscripten builds `environ` at start-up; set `ENV` in `preRun` (a fresh module instance per game run), not before `callMain`.
- **`chdir` in `preRun` doesn't stick** (start-up resets the working directory); do it in `onRuntimeInitialized`, or use absolute paths.
- **Uninitialised bytes in files:** a savefile can contain stack garbage upstream writes (Rogue's 80-byte header buffer); compare the rest byte for byte and document the stretch skipped.
- **Classic save semantics are part of the game.** Rogue deletes a savefile when it restores it; keep that, and say so where the player starts.

### From HyperRogue

- **Use upstream's own web build when there is one,** and its switches (`CAP_SAVE`, `CAP_CONFIG`, `EMSCRIPTEN_FIXED_ARG`) rather than patches. Check it still compiles: `embuild.sh`'s 2D-only variant didn't, `-DMAXMDIM=4` (the full build) did.
- **A game that doesn't block runs on the page.** HyperRogue draws one frame per animation frame (`emscripten_set_main_loop`) with WebGL into the page's canvas; no worker or Asyncify. Then the adapter owns cleanup: cancel the main loop, remove the listeners the game added to `window`/`document` while starting (record them by wrapping `addEventListener` during start-up), release the GL context.
- **Emscripten 6 reads only the module options it was told about:** list `wasmBinary`, `canvas`, `keyboardListeningElement`… in `INCOMING_MODULE_JS_API`, or a verified `wasmBinary` is silently ignored and the glue fetches the `.wasm` by URL (getting the site's HTML).
- **Fix the command line.** A web build that reads `document.location` would take the page's `?debug=1` as game arguments; `EMSCRIPTEN_FIXED_ARG` (or the equivalent) pins it. Check which phase reads each option (HyperRogue's `-c` is phase 1, which its web start-up never reads); `chdir` in `preRun` worked here (Rogue's reset was in its Node harness).
- **SDL 1 keys from the page:** give SDL a private `keyboardListeningElement` and dispatch synthetic `keydown`/`keypress`/`keyup` with `keyCode`/`charCode` defined on the event (they are read-only on `KeyboardEvent`). Emscripten's SDL sets the canvas's CSS size to its pixel size on resize; keep the page's size with an `!important` stylesheet rule.
- **Touch before SDL:** SDL turns every touch into a left click; to offer long-press (right-click) or slide-to-choose, handle touches in the capture phase on a parent and synthesise mouse events.
- **Software WebGL in CI is slow** (about a second per frame for HyperRogue): wait on the state snapshot (turns), not on the screen, and import a recorded save instead of playing to one.
- **Read the game's own save rule before promising "continue".** HyperRogue resumes a game only with an Orb of Safety (casual mode goes back to the last one picked up); the Android background save records the score. Say so in the resume hint.
- **`ftell()` on a file opened for appending is 0 in Emscripten's C library,** until something is written; in glibc and on Android it is the end of the file. HyperRogue cuts its score file back to that place at the next save, so a phone sent to the background twice emptied it. Measure the file (`stat`), and test keeping a game more than once.
- **Upstream's "no-SDL" build may not exist; its headless mode may:** `-nogui` plus a seed (`-fixx`) and a small harness built natively and for Node gave native-vs-WebAssembly equivalence without patching.

### From Angband

- **Angband 4.2's term has a mouse.** Menus pick a clicked row and the map walks or travels to a clicked cell (`Term_mousepress`, `textui_process_click`). Forward taps as clicks rather than inventing touch semantics; tests must then focus the canvas (`locator.focus()`), not click it, or the click reaches the game.
- **Argument evaluation order is unspecified in C.** Angband draws random numbers inside a call's arguments (`loc(rand_spread(…), rand_spread(…))`), so a GCC build and a Clang build make different dungeons from the same seed. Build the native reference with Clang, as Emscripten is, before suspecting the port.
- **WebAssembly reads address 0 without trapping.** The native conformance build caught a null read (the message log before it exists) that the WebAssembly build silently survived.
- **Emscripten's `callMain` mutates its argument** (it puts the program name in front). Pass a copy if the same array starts the game again, or the second run reads the program name as an option.
- **Graphics modes are game data.** A front end selects one (`init_graphics_modes`, `use_graphics`, `reset_visuals`) and draws what `pict_hook` gives it; switch at a wait for input, as upstream's SDL2 front end does, and ship only the tilesets whose own terms allow it (check each in `docs/copying.rst`).
- **Save and quit can end the program.** Start a fresh module instance after `exit` to return to the game's own start (Angband's savefile menu), as relaunching the desktop game would.


### From Cataclysm: DDA

- **A newer Emscripten can silently drop upstream's web code.** Emscripten 6 no longer predefines the legacy `EMSCRIPTEN` macro (only `__EMSCRIPTEN__`); CDDA writes its web code as `#if defined(EMSCRIPTEN)`, so its IndexedDB mount, per-redraw yield and unsaved-game flag were compiled out with no error. Check `emcc -dM -E` against the macros upstream tests, and add the old one in the compiler wrapper. Make doesn't track flags: key the object directory (and any precompiled header) on the wrapper.
- **Asyncify plus `-Os` on a large C++ module can exceed a CI runner.** Upstream's `-Os` link ran two hours, then its last `wasm-opt` pass was killed at 14 GB. Linking at `-O1` (Asyncify alone, a minute) and running `wasm-opt -O2` as its own step (9 minutes, 5 GB) gave a 79 MB module instead of 135 MB.
- **`--wrap` observes a game without patching it.** `wasm-ld --wrap=<mangled name>` on a few functions (input waits, curses window draws, ImGui text, the game loop) gave the keybinding context, the screen text and in-game state; private members are readable through an explicit template instantiation. Wrappers for C++ member functions take `this` first (and a result returned in memory before it); `llvm-nm` on the objects gives the exact mangled names.
- **Synthetic key events must not bubble** when the element SDL listens to is in the document: they reach the shell's own key handler, which sends them back (stack overflow).
- **A content security policy without `eval`** breaks embind's generated invokers: link with `-sDYNAMIC_EXECUTION=0`.
- **Setting a canvas's size clears it, even to the same size.** SDL does so on every page resize event; send one only when the size changed, and make sure the game redraws after a real resize (CDDA waited for the next key: a black screen that state-based tests did not notice; the desktop test now checks the canvas has pixels).
- **Read every prompt's wording.** CDDA's yes/no prompts take only a capital `Y` by default ("(Case Sensitive)", option `FORCE_CAPITAL_YN`).
- **Emscripten ports download GitHub archives,** which some build environments block while allowing git: check out the same tags with git where Emscripten unpacks them (with its marker file), and check the recipes still name those versions.
- **Measure memory per phase before cutting it, and attribute it.** Sample the renderer's `/proc/<pid>/status` and `smaps` (the linear memory is the mapping of its exact size; compiled code is anonymous and executable; thousands of 1–2 MB mappings are the allocator), the module's `memory.buffer.byteLength` (its high-water mark) and the GPU process (`games/cataclysm-dda/tests/memory-profile.mjs`). The 3.3 GB peak was neither the game nor its data: `wasm-opt -O2` had inlined every static constructor into `__wasm_call_ctors` (one 6.6 MB function), and Chromium's baseline compiler needed 3 GB for it. List the largest functions after `wasm-opt`; `--no-inline=<pattern>` needs function names (`--profiling-funcs` at the link) and must come **before** `-O2` (passes run in order).
- **Don't let the glue keep the module's bytes.** `Module.wasmBinary` stays referenced for the page's life; compile through `instantiateWasm` and let the bytes go. A suspended `async` function keeps its locals: put downloads in a helper that returns, or in an object whose fields are cleared.
- **Check which renderer upstream picks by default.** CDDA's default (SDL's software renderer, except on Windows) held every tile texture, five colour variants each, in the WebAssembly heap (half of it). Its other renderer, WebGL, is an upstream option the port can default to once and the player can change. A WebGL canvas reads back blank after presenting: check pixels from a screenshot.
- **JSPI halves a large C++ game.** Asyncify plus JavaScript exceptions made CDDA's module 78 MB; JSPI (`-sJSPI`) plus WebAssembly exceptions (`-fwasm-exceptions -sSUPPORT_LONGJMP=wasm`, compile and link) make it 28 MB, and Safari's process 600 MB smaller at its peak. It needs Safari 27, Chrome 137 or Firefox 153: test `'Suspending' in WebAssembly` before downloading anything. Start `main()` yourself (`-sINVOKE_RUN=0`, `callMain`) or the module factory waits for a `main` that never returns, and when the player leaves, after `abort()`, reject the sleep the game is in with a trap's error (`try { ___trap() } catch (trap) { reject(trap) }`): resolving it lets the game run on unseen, and leaving it pending keeps its whole memory in Chrome, which counts suspended stacks as in use (count `WebAssembly.Memory` objects with CDP's `Runtime.queryObjects` after leaving).
- **Look for work upstream does up front for speed.** On a desktop it is right to expand every map generator, make every tile's texture in five variants and cache parsed JSON at start-up; on a phone each is memory for things most games never show. Doing the same work on first use is a small patch that changes no result.
- **Let the engine drive the phone.** Read the game's own structures where it waits (the menu object, its entries, the keybinding context's registered actions) and answer with its own action ids on its own stack. Screens nobody has reached in testing then work the same way, and rebinding a key breaks nothing.
- **Saving when the page is hidden:** a hidden page gets no animation frames and few timers. Make the game's waits return at once until the save is written, and store the files in one IndexedDB transaction, so that a page killed halfway keeps the previous save.
- **An answer can arrive while the engine is between two waits,** and a list drawn ten times a second makes that common: one tap in ten did nothing. Queue answers in the engine, or hold the one it refused and give it at the next wait if the same screen is still up (`adapter/held-answers.ts`). Count lost taps with a few hundred; one passing test shows nothing.
- **A quick save may decide there is nothing to save.** CDDA's `quicksave()` returns at once when the player has not acted since the last one, so a character made and left at once was gone. Test leaving with a new game before the first move.

### From DRL

- **A language without a WebAssembly release can still be pinned.** FreePascal's WebAssembly targets are only in its development branch: an exact commit, fetched by commit (`git fetch --depth 1 origin <sha>`, about 5 s from GitLab) and built from source with the distribution's FreePascal (its make cycle rebuilds the compiler with itself), cached by commit and patch hash. Keep such a pin out of `tools/toolchain.env` when only one game uses it: every game's runtime cache key hashes that file.
- **Let Emscripten link another compiler's objects.** FreePascal writes standard WebAssembly objects; a stand-in `wasm-ld` (via `-Xe -FD<dir>`) catches the object list it would link, and `emcc` links them with C (Lua), so the port gets Emscripten's file systems, Asyncify and `setjmp`/`longjmp` (Lua's errors), which a hand-made WASI host would not. The other run-time library's WASI calls that Emscripten lacks outside its standalone mode go in a `--js-library` over Emscripten's FS (its errno values are WASI's).
- **One allocator per module.** Two heaps growing the same memory from `__heap_base` corrupt each other silently. Here the Pascal heap is the only one (`-sMALLOC=none`, C's `malloc` written on it); after it grows the memory, its callback must refresh Emscripten's views (`updateMemoryViews`), or JavaScript reads a detached buffer. The C library allocates from constructors before the other runtime's entry: give those an arena.
- **Exceptions decide the route.** Native WebAssembly exceptions don't combine with Asyncify, and JSPI is not in Safari: FreePascal's branchful exceptions do; Lua's `longjmp` uses Emscripten's JavaScript `setjmp`, which does too.
- **A compiler can have a WebAssembly bug of its own.** FreePascal could not call C varargs functions on wasm32 (an internal error, and the wrong ABI). A proof of concept that calls `printf` with each argument type from the new language finds such bugs in minutes; patching the compiler kept the game unchanged.
- **Word sizes hide in data.** Lua bytecode records `size_t`: WADs built by a native tool would not load in wasm32, so the build runs the game's own tool (`drlwad`) in WebAssembly under Node. A binding that hard-codes a 64-bit `lua_Integer` mismatched Lua's 32-bit `ptrdiff_t` (`wasm-ld` warns of signature mismatches: those calls trap; read every warning). And the save format itself records word-sized values: saves from 64-bit desktops and wasm32 differ, so native-vs-WebAssembly replay compares screens and has each build continue its own save.
- **"Windows or Unix" code: compile as Unix.** Code written for two platforms may not parse for a third. Compiling as Unix (`-dUNIX`) took the Linux code paths (the curses console) with a few stub units, instead of patching every `uses` clause.
- **The game's own seeded mode makes replay cheap.** DRL's main menu has a seeded game; a key script through it gives the same dungeon in both builds. Feed keys by a rule both hosts share (the next key once the screen has been unchanged for N key polls), never by wall time, and make scripts exact: one Escape too many on a fresh map was silently ignored and threw the rest of the script off.
- **Keep logs out of IndexedDB.** A game that logs all through a session would rewrite a growing file on every autoPersist sync (a symlink to `/tmp` does not help: IDBFS stats through links). Mount IDBFS only on the save directory and copy the few other files the game keeps beside it as they change.
- **Check `-Os` against `-O2` at instantiation.** Emscripten's import minification at `-Os` left the other compiler's WASI imports without functions ("function import requires a callable"); `-O2` worked and cost 0.2 MB.
- **Libraries loaded by name can be linked instead.** DRL's graphical mode `dlopen`s SDL 3, SDL3_image and libGL and looks up every function by name. A `dl`/`dynlibs` unit that answers from tables of the linked functions, generated from the game's own loader source at build time (so a renamed function stops the build), kept DRL and Valkyrie unpatched. Each function pointer must have the signature the caller declares: an indirect call with another one traps.
- **Desktop OpenGL on WebGL 2: bridge only what the game meets, and find it with the real game.** A `--js-library` that rewrites GLSL 3.30 to GLSL ES 3.00 as shaders are compiled (version, precisions, texture buffers, vertex-input arrays, implicit int-to-float conversions by exact text) and emulates texture buffers was enough for DRL. Compare with a native build of the same seed (Xvfb with Mesa; SDL needs `SDL_VIDEO_FORCE_EGL=1` there) in more than one browser engine: each finding below showed in one engine only.
- **Give SDL an opaque WebGL context** (`preinitializedWebGLContext`, created by the page with `alpha: false`): SDL asks for an alpha channel by default, and frames that leave alpha below 1 let the page show through as bright gradients.
- **ANGLE's Vulkan back end (Chromium's SwiftShader) drew stale vertices** when a game disabled vertex attributes after each draw and enabled them again inside the same VAO; leaving them enabled fixed it. Read frames back at a frame boundary (`preserveDrawingBuffer` and `toDataURL` in an animation frame), not with the compositor's screenshot, before deciding what is wrong.
- **SDL 3 on Emscripten finds its canvas by selector** (`#canvas` unless `SDL_EMSCRIPTEN_CANVAS_SELECTOR` says otherwise; `Module.canvas` alone is not enough), and fails inside window creation if it finds none. Valkyrie then looped in its cleanup: a hang, not an error. A debugger's pause with `--profiling-funcs` named it in minutes.
- **Hold synthetic keys across the game's own frames** when it reads key states once a frame (DRL's UI): a press and release between two of its frames are lost. Count its frames (DRL's GL console uploads once a frame), not the display's: holding for three animation frames still lost one key in four.
- **Two working directories:** WASI's (the first preopen) and Emscripten's C library's (`FS.cwd()`). Code that opens a relative path with C's `fopen` (Lua's `dofile`) uses the second; set it after start-up.
- **One pixel a pixel:** a game that sizes its viewport by the window size it asked for breaks on high-density screens with `SDL_WINDOW_HIGH_PIXEL_DENSITY`; tell SDL the ratio is 1 and choose the canvas's resolution and CSS size on the page.

### From NLarn

- **A rewrite can carry the original's contents.** NLarn's code is its own, and so is its licence, but its levels, half of its rumours and some 150 texts came from Larn (1986), whose terms allow no profit. The licence file says nothing of it. When a game descends from another one, compare everything a player reads or walks through with the original's files (levels as shapes, so that other characters for a wall do not hide them; sentences without case and punctuation, with a second pass for those that were lightly changed) before writing any code.
- **Replace texts by what they say, not by line.** Each of the port's texts names the hash of the one it stands for (`games/nlarn/tools/own-text.mjs`). If upstream changes it, the build stops there, and the file in the repository does not repeat what must not be shipped.
- **Test levels of your own in the game, not only against the rules written down for them.** All 24 are generated by the engine, walked through square by square, and a game is won with them.
- **A real library may be cheaper than its replacement.** GLib looked too large to bring along; the 33 files that NLarn needs, linked statically with what is not used left out, came to a sixth of the module. A replacement would have had to repeat the order in which its hash tables are walked, because saves and random numbers depend on it.
- **Look at WebKit's memory by function size.** Its compiler's need goes with the largest function. Limiting how much the optimizer takes into one (`--one-caller-inline-max-function-size`) saved 100 MB for 8 KB.

### From Umoria

- **`--wrap` only catches calls that are still calls.** A function that the compiler builds into its callers, or that is called from the file it is defined in after such inlining, never reaches the wrapper. Compile the game with `-fno-inline-functions`, and let a test go through the source for places the port has no name for.
- **Know what a debug mode shows.** Umoria's wizard sees every creature on the level, so its dock was a fight's nearly all the time. Late-game tests say what is offered; whether a player would see the same needs a look with the mode off.
- **A question tells which answers it takes, and a button of several keys should ask it.** Each step of a button ("throw", the arrows, the direction) is only sent to the kind of question it was made for; anything else ends it and is shown. Typing three keys ahead would have answered whatever came between.
- **Run the browser tests once in WebKit, too.** A configuration file outside the repository that imports the project's and adds `devices['iPhone 13']` is enough. It is not iOS, but it is Safari's engine, and all of a game's tests take a minute there.

### From IVAN

- **Ask whether an object is still there, not whether there is a pointer to it.** Code that looks at the game from outside (each picture says where the character is) runs at moments the game's own code never looks: IVAN keeps a pointer to the last character until the next one is made. That memory mostly still looked right; one random game of eight stopped. Clear such pointers where the game takes its world down.
- **Play by chance, long and often, and again after every change to the engine side.** `random.mjs` answers whatever is asked and records it, so the native program can play the same game. A native build with `-fsanitize=address` then names a bad read even when nothing crashes.
- **Run the build scripts once with an empty cache.** The native build copied into a directory that was there only because of an earlier run; CI would have been the first to notice.

### From Infra Arcana

- **Look for upstream's test target first.** Its CMake file links the game against stubs of the platform layer for its unit tests. That list of files and functions is exactly what a port has to replace, and the same target, compiled to WebAssembly, runs upstream's own suite as a conformance test.
- **A suspended engine is a save.** When upstream cannot save where the player is, the module's linear memory plus Asyncify's record and the stack pointer, taken while it waits for input, is a complete one (`adapter/engine.ts`). Compare pages with the last copy and store only those that changed: about 30 of 250 pages of 8 KB in a turn. It fits only the same build, so store that build's engine files with it and use them until the next main menu. Everything the JavaScript side holds (open files, timers, clocks) must be empty or rebuilt at that moment.
- **Take a snapshot in the wait, never beside it.** Asyncify's state is only consistent when the stack has been unwound. Test it by resuming a second engine at several moments and comparing every later screen with the one that was never interrupted.
- **Delete it before the end is shown.** Death, quitting and leaving by the stairs must remove the kept level before the screen after them appears, or closing the page there brings the character back.
- **Animations may use the game's dice.** Upstream's colour cycling drew from the generator that decides combat, so a turn depended on how long the screen was looked at, and replays differed. Give drawing a generator of its own.
- **Hash tables order the world.** Going over an `unordered_map` with text keys gives another order in a 32-bit build, and with it other monsters from the same seed. Give the native reference build the 32-bit hash; then every screen can be compared.
- **An answer carries the screen it is for.** Each wait has a number; input from a dialog names the wait it answers and is dropped if the game has gone on. A second tap then never answers the next question.
- **Test every answer, not one.** A guard against late answers refused all yes-or-no answers given by touch, while the keyboard tests passed. The unit test now opens each kind of dialog and checks that the first step of every one of its answers is accepted on that screen.
- **List the largest functions after linking.** Binaryen inlines every function that has one caller, whatever its size, so code that runs once can become a single huge function. Optimising one of 196 KB took WebKit 230 MB for a moment at the first new game. `-sBINARYEN_EXTRA_PASSES=--one-caller-inline-max-function-size=400` kept them apart for 20 KB more. To see whether a peak is the compiler's, run WebKit with `JSC_useOMGJIT=0`.
- **Close the page at random, a hundred times.** A script that plays a few commands, closes the page after 0 to 500 ms and opens it again found what single tests had not: the guard against a level that crashes at the start counted every opening until the next store, so four quick reopenings gave up a healthy level. It now counts only openings that never showed the level. Afterwards 109 closings lost nothing but commands of the last 300 ms.
