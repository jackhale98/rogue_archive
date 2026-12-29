# IVAN port — license and provenance report

This report covers every file the IVAN port distributes. It is an engineering record, not legal advice. Re-check it whenever the pinned upstream version changes.

**Summary:** the port ships the game's code, scripts and graphics under the game's own licence, the **GPL, version 2 or later**. One of its three fonts is under CC BY-SA 3.0. The music and the sounds are **not** shipped: some files carry somebody else's copyright notice, and nobody states a licence for the others. The code that plays music and the code that enlarges pictures are left out as well, because their licences do not go together (GPL 2 only, and GPL 3). The build downloads none of these. The complete corresponding source (upstream at the pinned commit, this directory and the build scripts) is published in this repository.

All statements are from upstream's own files at the pinned commit (`v060`, `810dbdb8`): `LICENSING`, `COPYING`, `MANUAL`, `Doc/Obsolete/AUTHORS`, the headers of the source files, and the project's history where that is said.

## What is shipped

| Component | Origin | Version | License | Notes |
|---|---|---|---|---|
| Game code (`Main/`, `FeLib/`) | https://github.com/Attnam/ivan | `v060` @ `810dbdb8f72e5929ed7930848ce37beb39b4a8f1` | GPL-2.0-or-later (`LICENSING`; the headers say "Copyright (C) Timo Kiviluoto / Released under the GNU General Public License") | Four documented patches ([patches/README.md](patches/README.md)). Compiled into `ivan.wasm`. |
| Random numbers (part of `FeLib/Source/femath.cpp`) | Same; © 1997 Makoto Matsumoto and Takuji Nishimura | As in the tag | GNU Library GPL, version 2 or later (header in the file) | The Mersenne Twister. Compatible with the GPL. |
| Scripts (`Script/`) | Same | Same | GPL-2.0-or-later (`LICENSING` and the files' own headers) | Unmodified, in `ivan-data.data`. |
| Graphics (`Graphics/`, without the fonts) | Same; by Tuukka Virtaperko and others | Same | GPL-2.0-or-later: see [The graphics](#the-graphics) | Unmodified, in `ivan-data.data`. |
| `Graphics/Font.png` | Same; from Shawn Hargreaves's Allegro (`MANUAL`: "font 1") | Same | As the game. Allegro's own terms let anyone use and share it without conditions ("gift-ware"). | The font the game uses unless told otherwise. |
| `Graphics/Font2.png` | Same; derived from work by Neil Roy | Same | **CC BY-SA 3.0** (`LICENSING`: "Font2.png was derived from the original work of Neil Roy. Both Font2.png and the original work use the same license.") | Origin: https://www.allegro.cc/forums/thread/610576. A choice in the game's configuration. Unmodified. |
| `Graphics/Font3.png` | Same; added with Font2 in 2018 (#450) | Same | As the game: no other statement | A choice in the game's configuration. |
| FastNoise | Same (`FastNoise/`); © 2017 Jordan Peck | As in the tag | MIT | `licenses/FastNoise-MIT.txt`. |
| fantasyname | Same (`fantasyname/`); by German M. Bravo (Kronuz) | As in the tag | Public domain (Unlicense) | `licenses/fantasyname-UNLICENSE.txt`. |
| zlib, libpng, PCRE2 | Their own repositories | `upstream.env` | zlib; libpng-2.0; BSD-3-Clause | Built from pinned source. Licence texts in `licenses/`. |
| GPL-2.0 text, `LICENSING` | Upstream | — | Verbatim copying permitted | `licenses/IVAN-GPL-2.0.txt`, `licenses/IVAN-LICENSING.txt`. The second has the credit for Font2. |
| Port layer (`port/`), adapter (`adapter/`), scripts and tests | This repository | — | GPL-2.0-or-later | `port/sdl/*.h` holds the names of SDL 2 that the game uses, written for this port; SDL itself is not linked. |
| Shared packages and the site around it | This repository | — | MIT | Compatible with the GPL. |
| Emscripten runtime | https://github.com/emscripten-core/emscripten | 6.0.13 | MIT / University of Illinois NCSA; musl (MIT); libc++, libc++abi and compiler-rt (Apache-2.0 WITH LLVM-exception) | |

## What is not shipped, and why

| Component | What upstream states | Decision |
|---|---|---|
| Sounds (`Sound/`, 26 MB) | `MANUAL`: "Many sound effects from: FreeSoundEffects.com". A commit message (913b9650): "All should be CC Attribution to FreeSoundEffects.com". `explosion2.wav` has "Copyright 2000, Sounddogs.com" in it. Other files came "from Ivan3D" (e3cb65b0), without their origin. There is no list of files and licences. | **Not shipped, not downloaded.** The port is silent. |
| Music (`Music/`, 11 MIDI files) | Nothing but the sentence in `LICENSING` that covers all files, written in 2004. The music was added in 2016. No composer is named. | **Not shipped, not downloaded.** |
| `audio/` (plays MIDI files) | © 2004–2016 Adrian M. Gin: "GNU General Public License v2 as published by the Free Software Foundation", without "or any later version" | **Not used, not downloaded**: with the next one it could not be shared at all. |
| `xbrzscale/` (enlarges the picture) | © Przemysław Grzywacz, GPL-3.0-or-later; the `xbrz` in it: © Zenju, GPL-3.0 | **Not used, not downloaded.** The page draws the picture larger itself. |
| SDL2, SDL2_mixer | zlib licence | **Not needed**: `port/` has the window, keys and silence in their place. |
| Manual, `Doc/` | `LICENSING` covers `MANUAL` | Not needed: the game has its own help. |

## The graphics

No file is about the graphics alone. They are shipped under the game's licence, for these reasons:

- `LICENSING` begins: "All files contained in this release are part of Iter Vehemens ad Necem" and goes on: "Iter Vehemens ad Necem is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License […] either version 2 of the License, or (at your option) any later version."
- Where a file has other terms, the same document lists it, and one of the pictures is listed: `Font2.png`. No other is.
- The artists were members of the team that released the game under this licence. `MANUAL` and `Doc/Obsolete/AUTHORS` name Tuukka Virtaperko as "Head Graphics Designer", with additional graphics by others. Later pictures (the menus of 2020, the icons) came as contributions to the same repository.
- Distributions have shipped the graphics as free: Mageia's package says "GPLv2+ and CC-BY-SA", and LibreGameWiki lists the media as "GPL v2 or later".

This is the reasoning the site's owner settled on for [Infra Arcana's tiles](../infra-arcana/LICENSES.md#the-tiles), and the ground here is firmer: there nobody says which licence the tiles are under, here a sentence covers them. Against it: the sentence names only Timo Kiviluoto as the copyright holder and is from 2004, so it says nothing of its own about pictures added later. Nothing in the repository contradicts it: a search for non-commercial or no-redistribution terms finds none about the graphics.

## Obligations and how they are met

- **Source (GPL-2.0 section 3):** the game page and the About page link to this repository, which holds the port, the patches, the build recipe and the pinned upstream revision (verified by commit hash at build time).
- **License texts:** in the runtime directory under `licenses/`.
- **Attribution (CC BY-SA 3.0):** Neil Roy, the origin and the licence are named here, in the shipped `IVAN-LICENSING.txt` and in the game's catalog entry.
- **Changes marked (GPL-2.0 section 2a):** [patches/README.md](patches/README.md) lists every change to upstream's files, with the reason.

## Contribution policy

Upstream's `CONTRIBUTING.md` has no rule about AI-written changes at the pinned commit. Nothing has been proposed upstream from here. Read the project's guidance again before proposing anything.
