# Third-party notices

## Games

| Game | Code | Assets | Report |
|---|---|---|---|
| Brogue: Community Edition 1.16 (`tmewett/BrogueCE` @ `66231522`) | AGPL-3.0-or-later; bundled cJSON (MIT) | `tiles.png`: CC BY-SA 4.0, © Brogue: Community Edition maintainers; originally by Antony Boucher, based on Oryx Design Lab's "Brogue Tiles" distributed with Brogue under the AGPL | [games/brogue-ce/LICENSES.md](../games/brogue-ce/LICENSES.md) |
| Dungeon Crawl Stone Soup 0.35.0 (`crawl/crawl` @ `c5371359`) | GPL-2.0-or-later, with GPL-compatible parts (BSD, MIT, public domain); bundled Lua (MIT), SQLite (public domain), PCRE (BSD), zlib; WebTiles client libraries jQuery 1.8.2, jQuery JSON, SimpleBar, focus-trap (MIT), RequireJS (MIT or new BSD) | Tiles: mostly public domain / CC0 (RLTiles and DCSS tile contributors); DejaVu fonts: Bitstream Vera license, DejaVu changes public domain | [games/dcss/LICENSES.md](../games/dcss/LICENSES.md) |
| Sil-Q 1.5.0 (`sil-quirk/sil-q` @ `09a53ab8`) | GPL-2.0-only (upstream offers GPL-2.0 or the Angband licence; distributed here under GPL-2.0) | None shipped (text display; upstream's tiles, sounds and fonts are left out) | [games/sil-q/LICENSES.md](../games/sil-q/LICENSES.md) |
| HyperRogue 13.1s (`zenorogue/hyperrogue` @ `5f3e6847`) | GPL-2.0-or-later (Zeno Rogue and contributors); zlib 1.3.2 (zlib licence) compiled in | Built-in font table rendered from DejaVu Sans Bold (DejaVu fonts licence); no music, sounds or font files shipped | [games/hyperrogue/LICENSES.md](../games/hyperrogue/LICENSES.md) |
| Rogue 5.4.4 (`Davidslv/rogue` @ `cf9bd26d`) | BSD-3-Clause (Toy, Arnold, Wichman; state.c/mdport.c Nicholas J. Kisseberth; xcrypt.c David Burren) | Optional tiles: CC0 (crawl/tiles export of Dungeon Crawl Stone Soup's tiles, based on RLTiles; Kenney's 1-Bit Pack 1.1) | [games/rogue/LICENSES.md](../games/rogue/LICENSES.md) |
| Infra Arcana 24.0.0 (`martin-tornqvist/ia` on GitLab @ `df8b0d64`) | AGPL-3.0-or-later (Martin Törnqvist); tinyxml2 (zlib) and mINI (MIT) compiled in | The game's map tiles, by Christopher Barrett (Oryx Design Lab) and others, as part of the game under its licence; upstream's logo, fonts and sounds are left out | [games/infra-arcana/LICENSES.md](../games/infra-arcana/LICENSES.md) |
| IVAN 0.60 (`Attnam/ivan` @ `810dbdb8`) | GPL-2.0-or-later (Timo Kiviluoto and contributors); FastNoise (MIT, Jordan Peck), fantasyname (public domain), PCRE2 (BSD-3-Clause), libpng and zlib compiled in | The game's graphics and scripts, under its licence; one font, `Font2.png`, CC BY-SA 3.0 from work by Neil Roy; sounds and music are left out | [games/ivan/LICENSES.md](../games/ivan/LICENSES.md) |
| Umoria 5.7.15 (`dungeons-of-moria/umoria` @ `624a051d`) | GPL-3.0-or-later (Robert A. Koeneke, James E. Wilson, Michael R. Cook and contributors) | None: the game is all text | [games/umoria/LICENSES.md](../games/umoria/LICENSES.md) |
| NLarn 0.8.1 (`nlarn/nlarn` @ `10fbe4a3`), changed: levels, some rumours and some texts are this port's own | GPL-3.0-or-later (Joachim de Groot and contributors; rivers and lakes from Dungeon Crawl Stone Soup, GPL-2.0-or-later); GLib 2.80.5 (`GNOME/glib` @ `6e92ab84`, LGPL-2.1-or-later), cJSON (MIT, Dave Gamble and contributors), zlib and xoshiro128** (public domain) compiled in | None: the game is all text | [games/nlarn/LICENSES.md](../games/nlarn/LICENSES.md) |

The complete corresponding source of each game build is this repository at the deployed commit, together with the upstream revision pinned in `games/<id>/upstream.env`. Each game's license texts are shipped next to its runtime (`runtime/<id>/<buildId>/licenses/`).

## Compiled into game runtimes

- **Emscripten** 6.0.13 runtime and system libraries: MIT / University of Illinois/NCSA Open Source License. Includes musl libc (MIT) and LLVM compiler-rt (Apache-2.0 WITH LLVM-exception).

## Bundled into the web app

| Package | License |
|---|---|
| React, React DOM | MIT |
| idb | ISC |
| Fraunces (via @fontsource-variable/fraunces; the wordmark only) | SIL Open Font License 1.1 |
| IBM Plex Mono (via @fontsource/ibm-plex-mono) | SIL Open Font License 1.1 |
| IBM Plex Sans (via @fontsource-variable/ibm-plex-sans) | SIL Open Font License 1.1 |

Build-time tools (Vite, TypeScript, ESLint, Vitest, Playwright, Zod for CI validation) are not distributed.
