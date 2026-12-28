# Brogue CE port — how it works

## Architecture

```
 UI thread                                         Web Worker
┌──────────────────────────────┐   postMessage   ┌─────────────────────────────────┐
│ GameShell (shared, React)    │ ──────────────▶ │ worker.ts                        │
│   keyboard / touch / menus   │   input, flush  │   verifies + loads brogue.wasm   │
│ BrogueAdapter (adapter/)     │                 │   IDBFS /brogue (autoPersist)    │
│   input.ts  → Brogue events  │ ◀────────────── │ brogue.wasm (upstream, Asyncify) │
│   renderer.ts (WebGL2)       │  frames (cells) │   rogue-archive-platform.c       │
│   atlas.ts  (tiles.png)      │                 │     = struct brogueConsole       │
└──────────────────────────────┘                 └─────────────────────────────────┘
```

- `port/rogue-archive-platform.c` implements `struct brogueConsole`. `plotChar` writes 8 bytes per cell (sprite index, foreground RGB, background RGB) into a buffer; at every pause or input wait the whole 100×34 buffer is posted to the page (27 KB). `nextKeyOrMouseEvent` and `pauseForMilliseconds` yield through Asyncify (`EM_ASYNC_JS`, `emscripten_sleep`), so the worker keeps receiving messages while the game waits.
- When Brogue animates while waiting (`colorsDance`), the platform shuffles colors every 36 ms, as the SDL build does. Otherwise it sleeps until input arrives and uses no CPU.
- A few of Brogue's functions are linked through wrappers in the port (`WRAPPED` in `scripts/build.sh`, `port/rogue-archive-port.h`): wasm-ld's `--wrap` sends their calls to `__wrap_f()`, which looks at what the game is doing and calls Brogue's own `f()`. Upstream's source stays unpatched, and the drift check compares every wrapped signature.
- **What Brogue asks or shows** (`port/rogue-archive-screens.c` → `adapter/screens.ts`): the wrappers around Brogue's menus, questions, text entries and pages note which one is open, and at each input wait the port describes it to the page as JSON from Brogue's own data: the pack with the items that suit the question, an item's text and buttons, the question, the tables of discoveries and feats, high scores, run history, how the game ended. On the map it describes the situation: status effects, what Explore would do, the stairs the player knows of, a captive next to him, the last weapon for Swap, a key and the known place it fits, a potion known to be harmful, the Amulet. Only what the player can see for himself is reported. The controls (`adapter/state.ts`) and the dialogs both come from this; nothing is guessed from the text on the screen, except what is aimed (throw or zap). The port only reads: games played through it replay identically in native desktop Brogue (`tests/recordings/browser-dialogs-159-turns.broguesave`).
- Sprite selection (`fontIndex`) is copied from upstream, so text, tiles and hybrid modes behave identically, including the in-game `G` toggle.

## Input

| Physical input | Brogue event |
|---|---|
| Printable ASCII keys | `KEYSTROKE` with the character (shifted symbols such as `>` work) |
| Arrows, Esc, Enter, Backspace, Tab | Brogue's arrow, `ESCAPE_KEY`, `RETURN_KEY`, `DELETE_KEY`, `TAB_KEY` codes |
| Ctrl+letter | Letter plus `controlKey`, as SDL does |
| Numpad digits | `NUMPAD_n` |
| Mouse move / buttons | `MOUSE_ENTERED_CELL`, `MOUSE_DOWN/UP`, `RIGHT_MOUSE_DOWN/UP` |
| Touch tap (title, sidebar, menus outside the map) | Hover + click |
| Touch tap on the dungeon map | First tap previews (shows the path and description, like hovering); a second tap on the same cell clicks, which travels or acts. Setting: *Tapping the map → Act immediately* |
| Long press | Inspect (hover only) |
| On-screen pad / buttons / command list | The exact upstream key for that command (`adapter/input.ts`) |
| On-screen keyboard | One keystroke per typed ASCII character, for save names and seeds |

Brogue's `modifierHeld` is answered from the real Shift/Ctrl state.

## Message log

The platform layer reports Brogue's message archive (`messageArchive` in `GlobalsBase.c`, a ring buffer of message text with color escapes, repeat count and turn) whenever it changes. The worker reads new and updated entries straight from WASM memory, and `adapter/messages.ts` decodes the colors and applies Brogue's presentation (capitalization, final period, "(x3)"). The shell shows them in its scrollable log. Read-only, so engine conformance is unaffected; the drift check covers the struct layout and color encoding.

## Saves

- The worker mounts IDBFS at `/brogue` with `autoPersist` and `chdir`s into it, so Brogue's own files (`*.broguesave`, `*.broguerec`, `BrogueHighScores.txt`, run history) live there and are written to IndexedDB as soon as Brogue closes, renames or deletes them.
- **Normal save:** `S` in game (Brogue's own flow). It returns to the title screen; *Play → Load Game* lists saves. On phones the title screen leads with *Continue*, the newest game that was played, and the list shows each save's depth, turns, variant and mode from its header.
- **Rapid and Bullet Brogue saves** load from any title screen: before Brogue reads a save of another variant, the port switches to that variant (Brogue would refuse the file; *Change Variant* was the only way).
- **Leaving mid-game / tab hidden:** leaving first asks: *Save and leave* runs Brogue's own save (`S`, confirm, the suggested name), after closing a page or question that is open, and waits for the title screen (where Brogue insists on an answer, a scroll that wants an item, the game stays kept as LastGame); *Leave* keeps the game as LastGame (below). Either way the shell then asks the adapter to `persist()`. At its next input wait the platform calls upstream `flushBufferToFile()`, the same call Brogue makes whenever its recording buffer fills, then syncs IndexedDB. The same write happens every ten turns and after a moment without a key (also at a question or page), so a tab that vanishes without warning loses very little. The game in progress remains as `LastGame.broguesave`, which Brogue lists under *Load Game*. This is Brogue's own recovery mechanism; nothing about the save format changes.
- **Where the recording is cut** (`port/rogue-archive-save.c`): a Brogue save is a recording that must end at a turn's end, after that turn's checksum. The port notes that point at every command prompt and after every turn, and only writes up to it: at a `--MORE--` in the middle of a turn, or at a question whose key Brogue may still take back ("Venture into flame?"), what comes after it stays in Brogue's buffer. Earlier versions of the port wrote everything, which left saves without their last checksum; those still load, the last turn is played without the comparison, and the game's new recording is whole.
- **Export/import:** the in-game menu exports every file in `/brogue` as a `.roguearchive` file and imports them back. Import never overwrites: a clashing name is imported as `name (imported).ext`.
- **Desktop Brogue, both directions:** *Save files for desktop…* downloads any save as a plain `.broguesave`, which desktop Brogue CE 1.16 opens directly. *Import saves…* also accepts plain `.broguesave` / `.broguerec` files from the desktop game. This is verified: native Brogue built from the same commit replays a browser-made save byte for byte identically to our WASM engine (see below). Saves only load in the same Brogue version, as on desktop: 1.15's do not open in 1.16. They are kept, the title screen does not offer to continue them, and the list says which version made them (`SAVE_VERSIONS` in `adapter/constants.ts`, covered by the drift check).
- **Brogue's settings:** since 1.16 Brogue remembers its variant, display and color settings in `brogue_config.json` next to the saves. It is kept, but not listed or exported as a save, and the site's Display setting decides the graphics mode (`rememberDisplay()` in `adapter/worker.ts`).

## How we know every feature works (without playing it through)

The port does not change or reimplement game logic, so "does feature X work" reduces to two questions: (1) is the compiled engine identical in behavior to upstream, and (2) can every input upstream understands be delivered, and every output it produces be shown?

1. **Engine equivalence** (`pnpm test:engine`, in CI):
   - Upstream's own regression **seed catalogs** (`test/seed_catalogs`) are regenerated by our engine (the same object files as the browser build, linked for Node) and by native desktop Brogue, and the two must match exactly: every item on every level of 25 seeds, for Brogue, Rapid Brogue and Bullet Brogue. This exercises level generation, item and monster tables, and the fixed-point math across the whole dungeon. (The check also says how many lines differ from the catalogs upstream committed: a few do in 1.16, in the desktop game too.)
   - **Recordings** in `tests/recordings` are replayed by native desktop Brogue and by our engine; the output must be identical and reach the end of the file without going out of sync. Brogue saves are recordings of every input, so this proves saves are interchangeable, and that the same inputs produce the same game in both builds.
2. **Interface completeness:** the `struct brogueConsole` boundary is the *only* way Brogue receives input or draws output. Every function in it is implemented (except `takeScreenshot`, which is documented as unsupported). A **source-driven check** parses upstream `Rogue.h` and verifies that every key code the game defines (66) is producible by our input mapping, with two documented exceptions that no desktop platform sends either. Mouse events mirror the SDL platform's.
3. **Shell integration** (Playwright): real games are started, played, saved, reloaded, loaded, exported and imported through the actual UI, on desktop and mobile emulation.

What this does **not** cover is human usability on real devices, which is why the game remains `experimental`.

## Display

On phones the screen is recomposed into a full-bleed map, a status band, dialogs or sheets for menus, peek cards for descriptions and a sidebar drawer, with context-aware controls. See [docs/design/mobile-play.md](../../docs/design/mobile-play.md). Everything below describes the desktop and tablet layout.

- WebGL2 is required (all current target browsers have it); otherwise the launcher explains why the game cannot start.
- Cells are whole device pixels. Fit mode keeps the cell width-to-height ratio between 0.42 and 0.75 (the sheet's native ratio is 0.55).
- **Zoom** (toolbar) cycles fit / 1.6× / 2.2× and follows the player. Portrait screens start zoomed unless the player has chosen otherwise. The title screen always fits.
- **Content-aware camera** (`adapter/camera.ts`): Brogue draws descriptions, the inventory, dialogs and menus into the same 100×34 grid, often far from the player. Each frame, the adapter detects readable text drawn over the dungeon map (runs of ASCII letters; map features never line up like words, and in tiles mode they are not ASCII at all). The camera then keeps both the player's surroundings and that text in view, zooming out only as far as needed and back in when the text disappears.
- **Message strip:** while zoomed, Brogue's three message lines are mirrored, with their colors, in a strip pinned above the map (also an `aria-live` region), so messages are never off-screen.

## Known limitations

See the game page or `games/catalog.json`. In short: not yet verified on physical phones; the downscaler is simpler than upstream's; no screenshots (`takeScreenshot` is not implemented); the player-built seed catalog and recording playback work but are untested.

## Testing

- Unit: `games/brogue-ce/tests/adapter.test.ts` (key mapping vs upstream, command catalog, layout math, sprite fitting).
- Engine conformance: `games/brogue-ce/scripts/test-engine.sh` (`pnpm test:engine`), described above.
- End-to-end: `e2e/brogue.spec.ts` and `e2e/brogue.mobile.spec.ts`. These start a real game; move with keys, the pad and taps; check preview-then-travel; save with `S`, reload the page and load the save; export and import saves; type through the on-screen keyboard; and verify that a tampered or missing runtime fails with an actionable error.

Tests read the screen through a debug hook (`window.__rogueArchive`) that exists only in development builds or with `?debug` in the URL.
