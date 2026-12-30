# Roadmap

The plan is in [docs/plan/implementation-plan.md](docs/plan/implementation-plan.md); this file tracks progress against it. Each game's status is the one in `games/catalog.json`: ✅ playable (played on a physical iPhone), 🟡 experimental.

## Phase 0 — Repository setup ✅

- [x] pnpm monorepo, TypeScript strict, ESLint, Prettier, Vitest, Playwright
- [x] `AGENTS.md`, `ROADMAP.md`, architecture overview, ADRs, revised plan
- [x] CI workflow (checks, Brogue build, e2e) and GitHub Pages deploy workflow
- [ ] Enable GitHub Pages (Settings → Pages → Source: GitHub Actions) and verify the deployed URL

## Phase 1 — Product shell and design system ✅

- [x] Offline from the library: a download button on each game card (download, progress, available offline) and Download all (library and Settings)
- [x] Library: continue playing (last played), game cards with Play and Details (compact rows on phones), the next roadmap games with the full roadmap and watchlist folded; search, and tags that tell the games apart, as filters and on the cards (`GAME_TAGS` in packages/catalog)
- [x] Phones and tablets: a notice to add the site to the Home Screen (saves and downloads are safer there), with the steps for iPhone and iPad and the browser's own dialog on Android; also in Settings
- [x] Game detail: provenance, controls, preferences, offline download, compatibility, limitations
- [x] Settings: theme, text size, on-screen controls, handedness, motion, clear local data
- [x] PWA manifest, icons, service worker (offline app shell and per-game runtime cache)
- [x] Design tokens (dark/light) and responsive layouts

## Phase 2 — Common runtime and persistence ✅

- [x] Versioned game API (`GAME_API_VERSION = 1`), lifecycle state machine
- [x] Session host: manifest loading, integrity checks, status and errors, input routing, persist on hide/exit
- [x] Touch control primitives (pad with hold-to-repeat, action buttons, command list, on-screen keyboard)
- [x] Phones held sideways: the dock and the thumb pad in rails beside the game (the game never under a control, the side notch cleared), checked for every game by `e2e/landscape.mobile.spec.ts`
- [x] IndexedDB settings and recent games; `.roguearchive` save export/import format
- [x] Ask for persistent storage once a game runs; Settings → Keeping your saves (status, space used, Safari's 7-day rule and the Home Screen app)
- [ ] Optional cloud sync of saves to the player's own Dropbox or OneDrive (browser-only OAuth with PKCE, app folder; see docs/architecture/storage.md)
- [x] A fake adapter for platform contract tests (`apps/web/src/testing/fake-adapter.ts`, `PlayPage.test.tsx`): Back, leaving, one tab per game, a killed page, imports and exports, the menu
- [x] A game in progress is not lost by accident (docs/architecture/game-api.md, "Keeping a game in progress"): Back closes what is open, then asks; one tab per game; a page the browser killed offers Continue, with less memory where the game has a lighter display; exports say when they would leave the game out, imports when they would replace something (`e2e/session.spec.ts`)
- [x] The game's own menus as native dialogs (`GameSheet`), driven by the engine
- [x] Offline copies survive an update until the new build is complete; files stream while they are cached; a full device still plays (`e2e/offline.spec.ts`)
- [x] Nothing is downloaded twice: an update fetches only the files that changed, a game that was played counts as downloaded, and the start screen says "Downloading" only when it is (docs/architecture/deployment.md, "Offline")
- [x] The play screen in the site's palette, with 44 px targets; long-press options stay on the screen for both hands (`e2e/session.mobile.spec.ts`)
- [x] The touch buttons late in every game, played deep down with each game's debug mode and a tester that has only what the page offers; the rules that were wrong there corrected; Angband, Sil-Q, Brogue, NetHack and Cataclysm kept as tests (`e2e/late-game.mobile.spec.ts`, docs/contributing/late-game-testing.md)
- [x] No text is cut off on phones, on the site's pages, in dialogs, in the games' messages or on buttons (docs/design/mobile-play.md, "Nothing is cut off"; `e2e/cut-text.ts`)
- [ ] Check on a real iPhone: the swipe back, a page the system discarded, export and import from the Home Screen app, safe areas, VoiceOver

## Phase 3 — Brogue CE ✅ playable

- [x] Feasibility and license reports
- [x] Pinned, reproducible WASM build with no upstream patches
- [x] WebGL2 renderer from Brogue's tile sheet (text, tiles and hybrid modes)
- [x] Keyboard, mouse and touch input; preview-then-act taps; zoom that follows the player
- [x] Saves with crash recovery; export/import
- [x] Automated e2e coverage in desktop Chromium and mobile emulation
- [x] Engine conformance in CI: upstream seed catalogs (3 variants) reproduced exactly; native-vs-WASM replay of saves; source-driven key coverage
- [x] Saves interchangeable with desktop Brogue CE 1.15.1 (download/import plain `.broguesave`)
- [x] Content-aware zoom (keeps descriptions, menus and dialogs in view) and a pinned message strip
- [x] Phone layout: full-bleed map with pinch zoom and pan, status band (health, hunger, depth, messages), menus as sheets, descriptions as peek cards, sidebar drawer, immersive shell (see docs/design/mobile-play.md)
- [x] Context-aware dock (exploring, targeting, --MORE--, yes/no, menus, busy) with long-press fans; floating thumb pad; optional vibration
- [x] Scrollable message log (Brogue's full history, colors, turns) as a platform feature; map no longer shows lifted text boxes
- [x] Description cards: compact, outlined, placed so they never cover the player or the described cell; tap to dismiss; --MORE-- boxes no longer dim the map
- [x] Porting playbook (docs/contributing/porting-playbook.md) capturing the Brogue patterns as the standard for future games
- [x] Descriptions on phones: full-screen reader with re-flowed, colored text (long-press opens; Brogue-initiated boxes offer a "Read" chip instead of covering the map)
- [x] Latching Shift on touch (item details in menus, running, reverse target cycling); scrollable reader with edge shadows
- [x] Phone item details: the sheet shows only the chosen item's panel; the dock offers its actions (apply/equip/remove/throw/drop, relabel/call) and item stepping
- [x] Phone title screen: large buttons for new game, loading saves (a list with dates), recordings, scores, variant and mode
- [x] Touch controls audit (docs/design/controls-audit.md): palette no longer offers `y`/`n` (they move diagonally); five-turn search (Ctrl+S) and Look (Tab) by touch; "Go ↓/↑" once the stairs route is shown, Stairs after exploring; a danger dock (Fight, Throw again in one tap; never Rest/Search as the lead); Eat leads when Hungry; search progress; Rest until better vs Rest 100 named by what `Z` will do; Throw/Zap/Go on the targeting dock; a recording-playback dock; every touch command checked against upstream's key handlers
- [x] Played on a real iPhone (iOS Safari), November 2026: all five games playable
- [x] Losing the page never damages a save: the recording is only cut at the end of a turn, and written every ten turns and when idle; saves damaged by earlier versions load again; Rapid and Bullet Brogue saves load from any title screen
- [x] Dialogs from the engine's own data on phones (pack, items, questions, typing, help, discoveries, feats, scores, statistics, saves, the end of a game), Continue on the title screen, status effects beside the health bar, and a dock that follows the situation (captives, keys, harmful potions, known stairs, the Amulet)
- [x] Starting and ending a game by touch, every game (docs/design/mobile-play.md, "Starting and ending a game"): a random name ready on the start screens; typed confirmations as buttons (DCSS "quit", Sil-Q and Angband "@"); death menus led by Back to title / New game; NetHack's tombstone, "Goodbye" and scores restored (the window port now marks its windows up); Rogue's and NetHack's scores on the start screen; dead savefiles labelled as such; e2e plays each game's start and end by touch alone (emulated phone)
- [ ] Tune default map size, dock contents and fan timing from real-phone feedback (continuing)
- [ ] iPhone: one-time "Add to Home Screen" hint for full screen
- [x] Update safety: build reads upstream's Makefile; drift check; weekly canary against latest release and development branch
- [ ] Before the next minor Brogue release: decide whether to keep the previous build playable for unfinished saves
- [x] Played on a physical iPhone (iOS Safari); compatibility table updated
- [ ] Test on Android Chrome
- [ ] Test Firefox and desktop Safari
- [ ] Measure peak memory and startup time on a mid-range phone
- [x] Promoted to `playable` (played on a physical iPhone, November 2026)

## Phase 4 — Dungeon Crawl Stone Soup ✅ playable

- [x] Feasibility report (prior WASM work, console vs local tiles vs WebTiles, prompts and menus): docs/games/dcss-feasibility.md
- [x] License/provenance report, including bundled libraries, the WebTiles client and the DejaVu fonts (license extracted from the fonts at build time)
- [x] Native build, then WASM build: 0.35.0 built unmodified by upstream's own Makefile (cross-compiling mode); headless WebTiles with the socket replaced by the worker; no patches
- [x] Upstream's own WebTiles client, version-matched, in a frame (ADR 0012); start screen for saved and new characters
- [x] Saves in IndexedDB (IDBFS autoPersist), export/import; `.cs` saves interchangeable with desktop DCSS 0.35
- [x] Phone layout: status band, stats drawer, minimap popup button, full-frame popups and menus, shorter message pane, long-press to describe a square
- [x] Action structure for DCSS's ~70 commands: six-button dock with long-press fans, thumb pad with Run latch, context docks (menus, --more--, yes/no, item prompts, text, targeting, level map), full palette (docs/design/mobile-play.md#dcss)
- [x] Message log from DCSS's message stream (colours, rollbacks)
- [x] The map glides with each step and follows the finger, instead of moving a whole square at a time (docs/design/mobile-play.md)
- [x] Touch controls from the controls audit (docs/design/controls-audit.md): combat dock when hostile monsters are in view (read from the client's own map, as upstream's monster list does; "Fire: *quiver*"; no Explore or Rest), stairs button from what is underfoot (Down/Up/Pray/Shop/Enter/Exit, else Travel), Orb or Zot → stairs first, Ability leads for non-casters, separate aim/look/direction docks, menu docks by tag (travel, pick up and multi-select, spells and abilities, yes/no with Always), Str/Int/Dex buttons at level-up, Attack latch (Ctrl+direction), quiver cycling, add macro, save now
- [x] Engine conformance: key coverage against `cmd-keys.h` (and the keys prompts read themselves); upstream drift check (including what the touch controls read); native (clang + libc++) vs WebAssembly replay of seeded games through the same platform interface, message for message
- [x] e2e: desktop (new character, auto-explore, log, menus, save, reload, continue) and phone (tap creation, status drawer, dock, fans, stairs button, look dock, Attack latch, Ability for a Fighter, travel menu dock, combat dock when a monster comes into view)
- [x] CI build (cached), weekly canary for both games
- [x] Confirm Brogue CE needed no DCSS-specific changes (shared code changed only to register the adapter; one e2e file renamed)
- [x] Pinch zoom of the map on phones
- [x] The skill menu, lists, questions, one-key prompts and typed answers as native dialogs (setting *Menus*; the skill menu always: upstream's web client draws nothing of it); buttons for menus, descriptions and prompts read from upstream's own key help
- [x] What the engine knows of itself for the dock (spells, abilities, items here, the way out of the dungeon): `port/rogue-archive-state.cc`, read only
- [x] A game in progress is kept when the page is left, hidden or closed: upstream's own save, as its Android build makes it when the app goes to the background
- [x] Progress screen while DCSS starts (first launch builds its caches); character creation in one column on phones
- [x] DCSS's level and database caches built at build time and shipped (first launch ~1 s instead of a minute on phones; building them crashed iOS Safari)
- [ ] Test on physical phones, Firefox and Safari; measure memory and startup
- [x] Promoted to `playable` (played on a physical iPhone, November 2026)

## Phase 6a — Sil-Q ✅ playable

- [x] Feasibility report: docs/games/sil-q-feasibility.md
- [x] License/provenance report (GPL-2.0-only of upstream's GPL-2.0-or-Angband-licence offer; graphics, sounds and fonts with other terms not shipped)
- [x] WASM build of v1.5.0 with no patches: a browser display module for Sil's term interface, selected through upstream's unchanged `main.c`
- [x] Shared terminal renderer for text-grid games (`packages/term-view`, MIT): views, follow-the-player map, hit-testing, tap/long-press/pan/pinch
- [x] Saves in IndexedDB (lib/save, apex, user), export/import; savefiles interchangeable with desktop Sil-Q 1.5
- [x] Tiles: Sil-Q's own MicroChasm tileset (Display setting), drawn as upstream's X11 build composes it
- [x] Phone layout: status band, map around the player with pinch zoom, lists as tappable sheets
- [x] Context docks: title and creation choices as buttons, saved characters as Continue buttons, item prompts (letters, then named items), -more-, yes/no, direction, look/target, text, menus
- [x] Message log (Sil's repeated messages merged, not duplicated)
- [x] Touch controls from the controls audit: docks per situation (exploring, monsters in view, adjacent, low health) and context leads (stairs, forge, object or Iron Crown underfoot, fleeing with a Silmaril, an affordable ability) from new read-only snapshot fields; song prompt as song buttons; a target offered only at aim prompts; long-press looks at the pressed cell; status band shows stealth, song, hunger and conditions; buttons keep their meaning under the hjkl/Angband keysets (Sil's keymap bypass)
- [x] Menus, questions and texts as sheets, from the engine's own description of what it asks (`port/ask.c`, no patch): item prompts, the pack and gear with each item's actions, songs, abilities, points, options, knowledge, smithing as a readable page, amounts, typed answers, texts
- [x] Hiding the page saves the game with Sil's own save (not in the tutorial); a page closed in the background is continued where it was
- [x] Second controls audit (December 2026): waits told by the engine, not by text; buttons only when they can do something; chests, bones, hunger, skill points, pages of Sil's own
- [x] Engine conformance: key coverage against `process_command` and the keymaps; native vs WebAssembly replay of seeded games (screens, messages and savefiles identical)
- [x] e2e: desktop (new character, item prompt, log, save, reload, continue) and phone (title buttons, tap creation, item dock, palette, continue; tutorial: leads, song buttons, status band, direction dock, long-press look)
- [x] CI build, deploy, weekly canary
- [x] The character sheet, a new character's history and body, and the pages about a dead character as dialogs in full-size text
- [ ] Test on physical phones, Firefox and Safari
- [x] Promoted to `playable` (played on a physical iPhone, November 2026)

## Phase 6b — Rogue 5.4.4 ✅ playable

- [x] Feasibility report: docs/games/rogue-feasibility.md
- [x] License/provenance report (BSD-3-Clause 5.4.4 source release, three notices retained)
- [x] WASM build with no patches: a small curses written for the port (windows as data, as Rogue needs), a browser `config.h`, the browser's "user" for the home directory, emulated K&R function pointer casts
- [x] Shared start screen for games started by name (`packages/start-screen`, MIT); curses standout as reverse video in `packages/term-view`
- [x] Saves in IndexedDB (/rogue: savefiles, scoreboard), export/import; classic semantics (saved with S, removed on restore)
- [x] Phone layout: status band, map around the hero with pinch zoom, lists as tappable sheets, long-press to identify a symbol
- [x] Context docks: --More--, scores, yes/no, direction, item prompts, lists, text
- [x] Map leads from new read-only fields (stairs, Amulet, hunger, object underfoot, armour, hallucination) and the screen: one-tap "Fight ↖B", Throw at a floating eye, Take off near an aquator; Search/Rest ×10 and the careful run in the Search fan; item lists shown at once from the dock
- [x] The engine says what it is waiting for (functions wrapped at link time, no patches): questions, the pack, options, Discoveries, help and the end of a game as dialogs
- [x] The game in progress is kept when the page is hidden, closed or dropped (Rogue's own save on a dropped line), and gone when the game ends
- [x] Engine conformance: key coverage against `command.c`; native vs WebAssembly replay (screens, scoreboard and savefiles identical)
- [x] e2e: desktop (moves, inventory, item prompt, log, save, reload, continue) and phone (band, pad, dock, sheet, direction prompt)
- [x] CI build, deploy, weekly canary
- [x] Display: Tiles setting (CC0 RLTiles-based tiles from crawl/tiles, pinned; each tile listed in LICENSES.md)
- [x] Display: 1-Bit setting (Kenney's CC0 1-Bit Pack, pinned by SHA-256; one sheet cut and tinted in the page)
- [ ] Test on physical phones, Firefox and Safari
- [x] Promoted to `playable` (played on a physical iPhone, November 2026)

## Phase 6c — HyperRogue 13.1s ✅ playable

- [x] Feasibility report: docs/games/hyperrogue-feasibility.md
- [x] License/provenance report (GPL-2.0-or-later; built-in font table from DejaVu Sans Bold; music and sounds not shipped)
- [x] WASM build with no patches: upstream's own web build (`hyperweb.cpp`), saving and config switched on with upstream's `CAP_` switches, a fixed command line; pinned zlib built from git
- [x] Runs on the page (not a worker): canvas sized to the shell's area at up to 2x device pixels; listeners removed and the GL context released on exit
- [x] Touch play modelled on upstream's mobile version: tap to move, slide to choose, long-press for help; dock (centre, wait, target, quest, menu) and thumb pad
- [x] Contextual touch controls (controls audit): Aim toggle with a ranged orb (upstream's "touch for ranged" mode) and the orb a tap would use; Inspect ("touch for info"); crossbow Fire toggle with Esc relabelled; Drop only with Dead Orbs; Orbs `i` in Orb Strategy; Mark `m` in the Minefield; `t` only with strong wind; Orb of Safety hint; Wait only on the pad
- [x] The game's menus, help, overview, scores and lists as sheets on phones (from its own structures; settings: or as the game draws them, no smaller than 12 px); a dock for the guided tour and for each kind of drawn screen; Orb Strategy mode built in; the game's own Quit leaves
- [x] Leaving says what becomes of the game (Orb of Safety, casual mode's checkpoints, recorded or not) and frees the engine
- [x] Score file and config in IndexedDB; the Android app's background save when the page is left; export/import (desktop `hyperrogue.log`)
- [x] Message log from the game's own log
- [x] Engine conformance: key coverage against `control.cpp`, `quit.cpp`, `tour.cpp` and the handlers behind the sheets, upstream drift, native vs WebAssembly seeded games (3 seeds × 400 turns identical)
- [x] e2e: desktop (start, moves, quest screen, log, score file import kept across reloads) and phone (dock, tap to move, long-press help, Inspect mode, pad, sheets, a typed value, Orb Strategy mode, the guided tour, the game's own Quit)
- [x] CI build, deploy, weekly canary
- [ ] Explain seed 7's divergence (one monster's tie-break after 324 turns)
- [ ] Measure frame rate on physical phones; test on Firefox and Safari
- [x] Promoted to `playable` (played on a physical iPhone, November 2026)

## Phase 6d — NetHack 5.0.1 🟡 experimental

- [x] Feasibility report: docs/games/nethack-feasibility.md
- [x] License/provenance report (NetHack General Public License for the game, its data and its tiles; Lua MIT)
- [x] WASM build: upstream's own web build (`make CROSS_TO_WASM=1`, the shim window port) from the pinned release; small patches to its web files (quitting character creation; recovering a game); `TILES_IN_GLYPHMAP` and upstream's generated `tile.c`, as its tile ports
- [x] Window port in the worker, answering the shim's calls as tty draws them: map, message line, two status lines, menus and text windows (paged, tty's keys), prompts, typed lines and extended commands, map clicks
- [x] Text or NetHack's own tiles (upstream's `tile2bmp` sheet)
- [x] Phone layout: status band (this turn's messages, up to three lines), map following the hero (pinch, drag), menus and text windows as large tappable sheets
- [x] Controls audit and design (docs/design/nethack-controls.md): the game's own context menus first
- [x] Map gestures: tap a cell (NetHack's `mouseaction`: travel, move, attack, open), tap the hero (`#herecmdmenu`), long-press next to the hero (`#therecmdmenu`), long-press farther away (farlook); the mouse buttons bound in `~/.nethackrc`
- [x] Context-aware dock from read-only glue (what the player sees and knows): exploring (a lead for stairs, objects, altars, fountains, thrones, hunger, shops, burden, Enhance), fighting (one-tap Fight and Fire at the monster, Cast or Zap, Quaff, Elbereth), trouble (Pray, Quaff, Elbereth, Flee)
- [x] Prompt docks: yes/no answers; item prompts (the suitable items at once, or a button each for up to three); directions (At the monster, self, up, down); positions (Select, Monster, Stairs, Yourself, tap to choose); the Elbereth engraving answered; --More-- continues by itself unless set to wait
- [x] Saves and scores in IndexedDB; save and continue as the same character; export/import
- [x] A game in progress is kept when the page is left, hidden or closed: NetHack's own checkpoint and `SELF_RECOVER`
- [x] Menus, questions, typed answers, extended commands and texts as native dialogs (setting *Menus*)
- [x] Engine checks: upstream drift (shim calls, formats, structures); a game played under Node with the port's window port (creation, map, status, inventory, save, continue)
- [x] e2e: desktop (creation, map and status, inventory, tiles, save and continue after reload) and phone (creation by taps, band, sheets, dock, travel by tap, tiles; tap the hero, long-press, item buttons, travel by position, Elbereth)
- [x] CI build, deploy, weekly canary (latest release and the NetHack-5.0 branch)
- [x] Command coverage: every command NetHack offers is in the command list
- [ ] Native vs WebAssembly comparison of seeded games
- [ ] Test on physical phones, Firefox and Safari
- [ ] Promote to `playable` once the above pass

## Phase 6e — Angband 4.2.6 🟡 experimental

- [x] Feasibility report: docs/games/angband-feasibility.md
- [x] License/provenance report (GPL-2.0-only of upstream's GPL-2.0-or-Angband-licence offer; two BSD-licensed files' notices shipped; each tileset checked against `docs/copying.rst`: Adam Bolt's shipped, Gervais' held back, Shockbolt's excluded by its terms, Nomad's and the 8x8 set excluded for want of terms; sounds and fonts not shipped)
- [x] WASM build of 4.2.6 with no patches: a browser display module for Angband's term interface (text and tiles), selected through upstream's unchanged `main.c`; source list from upstream's `src/Makefile.inc`
- [x] Angband's own savefile menu at start (new character, or continue one); new characters' savefiles named after them; save and quit returns to that menu
- [x] Saves, scores, character dumps and pref files in IndexedDB; export/import (desktop 4.2 savefiles)
- [x] Tiles: Adam Bolt's 16x16 tiles through Angband's own graphics mode (Display setting, switched at the next wait for input as upstream's SDL2 front end does)
- [x] Mouse: clicks are Angband's own (menus pick the row; on the map, walk or travel there; right-click context menus)
- [x] Phone layout: status band (health, mana, level, depth, Angband's status line, message line), map around the player with pinch zoom, lists as tappable sheets
- [x] Context docks: the savefile menu's rows, creation choices, -more- and "press any key" pages, yes/no, direction, aim (closest, choose a target, at the target), look/target, item prompts (items by name, the other lists), stores (buy, sell, wares), text, menus
- [x] Map dock from read-only snapshot fields: leads for stairs, a shop entrance and objects underfoot; one-tap Fire at the nearest monster (or Throw) and Attack an adjacent one; Cast for casters; healing first at low health; Open for an adjacent door; tap to travel, long-press to look
- [x] Message log (Angband's repeat counts merged, not duplicated)
- [x] Engine conformance: key coverage against `ui-game.c`'s command tables and `pref.prf`'s keymaps in both keysets; native (Clang) vs WebAssembly replay of seeded games (screens, tiles, RNG state, messages and savefiles identical: creation, the town and a store, the dungeon, travel and look by mouse, tiles, save and quit, continue)
- [x] e2e: desktop (creation, item prompt, inventory, travel by click, log, save and quit, reload and continue, tiles) and phone (creation by taps, band, dock, item buttons, travel by tap, long-press look, tiles, save and continue; one-tap attack; landscape rails); the leave dialog
- [x] CI build, deploy, weekly canary (latest release and `master`)
- [x] Menus, questions and texts as sheets, from the engine's own description of what it asks (`port/ask.c`, no patch): creation, the pack with each item's menu, shops and the home, spells, options, knowledge, amounts, typed answers, texts
- [x] Hiding the page saves the game with Angband's own save; a page closed in the background is continued where it was
- [x] Second controls audit (December 2026): waits told by the engine, not by text; buttons only when they can do something; hunger, study, chests, traps, veins, stealing; Angband's own auto-explore and auto-more as settings, off
- [x] The character sheet (creation and death included) and the help as dialogs in full-size text
- [ ] David Gervais' 32x32 tiles, once the terms of the artists whose tiles the sheet adds are confirmed
- [x] A readable phone view of stores (a sheet); other full-screen pages are shown whole, with their choices as buttons, and zoom with a pinch
- [ ] Test on physical phones, Firefox and Safari
- [ ] Promote to `playable` once the above pass

## Phase 6f — Cataclysm: DDA 0.I-1 🟡 experimental

- [x] Feasibility report: docs/games/cataclysm-dda-feasibility.md (upstream's own Emscripten build)
- [x] License/provenance report (CC BY-SA 3.0 code and data; fonts OFL/Apache; third-party code and Emscripten ports permissive, notices shipped; the two default tilesets shipped under CC BY-SA 3.0, the others left out for size; no sound or translations)
- [x] WASM build of 0.I-1 with upstream's Makefile (`make NATIVE=emscripten`) and data packing (as `prepare-web.sh`); Emscripten ports from git where archive downloads are blocked
- [x] Runs on the page (SDL2/WebGL, JSPI); keys from the shell on a private element; upstream's mouse
- [x] Read-only view through link-time wrappers: keybinding context, in game / main menu, player position, screen text (curses and ImGui), message log
- [x] Saves in upstream's IndexedDB mount; saved when the page is hidden, as upstream's Android build; Save and leave; export/import of the user directory
- [x] Engine conformance: key coverage against keybindings.json, upstream drift, runtime contents
- [x] e2e: desktop (Play Now!, move, inventory, log, save, reload, continue) and phone (a game by touch from the main menu to Save and leave and Load; saved when hidden; Text display)
- [x] CI build, deploy, weekly canary (latest release and `master`)
- [x] UI inventory for the phone design: games/cataclysm-dda/UI-INVENTORY.md
- [x] Phone controls driven by the game: its menus, questions, prompts and item lists as sheets, its main menu's tabs and each screen's own commands as buttons, commands for the moment, the map across the width with a status strip, tap, long press, drag and pinch
- [ ] Native vs WebAssembly equivalence (upstream's test suite under Node; see PORTING.md)
- [x] Memory, measured phase by phase (tests/memory-profile.mjs) and cut: start-up peak 3.3 GB → 0.56 GB, WebAssembly heap 1.09 GB → 0.58 GB (constructors out of line, no kept download copies, WebGL renderer by default, smaller memory settings; BUILDING.md, PORTING.md)
- [x] Memory for phones: 2.1 → 1.1 GB at the peak in WebKit with tiles, 1.9 → 1.1 GB in text (JSPI and WebAssembly exceptions, map generators and tile textures made when needed, no JSON cache); needs iOS 27, Chrome 137 or Firefox 153
- [x] Starts and plays on an iPhone 15 Pro (iOS 27, Safari), Text and Tiles
- [ ] A long game on real phones: memory, load time, late-game screens
- [x] In the library as `experimental`
- [x] Everything the sidebar says as a dialog, readable upright and sideways (press the status)

## Phase 6g — DRL 0.10.12c 🟡 experimental

- [x] Feasibility report: docs/games/drl-feasibility.md (FreePascal 3.3.1's wasm32-wasip1 target, an exact commit built from source; Emscripten links its objects with Lua 5.1; branchful exceptions with Asyncify)
- [x] License/provenance report (GPL-2.0 code and in-repository data; FPC Valkyrie and Lua MIT; FreePascal's RTL LGPL with its static-linking exception; CC BY-SA 4.0 art shipped with the Tiles display only, with attribution and the licence text; SDL 3 and SDL3_image zlib; music and sounds not in upstream's repository, not shipped)
- [x] Pinned, reproducible build (`pnpm build:drl`): DRL itself with one small patch (a save while the game goes on); patches to the FreePascal compiler (C varargs on wasm32), FPC Valkyrie (FreePascal 3.3's `TAnsiStringArray`) and Lua (64-bit `lua_Integer`, as on the desktop); the WADs built by upstream's `drlwad` run in WebAssembly (Lua bytecode records word sizes), without images, sounds and music
- [x] Console mode through our own curses (upstream's Linux console driver, a Unix build): worker plus terminal renderer, idle sleeps that wait for a key
- [x] DRL's own main menu as the launcher; saves (user/drl) in IndexedDB, settings and the first-run marker kept beside them, the log in memory; Save and leave from any screen (DRL's Save & Quit, asked of the engine); a hidden page keeps a save, so a page the browser closed continues where it was; export/import of the DRL folder
- [x] Phone layout: status band from DRL's HUD and its message lines, map around the player with pinch and drag; DRL's menus, lists, questions and texts as sheets from the engine's own structures (or as DRL draws them, tappable); a dock that follows the engine's state (what is underfoot, doors, stairs, ammunition, enemies in view, med-packs, quick slots); long-press look; landscape rails
- [x] Message log from DRL's message rows
- [x] Engine conformance (`pnpm test:engine:drl`): key coverage against `drlkeybindings.pas` and Valkyrie's curses driver; upstream drift (38 files, the graphical mode's included); native (Linux, the same FreePascal and curses) vs WebAssembly replay of a seeded game and of continuing its save, with saves kept on the way (80 screens identical)
- [x] e2e: desktop (a new game through DRL's menus, walk, inventory, look, Save & Quit, reload, continue, export) and phone (all by taps: start, band, pad, dock, items and quick slots, Save & Quit, continue; leaving from a full screen; a page closed in the background and continued; an abandoned run; menus as the game draws them; landscape rails)
- [x] Memory and load time in Chromium and WebKit (BUILDING.md): the module's memory stays at 16 MB; the page's process about +60 MB (Chromium) and +90 MB (WebKit) over the library page; first screen in under 0.7 s locally
- [x] CI build, deploy, weekly canary (latest release and `development`)
- [ ] Death and the mortem by touch, in an e2e test (played by hand in WebKit at phone size: the mortem and the scores as sheets, back to the main menu, no game to continue; no automated test)
- [x] DRL's graphical mode as a Display setting (Tiles; Text stays the default; applies at the next launch): the same objects linked with Emscripten's SDL 3 and SDL3_image (built from source), found by Valkyrie's run-time loaders by name; an OpenGL 3.3 to WebGL 2 bridge (shaders rewritten at compile time, texture buffers emulated; DRL and Valkyrie unpatched); on the page's main thread with Asyncify; its own data package with the art. Rendering checked against a native build of the same seed in headless Chromium and WebKit (screenshots in `games/drl/tests/gate/`); the text DRL draws read back for contexts, the dock, the status band and Save & Quit; taps as DRL's mouse; unit and e2e tests (desktop and phone); memory and sizes in BUILDING.md
- [ ] Tiles on a physical iPhone (memory: Safari's tab limit) and an Android phone (ANGLE's Vulkan back end: see the feasibility report); turning the phone (DRL's window is sized at launch)
- [x] Played on a physical iPhone (iOS Safari) in the Text display
- [ ] Android Chrome, Firefox and desktop Safari
- [x] `experimental`: the definition of done met, with a cover captured from the Tiles display
- [ ] `playable` once Tiles has been played on a physical phone and death and the mortem have an e2e test by touch

## Phase 6h — Infra Arcana 24.0.0 ✅ playable

- [x] Feasibility report: docs/games/infra-arcana-feasibility.md
- [x] License/provenance report (AGPL-3.0-or-later code and data; tinyxml2 zlib, mINI MIT; the map tiles as part of the game; no logo, fonts or sounds shipped)
- [x] Pinned, reproducible build of the unpatched source with the port's own display layer (`pnpm build:infra-arcana`), in a worker with Asyncify
- [x] Everything the page shows comes from the game's own screens as data: dialogs, the dock, the status band, the message log
- [x] Upstream's save on the stairs, and the level in progress kept after each turn (the suspended engine, 2.0–2.2 MB in IndexedDB), used once and deleted when the game is over; export/import of both
- [x] Phone layout: the map around the character, a status band, dialogs for every menu, list, question and text, a direction pad wherever a direction is asked, landscape
- [x] Engine conformance (`pnpm test:engine:infra-arcana`): key coverage, upstream drift, upstream's own 168 test cases in WebAssembly, native vs WebAssembly (random keys, two bot games of 6000 turns, a save on the stairs loaded by the other build), a level in progress resumed at five moments
- [x] e2e: desktop (a character by keyboard, stairs, Resurrect, a page that vanishes, a level carried to another browser, full storage) and phone (character creation to death and a new game by taps, every page, spells, a hidden page, menus as the game draws them)
- [x] CI build, deploy, weekly canary (latest release and `main`)
- [x] Tiles: the game's own, as a Display setting that can be changed while playing, coloured and outlined by upstream's rules; shipped as part of the game under its licence
- [ ] Sounds whose licences allow it
- [x] Played on a physical iPhone (iOS Safari): `playable`
- [ ] Android Chrome, Firefox and desktop Safari

## Phase 6i — IVAN 0.60 🟡 experimental

Brought forward at the owner's request.

- [x] Feasibility report: docs/games/ivan-feasibility.md
- [x] License/provenance report (GPL-2.0-or-later code, scripts and graphics; one font CC BY-SA 3.0; no music or sounds)
- [x] Pinned, reproducible build with the port's own window and input (`pnpm build:ivan`), in a worker with Asyncify; seven patches for crashes, three of them upstream's own from after the release
- [x] What the game asks as data: lists, menus, questions, directions, places, texts, numbers, messages, the panel's status, and what is around the character as the player sees it
- [x] Saves stored before the page hears of the next question; the game kept with its own autosave when the player pauses, and gone on with at once; export/import
- [x] Phone layout: the map around the character, a status band, a dock for each moment, dialogs for every menu, list, question, text and number, the character with every limb, landscape
- [x] Engine conformance (`pnpm test:engine:ivan`): known questions, key coverage, upstream drift, native vs WebAssembly (scripts, and games played by chance), saves in both directions, keeping changes nothing
- [x] e2e: desktop (a new game, walking, save and quit, reload, continue; a closed page; another browser; full storage; an error in the engine) and phone (creation to death and a new game by taps, every page, a hidden page, menus as the game draws them)
- [x] Late places with a private wizard build and only the page's buttons (docs/contributing/late-game-testing.md)
- [x] CI build, deploy, weekly canary (latest release and `master`); a cover
- [ ] Played on a physical phone: comfort, memory (WebKit on Linux peaks at 806–840 MB) and the depth of calls; `playable` after that
- [ ] Android Chrome, Firefox and desktop Safari
- [ ] Small pictures of the items in the lists

## Phase 6j — Umoria 5.7.15 🟡 experimental

- [x] Feasibility report: docs/games/umoria-feasibility.md
- [x] License/provenance report (GPL-3.0-or-later; no graphics, sounds or libraries)
- [x] Pinned, reproducible build of the unchanged source with the port's own terminal (`pnpm build:umoria`), in a worker with Asyncify
- [x] What the game asks as data: items, spells, directions, shops, haggling, texts, counts, lists; the character and what is around it, as the player sees it
- [x] Saves: a file for each character in the game's own format; the game in progress kept at every command and gone on with at once; export/import; permadeath as in the original
- [x] Phone layout: the map around the character, tap to step and to walk, a status band, a dock for each moment, dialogs for every list, question, shop and bargain, landscape; the original screen on a desktop, both key sets
- [x] Engine conformance (`pnpm test:engine:umoria`): known questions, key coverage, upstream drift, native vs WebAssembly (scripts, and games played by chance), saves in both directions, keeping changes nothing, the Balrog slain
- [x] e2e: desktop (a new game, walking, save and quit, a closed page, both key sets, a shop, another browser, full storage, an error in the engine) and phone (creation, a shop and a bargain, every page, a fight to the death and a new game by taps, a hidden page, menus as the game draws them)
- [x] Late places with the game's own wizard mode and only the page's buttons (`e2e/late-game.mobile.spec.ts`)
- [x] CI build, deploy, weekly canary (latest release and `master`); a cover
- [ ] Played on a physical phone, a long game above all: comfort, haggling; `playable` after that
- [ ] Android Chrome, Firefox and desktop Safari
- [ ] Saves exchanged with upstream's own downloads

## Phase 6k — NLarn 0.8.1 🟡 experimental

- [x] Feasibility report: docs/games/nlarn-feasibility.md
- [x] License/provenance report (GPL-3.0-or-later, with GLib under the LGPL): everything compared with the original Larn, whose terms allow no profit; 24 levels, 34 rumours, the introduction and about 150 texts left out and written anew
- [x] Pinned, reproducible build with the port's own terminal and the real GLib (`pnpm build:nlarn`), in a worker with Asyncify; seven patches for crashes and endless running
- [x] What the game asks as data: lists, menus, questions, targets and places, texts, numbers, messages, spells; the character, the time left and what is around, as the player sees it
- [x] Saves: a file for each character in the game's own format; the game in progress kept when the player pauses and gone on with at once; the game's settings, the hall of fame and memorials; export/import; permadeath as in the original
- [x] Phone layout: the map around the character, tap to step and to travel, a status band with the time left, a dock for each moment, dialogs for every list, question, shop and building, landscape; the original screen on a desktop
- [x] Engine conformance (`pnpm test:engine:nlarn`): known questions, key coverage, upstream drift, the port's levels in the game, native vs WebAssembly (scripts, and games played by chance), saves in both directions, keeping changes nothing, three games won
- [x] e2e: desktop (a new game, walking, save and quit, a closed page, the mouse, a shop, the settings, another browser, full storage, an error in the engine) and phone (creation, the town, every building, every page, a fight to the death and a new game by taps, a hidden page, menus as the game draws them)
- [x] Late places with the game's own wizard mode and only the page's buttons (`e2e/late-game.mobile.spec.ts`)
- [x] CI build, deploy, weekly canary (latest release and `master`); a cover
- [ ] Played on a physical phone, a long game above all; `playable` after that
- [ ] Android Chrome, Firefox and desktop Safari
- [ ] Saves exchanged with upstream's own downloads
- [ ] Translations: upstream's belong to the texts that were left out

## Phase 5 — First public release

- [ ] Pages deployment verified at the real URL
- [x] At least one game `playable`
- [ ] Device compatibility matrix filled from real devices

## Phase 6 — Catalog expansion (after DCSS)

~~Sil-Q~~ (Phase 6a) → ~~Rogue 5.4.4~~ (Phase 6b) → ~~HyperRogue~~ (Phase 6c) → ~~NetHack 5.0.1~~ (experimental, Phase 6d) → ~~Angband 4.2.6~~ (experimental, Phase 6e) → ~~DRL 0.10.12c~~ (experimental, Phase 6g) → ~~Cataclysm: DDA 0.I-1~~ (experimental, Phase 6f) → ~~Infra Arcana 24.0.0~~ (Phase 6h) → ~~IVAN 0.60~~ (experimental, Phase 6i) → ~~Umoria 5.7.15~~ (experimental, Phase 6j) → ~~NLarn 0.8.1~~ (experimental, Phase 6k).
Nothing else is planned at the moment; candidates that were looked at are in the [plan, §12.14](docs/plan/implementation-plan.md#1214-umoria-and-nlarn).
Dropped: Shattered Pixel Dungeon (December 2026). Its licence would allow a port, but its author asks people not to use generative AI for their own versions of it, and the ports here are written with it ([plan, §12.11](docs/plan/implementation-plan.md#1211-shattered-pixel-dungeon-dropped)).
Watchlist: ToME (asset licensing), GearHead (noncommercial assets).
