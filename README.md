<p align="center"><img src="docs/brand/lockup.png" alt="Rogue Archive" width="480" /></p>

# Rogue Archive

**Classic roguelikes, playable in your browser.** Landmark games of the genre, compiled from their original source code. No account, no installs, no backend. Games run on your device, and saves stay in your browser unless you export them.

| Game | Status | Notes |
|---|---|---|
| [Brogue: Community Edition](games/brogue-ce/PORTING.md) 1.15.1 | **Playable** | Text, tiles and hybrid display; keyboard, mouse and touch; local saves with export/import; offline. |
| [Dungeon Crawl Stone Soup](games/dcss/PORTING.md) 0.35.0 | **Playable** | The official WebTiles interface (tiles or text); keyboard, mouse and touch with a phone layout; local saves with export/import; offline. |
| [Sil-Q](games/sil-q/PORTING.md) 1.5.0 | **Playable** | Sil's own 80×24 text interface; keyboard and touch with a phone layout (map around the player, item prompts and lists as buttons); local saves with export/import; offline. |
| [HyperRogue](games/hyperrogue/PORTING.md) 13.1s | **Playable** | Upstream's own web version with saving switched on; the hyperbolic plane drawn with WebGL; keyboard, mouse and touch modelled on its mobile version; score file export/import; offline. |
| [Rogue](games/rogue/PORTING.md) 5.4.4 | **Playable** | The 1980 original's BSD-licensed 5.4.4 release on its own 80×24 screen; keyboard and touch with a phone layout; local saves with export/import; offline. |
| [NetHack](games/nethack/PORTING.md) 5.0.1 | **Experimental** | Upstream's own WebAssembly build; NetHack's terminal interface as tty draws it, the map in text or NetHack's own tiles; keyboard, mouse and touch with a phone layout (menus as sheets); local saves with export/import; offline. Touch controls are a first version. |
| [Angband](games/angband/PORTING.md) 4.2.6 | **Experimental** | Angband's own 80×24 interface, the map in text or Adam Bolt's tiles (Angband's graphics mode); keyboard, mouse (click to travel) and touch with a phone layout (map around the player, item prompts, stores and menus as buttons); local saves with export/import; offline. |
| [DRL](games/drl/PORTING.md) 0.10.12c | **Experimental** | Built from DRL's FreePascal source; its console (text) mode or its own graphical mode with its CC BY-SA sprites (Tiles); keyboard, mouse (Tiles) and touch with a phone layout; local saves with export/import; offline. |
| [Cataclysm: Dark Days Ahead](games/cataclysm-dda/PORTING.md) 0.I-1 | **Experimental** | Upstream's own web build, tiles or text; keyboard, mouse and touch with a phone layout (menus and item lists as sheets); local saves with export/import; offline. Large: needs a recent browser (Chrome or Edge 137, Safari 27, Firefox 153) and about 1 GB of memory. |
| [Infra Arcana](games/infra-arcana/PORTING.md) 24.0.0 | **Playable** | Upstream's C++ source without patches, the map in text or the game's own tiles (Display setting), without sound (the sound files have mixed licences); keyboard, mouse and touch with a phone layout (menus, items and questions as sheets); the level in progress is kept as well as upstream's own save; export/import; offline. |
| [IVAN](games/ivan/PORTING.md) 0.60 | **Experimental** | Upstream's C++ source with small patches for crashes, and the game's own graphics; no music or sounds (nobody states where they are from); keyboard, mouse and touch with a phone layout (menus, items and questions as sheets); the game in progress is kept and goes on by itself; export/import, also to 64-bit desktop builds; offline. |
| [Umoria](games/umoria/PORTING.md) 5.7.15 | **Experimental** | Upstream's C++ source without patches; the original 80×24 screen on a desktop; keyboard (both key sets), mouse and touch with a phone layout (map around the player; shops, bargains, items, spells and questions as sheets); the game in progress is kept and goes on by itself; export/import; offline. |
| [NLarn](games/nlarn/PORTING.md) 0.8.1 | **Experimental** | Upstream's C source; its own 90×28 screen on a desktop; keyboard, mouse (click to travel) and touch with a phone layout (map around the player; shops, buildings, items, spells and questions as sheets); the game in progress is kept and goes on by itself; export/import; offline. A changed version: levels, rumours and texts that come from the original Larn, whose terms allow no profit, are replaced by the port's own ([LICENSES.md](games/nlarn/LICENSES.md)). |

## How it works

- Each game is an independent package in `games/<id>/` that builds a **pinned upstream source** to WebAssembly and implements a small adapter contract (`packages/game-api`).
- The shared web app (`apps/web`, React + Vite) provides the library, launcher, in-game shell, touch controls, settings, save export/import and offline caching. It contains no game-specific logic.
- One tab plays a game at a time, Back never throws a running game away without asking, and a game that ended with the page says so when you return ([docs/architecture/game-api.md](docs/architecture/game-api.md)).
- The library is generated from [`games/catalog.json`](games/catalog.json), which is schema-validated in CI.
- The site is plain static files, deployed to GitHub Pages.

Read [docs/architecture/overview.md](docs/architecture/overview.md) for the details, and [docs/plan/implementation-plan.md](docs/plan/implementation-plan.md) for the full plan.

## Development

Requirements: Node ≥ 22.12, pnpm 10, git and python3 (for the Emscripten SDK, which the build installs into `~/.cache/rogue-archive`).

```sh
pnpm install
pnpm build:brogue        # build the Brogue CE WebAssembly runtime (≈1 min)
pnpm build:dcss          # build the DCSS WebAssembly runtime (≈15–20 min the first time; needs python3-yaml, libpng-dev)
pnpm build:sil           # build the Sil-Q WebAssembly runtime (<1 min)
pnpm build:rogue         # build the Rogue WebAssembly runtime (<1 min)
pnpm build:hyperrogue    # build the HyperRogue WebAssembly runtime (≈3 min the first time, then seconds)
pnpm build:nethack       # build the NetHack WebAssembly runtime (≈1.5 min)
pnpm build:angband       # build the Angband WebAssembly runtime (<1 min)
pnpm build:drl           # build the DRL WebAssembly runtime (needs fpc, clang, libx11-dev; builds FreePascal first)
pnpm build:infra-arcana  # build the Infra Arcana WebAssembly runtime (≈2.5 min)
pnpm build:ivan          # build the IVAN WebAssembly runtime (≈1.5 min)
pnpm build:umoria        # build the Umoria WebAssembly runtime (<1 min)
pnpm build:nlarn         # build the NLarn WebAssembly runtime (<1 min)
pnpm build:cataclysm-dda # build the Cataclysm: DDA WebAssembly runtime (≈45 min the first time, about 6 GB of memory)
pnpm stage:runtimes      # make built runtimes available to the web app
pnpm dev                 # http://localhost:5173
```

| Command | What it does |
|---|---|
| `pnpm build` | Validate the catalog, stage runtimes, production build into `apps/web/dist` |
| `pnpm preview` | Serve the production build |
| `pnpm typecheck` / `pnpm lint` / `pnpm format:check` | Static checks |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm e2e` | End-to-end tests (Playwright) against a production build at the Pages base path. Build first with `ROGUE_ARCHIVE_BASE=/rogue_archive/ pnpm build`. |

## Deployment

`.github/workflows/deploy.yml` publishes `main` to GitHub Pages after CI has passed for that commit. Each game's WebAssembly runtime is cached in CI under a hash of its directory and the toolchain, so a push rebuilds (and re-runs the engine conformance of) only the games it changed; deploy reuses those runtimes. In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**. See [docs/architecture/deployment.md](docs/architecture/deployment.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [porting playbook](docs/contributing/porting-playbook.md). Coding agents should start with [AGENTS.md](AGENTS.md).

## Licenses

Rogue Archive's platform code is [MIT](LICENSE). Every game keeps its own license; for example, the Brogue CE port is AGPL-3.0-or-later and its tile sheet is CC BY-SA 4.0. See each game's `LICENSES.md` and [licenses/THIRD_PARTY_NOTICES.md](licenses/THIRD_PARTY_NOTICES.md).
