# Design system

**Mood:** the terminal these games come from. A black (or printer-paper) screen, monospace headings and data, plain reading text, 1px rules and square corners, and one phosphor-green accent used sparingly. The site frames the games; once a game starts, the game owns the screen.

## Tokens (`apps/web/src/styles/tokens.css`)

| Token | Dark (default) | Light | Use |
|---|---|---|---|
| `--bg` / `--ink-1` | `#0e1011` | `#f3f4f0` | Page |
| `--surface` / `--ink-2` | `#15181a` | `#fbfcf9` | Cards, panels |
| `--ink-0` | `#08090a` | `#e2e5df` | Glyph covers, roadmap cells |
| `--text` | `#dfe4e0` | `#121513` | Body text |
| `--text-muted` | `#97a29c` | `#545c57` | Secondary text (≥ 4.5:1 on every surface) |
| `--accent` | `#74dc9c` | `#15693a` | Calls to action, links, the prompt marks |
| `--line` | `#2c3236` | `#cbcfc8` | Rules |
| `--line-strong` | `#5d6670` | `#7d857f` | Borders of cards and controls (≥ 3:1) |
| `--brand-amber` | `#e0aa4a` | `#9a5e0c` | The wordmark's ARCHIVE only |

Type: **IBM Plex Mono** (headings, labels, tables, keys; 400 and 500) and **IBM Plex Sans** (reading text), self-hosted (OFL), Latin and Latin Extended only (`styles/fonts.css`). The header's wordmark follows the logo's lockup: ROGUE in **Fraunces** (its only use, one Latin file), ARCHIVE in spaced amber Plex Sans capitals. The games' own launch screens and HUDs use the same tokens (`--font-display`, `--font-body`). Spacing uses a 4px-based scale (`--space-1`…`--space-8`). Corners are square (0 or 2px).

Details: section headings start with an accent `>` (a prompt, and the stairs down); the hero ends in a still block cursor; the selected filter is in reverse video; tags read `[Spells] [Stealth]`; games without art show their glyph on a floor of dots; roadmap rows show the glyph in a map cell.

## Rules

- The library shows no status labels: a game that can be played has a Play button, and what is limited is said in words on its page (Known limitations). Anything else that has a state (offline copies, settings in force) says it in text or with a symbol, never by color alone.
- Tags say what a player would choose a game by. They come from one fixed list, `GAME_TAGS` in `packages/catalog/src/index.ts`, which defines each of them, and are both the library's filters (one at a time) and the tags on the cards. A tag that nearly every game has tells nothing, so each fits at least two games and at most half of them, and every game has two to four (`pnpm validate:catalog`). What nearly all share (text or tiles, touch controls) is said on the game's page and can be searched for.
- Focus is always visible (2px outline in the accent colour). Touch targets are at least 44px, also where the thing drawn is smaller (the play screen's tools, chips and links on touch screens).
- Panels over a game are native dialogs (`<dialog>`, `showModal`): they hold the focus, close with Escape and the Back button, and scroll when the screen is too low for them, with the buttons always reachable.
- Motion is limited to short color and lift transitions and respects `prefers-reduced-motion` and the in-app setting.
- The theme follows the system, with an override in Settings. The play screen always uses the dark palette so games sit in a dark frame: its panels, dock, pad and tools (`styles/shell.css`), the shared start screen (`packages/start-screen`) and whatever an adapter draws inside the mount all read the tokens above, so there is one palette to change. The colours adapters should use are listed in [game-api.md](../architecture/game-api.md#colours-for-what-an-adapter-draws).
- Covers are 16:9 captures from the running game. Games without art use a typographic cover built from their glyph.
- No gradients for decoration, glassmorphism, badges for their own sake, or a generic RPG HUD over games.
