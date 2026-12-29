# Touch controls audit (November and December 2026)

An audit of every port's phone controls against the game's full command set and what matters over a whole run (not just the first levels), from the pinned upstream source and community guides. It complements [mobile-play.md](mobile-play.md), which describes what is implemented. "New field" means a new **read-only** value the port's platform layer would add to its state snapshot (never game state written).

## Summary

| Game | Biggest problems found | Engine context available | Main limits |
|---|---|---|---|
| Rogue | --More-- after every blow (fixed: continues automatically); auto-continue would have closed overlays (fixed: `ST_OVERLAY`); item lists ignored taps, so item prompts were a dead end (fixed) | Screen + snapshot; easy to add stairs-under-hero, amulet, hunger, armour, status flags | Hidden things (secret doors, unseen monsters) are hidden by design |
| Brogue CE | Palette `yes`/`no` send `y`/`n`, which move diagonally on the map; Ctrl+S (5-turn search) unreachable; stairs travel needs two long-presses per level; Throw / Throw again never one tap; Rest leads even next to an enemy | Snapshot has stairs, cursor, playback; easy to add enemy adjacent/visible, rethrow, statuses, searching | Targeting cursor and pending verb are locals: only prompt text tells throwing from zapping |
| DCSS | Rest leads mid-fight (game refuses); latched Run hidden when wounded; one dock for aim / look / direction; travel menu, stat increase and multi-select menus need the keyboard; casting leads for non-casters | Rich: WebTiles `player` (hp, mp, quiver, status), map cells with monster threat, menu tags, input modes | "Done exploring" only as message text (spells, abilities and what lies here now come from the engine) |
| Sil-Q | Song prompt shows a typing dock; "Nearest" offered at plain direction prompts (rejected there); Rest leads everywhere; quaff buried; status (stealth, song, hunger, conditions) invisible on phones | Easy to add stealth mode, songs, stairs/forge/item underfoot, monsters in view/adjacent, quiver, hunger, statuses, unspent XP, `on_the_run` | Which unidentified herb/potion heals; whether a monster is worth fighting |
| DRL | Save and leave gave up on most screens; nothing kept when the phone closed the page; the same dock every turn; menus drawn for 80 columns, not tappable (all fixed) | The port reads DRL's own structures: ammunition, what is underfoot, doors, stairs, enemies in view, quick slots, every menu and text | DRL cannot save in the middle of an action (a trait to choose, a question) |
| Infra Arcana | Answers tapped in a yes-or-no question were dropped; a second tap on a far square missed it, because the map had moved; throwing and dropping from an item's own page needed another list (all fixed while porting) | The port reads the game's own screens: every list, question and text, creatures in view and in reach, ammunition, what is underfoot, doors and traps next to the character, a lit explosive in hand | Which unidentified potion or scroll to use is the player's guess, as on the desktop |
| HyperRogue | `t` (target centre) is the primary button but almost never usable on a phone; tapping with a ranged orb silently uses it (no forced aim or confirm); Wait duplicated (pad centre and dock) | Easy to add has-ranged-orb, the orb a tap would use (`orbToTarget`), crossbow mode, Strong Wind, Dead Orbs, Orb of Safety; upstream's own `touch_interface` modes | No cheap "in danger" flag; no "which orb works where" without an expensive scan |

## Rogue 5.4.4

Done: `--More--` on the message line continues automatically (setting); overlays (lists, help, Discoveries, detection) stay up until closed; lists opened from an item prompt answer it.

Done in the follow-up (new read-only fields `ST_ON_STAIRS`, `ST_AMULET`, `ST_HUNGER`, `ST_UNDER`, `ST_ARMOR`, `ST_HALLUCINATING`; the conformance replay stays identical):
- **One-gesture Fight:** with a monster letter next to the hero, Fight becomes "Fight ↖B" and sends `f` and that direction (Rogue's `f` fights on without a message per blow and stops when hit points fall to the largest single hit taken). Plain Fight stays in its fan. While hallucinating the letters are random, so the button names only the direction and no letter-based lead applies.
- **Context leads:** on the stairs, "Down >" leads; with the Amulet, "Up <"; Hungry → Eat (emphasised from Weak); an object underfoot → Pick up; a visible `A` (aquator) while armour is worn → Take off; an adjacent `E` (floating eye) → "Throw →E" (`t` + direction) with Zap first in its fan, unless another monster is also adjacent.
- **Repeat counts and runs:** Search ×10 and Rest ×10 (`10s`, `10.`) and the careful run (Ctrl+direction, stops beside things) in the Search fan; any action other than a move lets go of a latched run.
- **Again** (`a`) moved to the Fight and Pack fans; the busy dock is empty (Rogue reads no keys while it runs or rests).
- **Item prompts** opened from the dock or the command list show the list at once (`*`); typed commands keep the original prompt.

Done later: per-item actions in the inventory. A tapped line offers the item's actions; one sends Space (Rogue's lists take only Space), the command, and answers the item prompt with the letter when it comes.

Done in the December 2026 audit: the engine now says what it is waiting for (`port/rogue-archive.c`), so contexts no longer depend on the text on the screen, and its questions, lists and options are dialogs. An item's actions come from its class (a slime-mold is food, whatever it is called). Rest, Run and a throw down a line of sight have buttons; Eat needs food in the pack; the game is kept when the page goes away. The table of docks is in [mobile-play.md](mobile-play.md).

## Brogue CE

Done (November 2026): all of the list below. Read-only `ST_*` fields for danger, rethrow, food letter and playback; danger and quiet docks; Long search; Go ↓/↑; playback dock; touch commands in the key coverage.

- **Bugs:** drop or rename the palette's `yes`/`no` (`y`/`n` move diagonally on the map; Brogue's `confirm()` takes Enter/Esc); `search` says "five turns" but `s` searches one turn; add **Long search (Ctrl+S)**; fix labels ("More" used for both acknowledge and the palette; Enter on the map is the keyboard look cursor, not "Confirm"); Rest-until-better also rests 100 turns at full health.
- **Stairs:** `>` shows the route, a second `>` goes. When the cursor sits on the stairs (`ST_DOWN_X/Y` already in the snapshot) make "Go ↓" the primary button; after "I see no path for further exploration." promote Stairs.
- **Danger dock** (new `ST_ENEMY_ADJACENT` = `adjacentFightingDir() != NO_DIRECTION`, `ST_ENEMIES_VISIBLE`): Throw again `T` (new `ST_CAN_RETHROW`), Fight `x`, Pack, Look; no Rest/Search as the main button.
- **Quiet dock:** Explore (fan: Stairs ↓, Stairs ↑, Run) · Search (fan: Long search, Rest, Rest 100) · Pack (fan: Apply, Throw, Equip, Remove, Drop, Swap `w`) · Look `Tab` · More; Eat first when Hungry (needs the food's letter: new `ST_FOOD_LETTER`).
- **Recording playback** (`ST_PLAYBACK` already parsed, unused): Pause, slower/faster, seek, levels, omniscience.
- Labels from prompt text: "Throw" vs "Zap" on the targeting dock.
- Add touch commands to the key-coverage check, as the other ports do.

Added December 2026, all from the engine's own state (`port/rogue-archive-screens.c`):

- Every wait has its own controls: help, discoveries, feats and the message archive no longer show the map buttons; a scroll that insists on an item has no Back; questions name their answers and highlight the safe one.
- Menus, questions, pages and the end of a game are dialogs on phones (Menus: *Large on phones*).
- On the map: status effects beside the health bar; the stairs only when known, up with the Amulet; Search or Rest instead of Explore when Brogue would refuse (dark, confused, trapped) or has nothing to explore; Long search when no way on is known; Free ⟨captive⟩; Use key; Throw a harmful potion; Swap back to the last weapon by name.

## Dungeon Crawl Stone Soup

Done (December 2026): the skill menu, which upstream's web client draws nothing of, is a dialog; so are lists, questions, one-key prompts and typed answers on phones; menus and descriptions get buttons from their own key help; the magic button, Pick up and the way out of the dungeon follow the engine's own state (`port/rogue-archive-state.cc`), not messages.

Done (November 2026): the list below, plus item menus (`use_item`: Describe, and the mode switches labelled from the menu's key help) and the combat dock's emphasis by threat (a nasty monster, or a tough one when badly hurt: Quaff, or the stairs underfoot, lead). Also: phone popups scroll a screen per Page up/down, and descriptions wrap to the width.

- **Bugs:** Rest leads below 50% HP even with monsters near (the game refuses); a latched Run disappears when wounded; aim (`TARGET_PATH`), look (`TARGET`) and direction (`TARGET_DIR`) share one dock — split them (Fire/Next/Quiver for aiming; Select/Next/Info for looking; pad + Cancel for directions).
- **Monsters in view:** the client already receives map cells with monster attitude and threat; the client host can read them (as upstream's monster list does) and send `{hostiles, maxThreat}`. Hostiles → Fight Tab · "Fire: *quiver*" `p` (quiver from `player.quiver_desc`) · Cast `z` · Quaff · Look; no Explore (refused with monsters near).
- **Underfoot** (map cell flags): Down/Up/Pray/Shop/Enter on the stairs button; otherwise Travel `G`.
- **Menus by tag** (already stored): travel (Down `>`, Up `<`, Repeat Tab, Altars `_`), use_item, spell/ability (Describe `!`), pickup (All `,`, Accept), yes/no with **Always** `A`; stat increase as Str/Int/Dex buttons from the prompt text.
- Lead with Ability for non-casters; Orb carried or Zot clock low → Stairs/Travel first.
- Missing keys to add: cycle quiver `(` `)`, attack without moving (Ctrl+direction), add macro, save now.

## Sil-Q

Done (November 2026): the list below. The keysets are followed by sending map commands after Sil's keymap bypass (`\`); flasks of oil have an Oil button (`t` and the flask's letter, read from the pack: new `ST_FLASK`).

- **Bugs:** the song prompt ("Songs: … Sing which song:") shows the typing dock — parse its letters into buttons (plus stop `s`, swap `x`); "Nearest" (`t`/`*`) is offered at plain direction prompts (open, close, bash, tunnel, disarm), where the game rejects it — only aim prompts ("'f' for") take it; the `*` button means "choose a target", not "list"; long-press on the map runs plain `l` rather than looking at that cell; the hardcoded original keyset breaks if a player enables `hjkl_movement` or `angband_keyset` (expose and follow them, or lock them).
- **Phones hide the status line:** show stealth mode, current song, hunger and conditions in the band (new fields from `p_ptr`: `stealth_mode`, `song1/2`, `food`, `blind`, `confused`, `afraid`, `poisoned`, `cut`, `stun`, `entranced`, light timeout).
- **Context leads** (new fields): on stairs (`cave_feat` FEAT_MORE/LESS) → Down/Up; at a forge → Smith; item underfoot → Pick up; the Iron Crown underfoot → Prise (`k`, today palette-only); `on_the_run` (escaping with a Silmaril) → Up; unspent experience → Abilities.
- **Docks:** exploring (context lead · Stealth toggle · Rest · Pack · Look · More; a door adjacent turns Rest into Door `/`); monster in view (Fire with quiver, else Throw · Sing showing the song · Stealth · Look with Recall `r`); adjacent (Hold · Sing · Throw · Exchange); low health (Quaff · Eat herbs · Stairs if on them).
- Flasks of oil have no THROWING flag, so "throw at nearest" never throws them: Throw `t` then the flask.

Second audit (December 2026), done. The site took a prompt or a screen from its text, and packs of monster letters could look like a menu; now the engine says when it waits for a map command and what it asks (`port/ask.c`), and its menus, questions and texts open as sheets.

- **Buttons that did nothing useful:** Exchange places, Sing, Quaff and Eat are there only when they can do something; Door ran Sil's alternate action, which bashes: it opens now; a tap on a row of the pack ran whatever command its letter is.
- **Buttons that were missing:** Eat when hungry; Raise skills (`@` then `i`) when a point can be bought; Open chest, Disarm chest and Search bones (`/` then 5); Throw at the nearest with a throwing weapon; the keys of the character sheet, the monster and object lists, the knowledge browsers, looking around the level and help; Options during creation, the only time Sil's challenge options can be changed.
- **Said too little:** Accept during creation now says how many points would be left unspent.
- **Left to the keyboard and the drawn screen on purpose:** the squelch menus and the colour, macro and visual editors.

## Angband

Second audit (December 2026), done: the engine says when it waits for a map command and what it asks (`port/ask.c`), so its menus, questions and texts open as sheets, with whole lists.

- **Buttons that did nothing useful:** Cast while blind, confused or in the dark; Quaff and Read with nothing to drink or read; Throw with nothing made for throwing.
- **Buttons that were missing:** Eat when hungry; Study with a spell to learn; Open chest; Disarm and Tunnel for what is next to the player; Steal; travel from look mode (Go there, the stairs); All in amounts; the letters a question names; the monsters in view where a symbol is asked for (identify, banish), then Details, Next and Previous for that symbol; pages to close.
- **Settings:** Angband's own auto-explore and auto-more options, off as Angband has them.

## HyperRogue

Done (November 2026): the list below (Aim and Inspect through upstream's touch modes, crossbow Fire toggle, Drop, Orbs, Mark, the Orb of Safety hint).

Done (December 2026), from a second look at every screen that waits for the player:

- **Menus were drawn in text of about 8 px,** with Back and OK in the dock. They are sheets, from the game's own lists; what stays drawn has larger text and the buttons that screen takes.
- **Leaving promised that casual mode keeps a game.** It goes back to the last checkpoint; the prompt, the hint and the game's page say so now, from the game's own state.
- **Quit in the quest screen did nothing.** It leaves.
- **Orb Strategy mode,** which upstream's online demo leaves out, is built in, so Orbs `i` has a use.
- **The guided tour had no buttons:** Next slide, the slide's command, other geometries, Teleport away.
- **Aim** shows when a ranged orb has a target in view, not whenever one is held. Once caught in casual mode, Load checkpoint leads.

- **Demote `t`:** it targets the cell at the centre of the view, which after any move is the player (rejected). Keep it only when Strong Wind is held (new `RA_WIND`), where it jumps.
- **Ranged orbs on touch:** a tap on a distant cell with a ranged orb (Teleport, Frog, Dash, …) uses it automatically if it applies, else walks — players can teleport by accident. Add an **Aim** toggle when a ranged orb is held (new `RA_RANGED` = `haveRangedOrb()`), using upstream's own touch modes (`touchmode`: ranged = forced target with error messages, info = inspect without moving) through a small UI-state setter, and show the orb a tap would use (`orbToTarget`). Smallest step: enable upstream's `touch_interface`, which draws its own mode-cycling button.
- **Contextual buttons:** crossbow fire mode as a toggle (new `RA_FIRE_MODE`, reload turns) — while it is on, Esc cancels fire mode, so relabel; Drop only with Dead Orbs (`g` otherwise wastes a turn); Inventory `i` in Orb Strategy mode; Mark `m` in the Minefield (land already in the snapshot); Orb of Safety indicator (`items[itOrbSafety]`) since leaving saves only while it is powered.
- **Dock:** Centre (fan: rotate) · Overview `o` (relabel from "o") · Quest (fan: help, new game, menu) · More; Wait only on the pad's centre.
- Special lands (Camelot, Ivory Tower, Rose Garden, the Princess) need no extra keys.

## The shell (every game)

Done (December 2026): the moments where the site itself lacked a button. Back mid-game asks (it left at once); a page the browser killed offers Continue, less memory, or the library (it started the game again, over and over if memory was the reason); a second tab with the same game offers Play here instead; a page from before a site update offers Reload (trying again cannot work on iPhone); an error during a game also offers Export saves; an export while playing says when the game in progress would be missing; after an import the menu says where the game shows the files; More starts at the commands instead of the preferences; the leave dialog fits a phone held sideways. What each does: [mobile-play.md](mobile-play.md), "The shell's own controls", and [game-api.md](../architecture/game-api.md), "Keeping a game in progress".

## DRL

Done (December 2026). DRL was read from its drawn screen; it now reports its own state (`games/drl/port/rahost.pas`), and the dock and sheets follow it.

- **Save and leave steered DRL's menu by what it drew,** and only from the map and the menus: from most screens, and in the Text display's inventory, it gave up, and leaving lost the game. DRL now runs its Save & Quit when asked, from any screen; only a trait to choose and a question to answer come first.
- **A page the phone closed lost the run:** DRL saves only when it stops. It now keeps a save while the game goes on (when the page is hidden, and on each level), deleted when the run ends.
- **The dock was the same on every turn:** Reload with a full magazine, Action without anything to act on, Heal? as the way to the inventory. Each button is now there when DRL says it would do something.
- **Menus as DRL draws them could not be tapped** in the Text display, and the dock covered the last lines of full pages in Tiles.

## Where the engines don't give enough context

- **Brogue:** the pending verb while aiming (throw or zap) is local to its function; only the prompt text tells them apart. No "last applied item" for "zap again". Since December 2026 the port reports the rest itself through wrappers around Brogue's functions (`rogue-archive-screens.c`): the open menu, question or page, and whether anything is left to explore.
- **DCSS:** background not sent; why travel or rest stopped (message text only); rune count only on the `}` screen.
- **Sil-Q:** whether an unidentified potion or herb heals; whether a monster is worth fighting; whether an adjacent door is locked (known to the game, maybe not to the player).
- **Rogue:** secret doors, unseen monsters, wand charges and item identities are hidden by design.
- **HyperRogue:** no cheap danger flag (threat is checked per move); no map of where each orb applies without an expensive scan.
