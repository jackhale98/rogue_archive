# Updating a game

Never update automatically because upstream has new commits. An update is one reviewed PR per game.

## General process

1. Pick the new upstream **release** (not a floating branch). Read its changelog for breaking changes, save-format changes and platform-interface changes.
2. Re-check license files, asset licenses and the contribution policy. Update `LICENSES.md`.
3. Update `upstream.env` (tag and commit). If needed, update `tools/toolchain.env` in a separate commit, which means rebuilding every game that uses it.
4. Rebuild as CI will, with nothing left over from the old version (`ROGUE_ARCHIVE_CACHE` set to an empty folder; NetHack 5.0.1 dropped a download step that the old version's cache hid). Run the game's conformance checks, unit tests and e2e tests, and play a few turns by hand: save, reload, load.
5. Decide what happens to players' saves from the previous version, by opening one in the new build. Where the new version cannot open them, tell players first: put a `notice` in the game's catalog entry (one or two sentences, shown on its card, its page and under "Continue playing"), publish that, and publish the update after players have had time to finish. Remove the notice with the update.
6. Update the catalog (`version`, `sourceRevision`), docs, sizes and compatibility.

## What opens what

| Game | Older games in progress |
|---|---|
| NetHack | 5.0.0's open in 5.0.1 (checked: saves and games cut off mid-play). `tests/conformance/play.ts <dist> <older dist>` |
| HyperRogue | One format since 2011; scores and games kept with an Orb of Safety by 13.1p open in 13.1s (`e2e/hyperrogue.spec.ts`) |
| DCSS | Same `TAG_MAJOR_VERSION` (34 in 0.34 and 0.35): older saves are converted when they are opened, and cannot go back |
| Brogue CE | Only the same minor version (see below) |
| DRL | Only the same `VERSION_ENGINE_SAVE` and `VERSION_MODULE_SAVE` (`bin/data/*/main.lua`): 0.10.13 refuses 0.10.12's (Continue game then offers to delete the save or keep it; checked) |

## Brogue CE specifically

Brogue is the reference for how updates are made safe.

**New releases.** `.github/workflows/upstream-releases.yml` runs daily (and on demand): `tools/upstream-status.sh` compares each game's pin with upstream's latest release, as the game's own `scripts/upstream.sh` resolves `latest-release`. For each game that is behind it keeps one open issue labelled `upstream-release` ("[upstream] NetHack: 5.0.1 is out (we pin 5.0.0)"), which notifies the repository's watchers; a newer release retitles it, and updating the pin closes it. Run `tools/upstream-status.sh` locally to see the same comparison.

**Early warning.** `.github/workflows/upstream-canary.yml` runs weekly (and on demand) against Brogue's latest release and its development branch. It builds the port, runs engine conformance, the upstream-drift check and every e2e test, and never deploys anything. Run it locally with:

```sh
ROGUE_ARCHIVE_UPSTREAM_REF=latest-release pnpm canary:brogue   # or a tag, or master
```

**What can break, and what catches it:**

| Risk | Caught by |
|---|---|
| Upstream adds or moves source files (e.g. a vendored library) | Nothing to do: `build.sh` reads the source list and include paths from upstream's own Makefile |
| `struct brogueConsole` changes | Compile error (designated initializers) and the drift check |
| Copied code or values drift: `fontIndex`, screen geometry, tile-sheet layout and fit rules, hunger thresholds | `tests/conformance/upstream-drift.ts` names exactly what changed |
| On-screen strings the context-aware controls look for (`--MORE--`, targeting prompt, Yes/No) | Drift check, plus mobile e2e tests |
| New key commands | `key-coverage.ts` (every key code in `Rogue.h` must be reachable) |
| Level generation or rules compile differently in WASM | The new version's `test/seed_catalogs`, made by our engine and by native desktop Brogue, must be the same |
| Fields read for the status bar renamed | Compile error in `port/rogue-archive-platform.c` |

**Saves across versions.** Brogue loads saves from the same minor version (e.g. 1.15.1 → 1.15.2). Across minor versions (1.15 → 1.16) it refuses them with "This file is from version … and cannot be opened", so it doesn't crash, but players' unfinished runs can't continue. The conformance replay shows this: a fixture from the old version stops replaying in the new one, while native and WASM still agree with each other. When updating across a minor version:

- regenerate the fixtures in `tests/recordings` with the new version (play, save, export);
- choose between telling players in advance to finish their runs (the catalog's `notice`), or keeping the previous build playable alongside the new one for saves made in it (runtime builds are content-addressed, so two can coexist; this needs a small catalog/shell feature that doesn't exist yet).

**Tried in practice:** in November 2026 the development branch (60 commits past 1.15.1) failed to link because it added cJSON for a new config file. That led to reading sources from upstream's Makefile. After that fix it built and passed seed catalogs, key coverage, the drift check and all 19 e2e tests. Only the 1.15.1 save fixture failed to replay, as expected for a new minor version. The update to 1.16 in December 2026 went the same way: new fixtures, `SAVE_VERSIONS` in `adapter/constants.ts`, and Brogue's new settings file kept out of the saves. Upstream's own seed catalogs were not quite up to date (native Brogue differs from them too), so the check compares our engine with the native one.
