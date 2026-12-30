# Mobile play

Decided with the project owner: on phones, **split Brogue's screen into native-feeling pieces**, move with a **floating thumb pad**, and act with a **context-aware dock** whose buttons fan out related actions on long-press. Desktop and tablets keep the original screen.

## Starting and ending a game

The screens players see most are the start of a game (title, character creation, the first pages) and its end (death or quitting, the tombstone, the scores, back to the start). On phones every step is a labelled button or a tappable line, none needs the keyboard, and each screen has one lead (highlighted) button:

- **Start screens** (`packages/start-screen`, DCSS's launcher): the name field starts with a random name (or the last one used), so Start is one tap; **Random name** picks another.
- **Questions that want a word typed** are buttons: DCSS's "(Confirm with "quit".)" is **Abandon character**; Sil-Q's and Angband's "verify … by typing the '@' sign" are **Kill character** and **Retire character**.
- **The end of a game** leads with the way on: Continue through each screen, then **Back to title** (Sil-Q) or **New game** (Angband, HyperRogue). What the game printed after closing its screen (the scores Rogue and NetHack print as they exit, as on a terminal) is shown on the start screen under "game is over".
- A dead character's savefile, which starts a new character from it, is labelled **New from *name* (dead)** (Angband's savefile menu says so; Sil-Q remembers the tombstone's name), not "Continue".
- Full-screen text pages (Sil-Q's title, creation and tombstone; Angband's pages) are fitted by the part of the screen in use (`usedRect`), so their text is larger, and start below the shell's tools on an upright phone.
- Every game has a way to give up by touch in its command list (More): Brogue *Abandon game*, DCSS *Quit*, Sil-Q *Kill character*, Rogue *Quit*, NetHack *Quit without saving*, Angband *Retire*, Infra Arcana *Quit* (its game menu, `Esc`, has it too); IVAN, Umoria and NLarn *Give up this character*; HyperRogue's *New game* is in Quest's fan.

The e2e specs (`e2e/*.mobile.spec.ts`) play each game's new game and its end by touch alone.

## When the phone layout applies

The shell is in *compact* mode when touch controls are shown and the viewport's shorter side is under 600 CSS px. It hides the header bar and tells the adapter through `setPresentation({ compact, insets, topRightReserve })`. The adapter decides how to use the space; the title screen always shows Brogue's original screen.

- **Portrait:** the controls float over the game: the dock and the thumb pad along the bottom, the tools (back, keyboard, full screen, log, menu) top-right. `insets.bottom` is the height from the bottom edge to the top of the higher of the two (their margin and the safe area included); `topRightReserve` is the tools' width, and adapters put their status band below the tools.
- **Landscape:** the dock and the thumb pad sit in **rails** beside the game (the dock on the left, the pad on the right under the tools; swapped with Settings → Direction pad side → Left hand), so nothing the game draws is under a control. The rails keep their width whatever the context shows, so the game is not resized when the pad comes and goes; a dock too long for the rail gives its buttons less height (labels wrap to two lines rather than widening it); the outer edges clear the safe area (a side notch). The game gets the column between them, with zero insets and no `topRightReserve` (its band uses the column's full width). `e2e/landscape.mobile.spec.ts` checks this for every game at 844×390 and 667×375.

## Nothing is cut off

What a player cannot read, they do not know. No text of ours or of a game is shortened with "…" or cut by the edge of its box (`e2e/cut-text.ts`, used on every page of the site and in every game, upright and sideways):

- **Status bands** show the last message whole, with room for the usual two lines so that the map does not move with every message.
- **Dock buttons** wrap their names; a name over 24 characters has the dock's whole width.
- **Tables and help written for 80 columns** keep their columns where they fit at 0.72rem or more, and are wrapped otherwise: paragraphs flow, the rows of a table hang under their first column (`wrap-columns.ts`).
- A list or a page longer than the screen scrolls up and down, never sideways.

## The shell's own controls

The same for every game (`apps/web/src/features/game-shell`):

- **Tools** (top-right): Back to library, Keyboard, Full screen (where the browser has it), Log, Menu. They look small and are 44 px to a finger (40 px wide with the phone held sideways, where four sit side by side over the pad); the keyboard one is lit while the game wants typed text.
- **More** (dock) opens the menu at the commands, with a field to find one by name or key; **Menu** opens it at the preferences. Links at the top lead to Preferences, Commands, Saves and Leave.
- **Long-press fans** open toward the middle of the screen for either hand and are moved until they are inside it, with large text and sideways as well; long labels wrap.
- **Back** (also the swipe) closes the sheet, log or menu that is open, else asks before leaving. The leave dialog, like every panel, scrolls where the screen is too low, and puts its buttons side by side when the phone is held sideways.
- After the browser closed the page in the middle of a game, the player chooses between **Continue**, **Continue with less memory** (a game with a lighter display) and the library, instead of the game loading again by itself.

## Brogue's phone layout (`games/brogue-ce/adapter/views.ts`, `hud.ts`)

| Piece | Source | Shown as |
|---|---|---|
| Dungeon map (79×29 cells) | Brogue's screen | Fills the display below the status band at ~18 CSS-px rows by default; **pinch** to resize (remembered), **drag** to look around; the camera re-centres on the player when they move, inside the area not covered by controls |
| Health, hunger, status effects, depth | Read-only state snapshot from the platform layer | Status bar, with a chip for hunger and for every effect (Poisoned, Confused, Levitating 12…); tap it to open the sidebar drawer |
| Messages (3 lines) | Brogue's message rows | Colored lines in the status band; tap to open the message log |
| Flavor line ("You see…") | Row 32 | Small pill above the bottom edge |
| Inventory, questions, menus, pages | What the engine says it is asking (`screens.ts`) | **Dialogs** (the shell's, [game-api.md](../architecture/game-api.md#sheets)), see below |
| The same with Menus set to *As the game draws them* | Detected per frame (`camera.ts`) | **Sheet**: lifted out, scaled up to 30 CSS-px rows, centred over a dimmed map; tap outside = Escape |
| Descriptions (monsters, items), `--MORE--` boxes | Same detection | Not drawn over the map. Brogue's box text is read out of the cells (gaps where map glyphs show through are dropped by comparing with the dungeon from before the box appeared), re-flowed into paragraphs with Brogue's colors, and shown in a full-screen **reader** at a large font. **Long-press** something to open the reader directly; when Brogue shows a description by itself (exploring, combat, a preview tap) a small **"ⓘ … Read" chip** appears under the status band instead, so play is never interrupted. Closing the reader (×, tap outside, Escape) sends nothing to the game. The map shows the dungeon underneath |
| Sidebar (cols 0–19) | Brogue's screen | **Drawer**, rows in use only, scaled up; tap outside closes |
| Bottom button row | — | Replaced by the dock |

All pieces show Brogue's own cells (glyphs, tiles, colours) rendered from the same buffer; taps map back to the original cells, so Brogue only ever sees ordinary mouse events.

**Dialogs** (`games/brogue-ce/adapter/screens.ts`): Brogue's screens become the shell's dialogs, from the engine's own data, so lists are whole and every choice carries its key. An answer sends the keys Brogue reads.

- The pack by class, what is in use first. A question (Throw what? Enchant what?) lists only what suits it; throwing lists darts, javelins and harmful potions first. *Look at an item* is Brogue's Shift and the letter. There is no way back where a scroll already read insists on an item.
- An item: its description, then Brogue's own actions with the likely one first (Eat, Drink, Read, Equip, Remove; Throw for what is made for it or known to be harmful).
- Questions name their answers ("Into the fire" / "Stay"), and the safe one is highlighted when going on can hurt or lose something.
- Naming, seeds and save names are typed in a small dialog.
- Help lists the commands and runs the one tapped; discoveries, feats, high scores and statistics are lists. The message archive opens the shell's log.
- The end of a game: "You die…" with the cause, depth, gold and turns, and the pack to look at; a victory's pages; then the scores and the recording to keep.

**Title screen** (`games/brogue-ce/adapter/title.ts`): Brogue's title menu is a few small text buttons on the full screen. On phones it is replaced by large buttons below Brogue's own animated title art, drawn large at the top (the renderer's `titleArtView`), over a fade into its flames: *Continue* first when there is a game to go on with (its depth, turns, variant and date below), New game, Load saved game, Seeded game, Recordings, High scores, Stats, Variant, Mode. They send Brogue's own hotkeys, opening the right flyout first; what they open is a dialog, whatever the Menus setting, because Brogue's full screen is too small to read there. Brogue's own flags still say "in game" after saving and returning to the title, so the adapter treats the title menu on screen as the end of the game until the dungeon's depth line returns.

**As the game draws them:** with this Menus setting the dock has the buttons for what is open. For an item it offers the panel's own buttons, with the likely one emphasized, and ▲/▼ Item to step through the pack; the sheet then shows only Brogue's details panel, not the list beside it (`camera.ts` `findItemDetails`).

## Context-aware controls (`games/brogue-ce/adapter/state.ts`)

The engine says what it waits for (`port/rogue-archive-screens.c`) and, on the map, what the situation is.

| Context | How it's detected | Dock | Pad |
|---|---|---|---|
| Exploring (quiet) | Waiting for a command, no enemy in view | Explore `x` while there is something to explore and Brogue would do it (hold: the stairs the player knows of, Run ⇧) · Search `s` (hold: Search five turns `Ctrl+S`, Rest `z`, and `Z` named for what it will do: Rest until better when hurt or affected, else Rest 100 turns) · Pack `i` (hold: apply, throw, equip, remove, drop, swap `w`, eat) · Look `Tab` · More (command list). When they apply: Free ⟨captive⟩ (a move into it; Brogue asks), Use key (walks to the known door or cage it fits), the stairs instead of Explore, and with the Amulet the stairs up beside it | ✓ |
| In danger | An enemy in view or adjacent | Next to one: Fight `x` (it attacks it; hold: search, rest, the stairs, Run) · Throw · Apply. Further off: Throw · Apply · Explore. Throw is Throw again `T` when the last thrown item is still carried (hold: Throw `t`); a potion known to be harmful comes first (`t` and its letter). Apply `a` shows with a staff, wand, charm, potion or scroll in the pack. Below half health Apply and the known stairs come first; with the Amulet the stairs up stay in the dock · Swap: ⟨last weapon⟩ `w` · Pack · Look · More. Rest and Search never lead here. Only enemies in the line of sight count, not those sensed from afar | ✓ |
| Targeting | Brogue is choosing a target, or its keyboard cursor is out | Throw / Zap / Go (from the prompt text: "Throw … where?", "Zapping your …:", the look cursor) or Confirm · Next · Cancel | ✓ (moves the cursor) |
| Recording playback | `rogue.playbackMode` | Play/Pause `Space` · Slower `j` · Faster `k` · Turn → `l` (hold: ← Turn `h`, Level ↓ `>`, Level ↑ `<`) · Omniscience `Tab` (toggle) · More (playback commands and the screens a recording can show) | — |
| `--MORE--`, the end of a game | The port's note of what is open | One wide Continue (Space); "You die…" also Inventory | — |
| The rest is for *As the game draws them*; otherwise a dialog is open instead of the dock | | | |
| Yes/No | `confirm()` | Both answers by name, the safe one emphasized | — |
| Menus and item questions | `buttonInputLoop()`, `promptForItemOfType()` | Back (unless Brogue insists) · Shift ⓘ (for an item) · OK · Type | — |
| Typing | `getInputTextString()` | Done or Save · Cancel · Type or Rename | — |
| Pages: help, discoveries, feats, statistics, message archive | Their own functions | Close (Space); the archive also Older and Newer | — |
| Busy (auto-explore, travel, animation) | Engine not waiting for input for >350 ms | Stop | — |

One button on the map leads (is emphasized), in order of urgency:

1. **Go ↓ / Go ↑** when the route to the stairs is shown (the cursor is on them): `>` shows the route, a second `>` goes, so this is one tap instead of a second long-press.
2. **Eat** when Hungry or worse and food is carried (in a fight only when about to starve): Apply `a` then the food's letter, exactly what a player types.
3. In danger: below half health **Apply** with something to apply, else the **stairs** when known; otherwise **Fight** with an adjacent enemy, else a harmful potion to **throw**, else **Throw again**.
4. Quiet: **Rest** (`Z`) when below half health; the **stairs** once Brogue finds nothing left to explore (down; up with the Amulet); **Long search** when no way on is known yet.

Search shows its progress ("Search 3/5"): the fifth search in a row is Brogue's stronger one.

The game-state snapshot (HP, max HP, nutrition, strength, depth, gold, cursor, stairs, input flags; and, at a command prompt, an adjacent enemy (`adjacentFightingDir()`), enemies in view, whether `T` can throw again, whether `Z` would rest until better, search turns, the first food's letter, playback paused and omniscience) is read in `port/rogue-archive-platform.c` and never written back. Engine conformance tests confirm the game is unchanged, and `tests/conformance/key-coverage.ts` checks that every touch command sends the key upstream's `executeKeystroke` (or `executePlaybackInput`) binds to that action.

The command palette leaves out keys that would do something else on the map: `y`/`n` (they move diagonally; Brogue's yes/no boxes take Enter and Escape, which the dock's answers send) and the playback keys. Enter on the map shows Brogue's keyboard look cursor; the palette names it so.

## Message log

A scrollable log of Brogue's full message history (from its own `messageArchive`, read-only), grouped by turn, keeping Brogue's colors and repeat counts. It opens from the Log button (all devices) or by tapping the messages in the status band. It follows new messages while you're at the bottom and stays put while you scroll back, with a "Latest" button. It's a platform feature: any adapter can emit `message-log` events.

## Shift

A latching **Shift** for touch: tap it (it lights up), and the next tap, menu choice, pad direction or command is sent with Shift held, exactly as on a keyboard; then it releases (tap again to cancel). Brogue uses Shift for **item details in menus** ("Apply what? (a-z, shift for more info…)"), **running** (Shift + direction) and cycling targets backwards. It's in the menu dock, as a long-press option on Explore (the slot then shows "Run ⇧" while latched) and on Next when targeting. The game also sees Shift as held while it's latched (`modifierHeld`).

## DCSS

DCSS shows upstream's WebTiles client in a frame (see [games/dcss/PORTING.md](../../games/dcss/PORTING.md)), so its menus, descriptions and character creation are already DOM text and buttons. The phone work is about room, reach and the command set.

**Layout** (`games/dcss/adapter/hud.ts`, `client-host/host.css`): a status band (health and magic bars, place, every status light, on a second line when they need one) replaces upstream's 42-column stats panel. Tapping the band opens that panel as a drawer; the map button beside it shows the minimap as a large popup (tap outside to close) instead of keeping it on screen. The map fills the rest of the frame above a 4-line message pane (`--more--` and prompts appear there); when more was said since the last command, the pane grows over the map until the next one, so nothing scrolls away unread (`host.js` `fit_messages`). **Pinch** to zoom the map (remembered; `client-host/host.js` `map_gestures`): the client draws the tiles at the new size (upstream's cell size, shrunk to fit the line of sight, times the zoom; in text mode the glyphs' font), so zooming in shows less than the line of sight; the level map (`X`) keeps its own scale. **Drag** to look around over what has been seen (the client's view centre, as upstream's minimap "farview"); the map follows the finger, not a square at a time, and the player's next move centres the view again. **Steps glide** (`map_glide`, on every screen size): upstream's client redraws the map a whole square further with each step; here the map slides that square in about an eighth of a second (steps that follow each other run into one even movement, however fast), the character staying in place on the screen and the monsters that moved gliding too. A longer way (a teleport, stairs) is shown at once, as is everything where the device asks for reduced motion. Taps and long presses on the map work as before at any zoom or position. Popups and menus use the whole frame and scroll. The frame sits in the space the shell's controls leave, so nothing is hidden under the dock or pad.

**The command set.** DCSS has about 70 commands bound to keys, far more than Brogue. The goal is that every one is reachable by touch without a settings screen, a help page or the keyboard. Three levels:

1. **Dock: six buttons for the map**, one per kind of action, each leading with the most common one. Which six depends on whether hostile monsters are in view.

   Exploring (nothing hostile in view):

   | Button (tap) | Long-press fan (slide and release) |
   |---|---|
   | **Explore** `o`, or **Rest** `5` when badly hurt | Rest (or Explore), Wait, Run (next direction), Fight `Tab`, Attack (next direction), Quiver `Q`, Swap weapons `'` |
   | **Stairs**: what `<`/`>` does where you stand: **Down >**, **Up <**, **Pray** (altar), **Shop**, **Enter >** (portal), **Exit <** (portal vault exit); elsewhere, and on the way out of the dungeon until you have the Orb (it ends the game), **Travel** `G` | The others of Down `>`, Up `<`, Travel `G`, Map `X`, Find `Ctrl-F` |
   | **Pick up** `g`, only with something here that can be picked up | Items here `;`, Autopickup `Ctrl-A`, Drop `d` |
   | **Cast** `z` with spells; else **Learn** `M` with a spell that could be learned, else **Ability** `a` if there is any, else **Evoke** `V` | The others, Spells `I`, God `^`, Force cast `Z` |
   | **Pack** `i` | Pick up `g`, Equip `e`, Unequip `c`, Quaff `q`, Read `r`, Drop `d`, Items here `;` |
   | **Look** `x` | Map `X`, In view `Ctrl-X`, Status `@`, Skills `m`, Resists `%`, Overview `Ctrl-O`, Mutations `A` |
   | **More** | The palette: every command by category (Movement, Combat, Magic, Items, Information, Game) |

   Down stairs, branch stairs, portals, altars and shops underfoot make the stairs button the emphasized one; up stairs and portal-vault exits (where arriving puts you) do not, unless you carry the Orb or Zot is approaching, which also moves the stairs button first.

   Fighting (hostile monsters in view; auto-explore and resting are refused then, so neither is offered):

   | Button (tap) | Long-press fan |
   |---|---|
   | **Fight** `Tab` | Strike `v`, Attack (next direction), Swap weapons `'`, Wait `s`, Shout `t` |
   | **Fire: *quiver*** `p`, labelled from the game's quiver ("Throw: 3 darts", "Cast: Magic Dart") | Aim `f`, Quiver `Q`, next `)` / previous `(` quivered action, Throw `F` |
   | **Cast** `z` (or **Ability** `a`) | as above |
   | **Quaff** `q` with a potion in the pack, else **Read** `r` with a scroll, else **Evoke** `V` with a wand | The others, Pack `i`, Equip `e`, Unequip `c`, Pick up `g` |
   | **Look** `x` | as above |
   | **More** | The palette |

   At half health or less DCSS refuses autofight and one-tap fire ("You are too injured to fight recklessly!"), so the buttons become **Attack** `v` and a **Fire** aimed by hand `f`, and Quaff and Read both show, each only with something to use. Against a nasty monster (the highest threat, red in upstream's monster list), or a tough one while that hurt, the way out leads: the stairs underfoot, else **Quaff**, else **Read** (first the potion or scroll with an enemy adjacent, who would follow down the stairs), then the fight; a spellcaster's god powers get a button too. With the Orb, or with Zot approaching, stairs underfoot lead whatever the threat. Look gives way when the dock is full. What is in the pack comes from the game's own inventory messages.

   A latched Run or Attack stays visible (pressed) in the first slot in both docks, also when wounded.

   *Where it comes from:* `client-host/host.js` reads the WebTiles client's own map knowledge after each map update, the way upstream's `monster_list.js` does (read only): visible monsters with hostile attitude (leaving out what the monster list leaves out, such as plants), how many are adjacent and the highest threat, and the player's cell's minimap feature (stairs up, down, branch, portal, feature) plus its feature tile name (altar, shop, portal exit). It posts `{hostiles, adjacent, maxThreat, underfoot}` to the adapter. The Orb and Zot come from the status lights; spells, abilities, what lies here and the terrain from the engine itself (`port/rogue-archive-state.cc`).

2. **The thumb pad** moves (vi keys `hjklyubn`), its centre waits a turn (`s`). **Run** latches Shift and **Attack** latches Ctrl for the next direction (attack that square without moving, `Ctrl+hjklyubn`); a latch shows pressed while on. The same pad moves the cursor while targeting and on the level map.

3. **Dialogs** (`games/dcss/adapter/sheets.ts`; Settings, **Menus**: on phones by default, "As the game draws them" gives upstream's own, with its tiles and the docks below). Lists (the pack, what to drop, pick up, equip or drink, spells, abilities, memorising, travel, what a search found, what is in view, the quiver, shops, acquirement, recognised items), yes/no questions, one-key prompts (orders to allies, what to adjust, a god's offers, a card to choose), typed answers (search, annotations, names, inscriptions, how many), and the pages of text written for 80 columns (`pages.ts`: the help and its manual, a section at a time, the aptitudes, the character overview, the dungeon overview, the character file) are the site's dialogs: one tap answers, what is worth knowing is under each line, and the menu's own keys are buttons. In a shop, tapping marks items to buy, **Shopping list…** puts one on the list, and what the gold comes to stays in view. In lists of items a stack has a count (drop 3 of 9), **Describe…** shows an item before it is used, and **Category** turns the pages of the pack. Descriptions keep upstream's drawing, wrapped to the phone's width.

   The **skill menu** `m` is a dialog in every setting and on every screen size, because upstream's web client shows nothing at all of it: each skill with its level, whether it is trained, its share of the experience and its aptitude; Manual or Automatic, All skills, Show cost, Describe…, Set target…. DCSS does not let a player leave it while nothing is trained; the dialog then has no Close and says why.

4. **Context docks.** The dock changes with what the game is waiting for. It follows `input_mode`, popups, menus and text prompts (`games/dcss/adapter/state.ts`):

   | Context | Dock |
   |---|---|
   | Start screen | (none: the start screen's own buttons and name field) |
   | Character creation, game menu | OK, the step's own extra keys (Recommended and Random species, background or weapon), Back; Type when there are none. "Do you want to play this combination? [Y/n/q]" (a random or recommended character): Yes, No, Cancel |
   | Menus and popups (inventory, descriptions, character sheet) | What the screen's own key help or its list of actions offers, as buttons ("(t)ake off, (d)rop, (i)nscribe" on a description, "[!] buy\|examine items" in a menu), ◀ Category and Category ▶ where the pack shows one kind at a time; Page ▲/▼, Select, Type, Close |
   | Travel menu (`G`, tag `travel`) | Down `>`, Up `<`, Repeat `Tab` (last destination), Altars `_`, Close, Type; the branches are the menu's own items |
   | Pick up and other multi-select menus (tag `pickup`, or the multi-select flag) | Accept, All `,`, Page ▼ (▲, lines), Close, Type |
   | Item menus (quaff, read, equip, unequip…; tag `use_item`) | Select, Describe `?` (the selected item), **→ *mode*** `!` and **→ Equip / → Unequip** `Tab`, each labelled with the mode it switches to, read from the menu's key help (only those it offers), Page ▼ (▲, lines), Close, Type |
   | One-key prompts ("What are your orders?") | A button for each key the question names, Cancel |
   | Confirming a cast ("Casting: Magic Dart") | **Cast *spell***, Other spell, Cancel |
   | A god's page at an altar | Join, the page's other panes, Close; Yes and No for its question |
   | `--more--` | Continue, Skip |
   | Yes/no question | Yes, No, **Always** `A` when the question offers it, Cancel |
   | Level-up stat increase | Str `S`, Int `I`, Dex `D`, Type (the game re-asks on Escape) |
   | Item prompt ("Quaff which item?") | Choices (`?` lists them), Type, OK, Cancel |
   | Text field | Type, OK, Cancel; a prompt asking for a word ("Confirm with "quit"") offers it as one button (**Abandon character**), and Cancel |
   | The end of a game (after the morgue file is written: the inventory, then "Goodbye" with the scores) | **Continue** (Page ▲/▼ in the inventory), back to the start screen |
   | Aiming (fire, throw, cast at a target; `TARGET_PATH`) | Fire (or *Stop here* `.`), Next (or Previous, Info), Quiver ▸ `)` (or ◂ `(`), Cancel, plus the pad |
   | Looking (`x`, or a spot to target; `TARGET`) | Select (or *Stop here*), Next (or Previous), Info `v`, Cancel, plus the pad |
   | A direction (`TARGET_DIR`) | The pad, Cancel |
   | Level map | Travel, Stairs `>` (`<`, altars, portals, traps, items, yourself), Next level `]` (previous, go to a level), Info (annotate, waypoints), Exclude, Close, plus the pad |
   | Busy (travel, resting) | Stop |

Upstream's own touch-friendly pieces stay. Tapping the map travels there, the action panel above the map offers one-tap use of consumables, and every menu item and creation choice is tappable. `games/dcss/tests/conformance/key-coverage.ts` checks that each touch command sends the key upstream binds to that command (`cmd-keys.h`), and for keys a prompt reads itself (travel's `Tab` and `_`, yes/no's Always, the stat increase) that the prompt still handles them; `upstream-drift.ts` checks what the touch controls read from the client and the game (map knowledge, monster attitude, minimap features, menu tags, the stat question, the Orb and Zot lights).

The palette also has the commands no dock leads with: cycle the quiver `(` `)`, attack without moving (the Attack latch), add a macro `Ctrl-E`, and save now `Ctrl-S` (save and exit without the question).

## Sil-Q

Sil-Q draws an 80×24 text screen (`games/sil-q/adapter/index.ts`, drawn with `packages/term-view`), or with Display set to Tiles, the map with Sil-Q's own tiles by MicroChasm in square cells (on desktop between the text sidebar, message line and status line; on phones the whole map view), the rest staying text.

- **Layout on phones:** a status band replaces Sil's sidebar: health, voice and depth; a row with what Sil's sidebar and status line show about the character (stealth mode, the song and minor theme, hunger, Entranced, Blind, Confused, Afraid, Poisoned, Bleeding, Stun, Slow/Fast, a light about to go out), with Sil's own wording and thresholds; and the newest message. Tapping it opens the message log. The map is drawn at a readable cell size following the player; pinch to zoom, drag to look around (it recentres when the player moves). The title screen and character creation are fitted whole.
- **Menus, questions and texts are sheets** (setting *Menus*: phones and tablets, always, or as the game draws them; `adapter/ask.ts`). Sil says what it asks (`port/ask.c`, hooks put in front of Sil's own functions), so the lists hold what the game itself accepts: item prompts by name; the pack and the gear, where a tap on an item shows what can be done with it and does it to that item; songs with what they do; abilities as *yours* (a tap switches one on or off), *within reach* (with the price) and *not yet* (with what is missing); attributes and skills with a stepper each and the points left; the main menu, options, knowledge menus; amounts with one, half and all; typed answers; descriptions, notes, help texts and old messages. Smithing is a page to read: the item so far, how hard it is, what it takes and what of that is missing.
- **Without sheets**, the same lists are drawn over the dimmed map; the dock names the choices. A tap on a row of the pack does nothing there: letters are commands in Sil's inventory, not items.
- **The character** is a dialog too (`adapter/character.ts`): Sil's three columns of numbers for 80 characters stand one under another in full-size text (combat, attributes, skills, progress, background, the history), read off the page Sil drew, labels told from values by their colours. The same dialog is the first page about a dead character, followed by what they wore and carried.
- **Full-screen pages** (the map, the knowledge browsers, monsters and objects in view; without sheets the character too) are fitted whole, start below the shell's tools, and zoom with a pinch; the keys they name are buttons.
- **Long-press on the map** looks at that cell: Sil's look command, `p` (back to the player, free cursor), then one step per cell, so the prompt line describes what is there (Target, Recall, Cancel in the dock).
- **Situation** comes from read-only fields the port adds to its snapshot (`port/main-web.c`): what is underfoot (stairs, a forge, an object, the Iron Crown), `on_the_run`, unspent experience against the cheapest ability whose prerequisites are met (priced as the abilities screen does), visible monsters in line of sight and adjacent (from the monster list, as `[` counts them), a bow and arrows in the first quiver, known closed doors next to the player, an unopened chest or a skeleton underfoot, whether there is a song to sing, someone to change places with, anything to drink, eat or throw, and what the next skill point costs. Which wait it is at comes from the game too (`inkey_flag`, the function that asks), never from guessing at the text.
- **Hiding the page saves the game** (and about once a minute while playing), at the next moment Sil waits for a map command, with Sil's own save. A page the browser closes in the background is continued with **Continue *name***. The tutorial can't be saved, as in the original. The save is still used up by dying.
- **Skip -more- prompts** (setting, off): Sil's own option "Automatically dismiss -more- messages". Off, because skipped messages can hide danger.
- **Keysets:** buttons send Sil's original keys. If the player turns on `hjkl_movement` or `angband_keyset` (the snapshot carries the keyset in use), map commands are sent after Sil's keymap bypass `\`, so each button still does what it says; directions are digits, which every keyset maps to movement.

| Context | Dock |
|---|---|
| Title menu | The menu's lettered choices as buttons and **Continue *name*** for each saved character; OK, Back, Type. Screens that wait for a key (the opening verse, the scores) offer **Continue** |
| Character creation | Race and house: the current menu's choices (the races stay on screen beside the houses), **Random** (`*`), **Options** (Sil's challenge options can only be changed here). Attributes and skills: a sheet with steppers; **Accept (N left)** says what would stay unspent and stands out only when nothing is. History and age/height/weight: a small dialog each, with **Write your own** or **Choose your own** (`m`), **Reroll** (Space), **Accept** and Start over; without sheets, Reroll and Accept. The name: a sheet with **Random name** (Tab). Every step has **Start over** (Escape, which Sil uses to restart the character). The pad keeps Sil's arrow keys, Enter in its centre |
| "Open saved character" name prompt | The saved characters by name; Type a name, OK, Back |
| Map, exploring | The context lead (below) · Stealth (toggle, lit while on; fan: sing, run) · Rest (fan: hold, run, exchange places, open, close, bash, disarm, tunnel, alternate action, stairs, pick up), or **Open door** (`o`; Sil's alternate action would bash it) when a closed door is next to the player · Pack (fan: equipment, wear, take off, eat, drink, use, drop, staffs, instruments, examine, fire, throw) · Look (fan: monsters and objects in view, map, character, abilities, smithing, knowledge, messages) · More (every command); the pad with Hold in the centre. Rest leads when wounded and nothing else does. A song being sung keeps its button (it uses the voice while you explore). On the run with a Silmaril: **Run** instead of Rest |
| Map, monsters in view | Lead · **Fire** with a bow and arrows in the first quiver (fan: second quiver, throw, throw at nearest), else **Throw** (at the nearest, when something carried is made for throwing) · **Oil** with a flask of oil in the pack (`t` and the flask's letter; the aim prompt follows. Look gives way to it) · **Sing** showing the current song, once there is a song to sing · Stealth · Look · Pack · More. During the truce in Morgoth's throne room, where a shot or a blow ends it, Stealth and Sing lead and nothing that attacks is one tap away |
| Map, monster adjacent | Lead · Quaff with a potion (fan: eat, staffs, instruments, hold), else Hold (fan: rest; the pad's centre holds too) · Sing · Throw (or **Oil** with a flask) · Exchange places with the ability for it (fan: doors), else Stealth · Pack · More (attack by moving into the monster with the pad) |
| Map, below half health with monsters in view | Stairs if standing on them · **Quaff** (fan: use) and Eat herb, **Staff** and **Horn**, when there are any; with none, Fire or Throw · Sing · Pack · Look · More |
| Context lead | The Iron Crown underfoot → **Prise** (`k`); fleeing with a Silmaril (`on_the_run`) → **Up** `<` on stairs up (down is not offered); stairs underfoot → **Down** / **Up**; a chest or bones underfoot → **Open chest**, **Disarm chest** or **Search bones** (Sil's alternate action, `/` and 5, with no monster in view; an open chest and searched bones are left alone); another object underfoot → **Pick up**; with no monster in view, a forge → **Smith** (`0`), Hungry with something to eat → **Eat**, enough unspent experience for an ability → **Abilities** (Tab), or for a skill point → **Raise skills** (the character sheet's `i`) |
| Item prompt ("Drop which item?") | A sheet, or a button per item: every item the prompt takes, from the pack, the gear and the floor; Cancel |
| Pack and gear | A sheet; without sheets: Wear or wield (gear: Take off), Eat, Quaff, Use, Examine, Drop, the other list, Close; each then asks for its item |
| Song prompt ("Sing which song") | A sheet, or the songs offered, by name (the one being sung lit); Stop singing (`s`); Exchange themes (`x`) when weaving themes; Cancel |
| Character sheet (a dialog; without sheets the page as Sil draws it) | Raise skills (leading when a point can be bought), Abilities, Notes, Change name, Save to a file, Close |
| Monsters or objects in view | All on screen / Only in sight (the key that opened the list), Close |
| Knowledge browsers | The pad; Recall; Close |
| Looking around the level (`L`) | The pad moves by a part of the level, shown whole; Back to you |
| Help pages (a dialog: Sil's columns one under the other) | Previous page, Next page, Close |
| Menus and lists | A sheet; without sheets: the lettered lines as buttons, Close, Select, Type; the pad (abilities and smithing screens use arrow keys) |
| `-more-` · yes/no | Continue, Skip · Yes, No, Cancel |
| "Please verify ABORTING by typing the '@' sign" (Kill character, `Q`) | **Kill character** (`@`), Cancel |
| The tombstone and the menu after death (files.c `final_menu`) | In reading order: Scores, Inventory, Dungeon, Messages, Character, Add a note, Save character sheet, then the lead **Back to title** (`h`) |
| Aim ("'f' for closest") | The pad; **Nearest** (`f`; **Target** once one is set), **Choose target** (`*`; Re-target), Cancel |
| Direction (open, close, bash, tunnel, disarm) | The pad and Cancel only: these prompts take no target |
| Look / target | The pad; what the prompt offers: Target (`t`), Next (Space; **More** when the prompt says `-more-`), Recall (`r`) for a monster; Cancel |
| Text field | Type, OK, Cancel |

`games/sil-q/tests/conformance/key-coverage.ts` checks that each command sends the key Sil's `process_command` binds to that action.

### DCSS start-up and character creation on phones

- From Start until DCSS shows its first screen, the start screen shows "Preparing the dungeon for *name*…" with a spinner and the seconds elapsed. DCSS's caches ship prebuilt, so this takes a second or two; the dock stays empty meanwhile.
- Character creation takes the screen's full width on every step. A first tap on a species, background or weapon shows what it is (upstream's description, which desktop shows on hover, pinned at the bottom of the screen); a second tap, or OK, chooses it (`client-host/host.js`).
- Character creation's species and background columns are flowed into one scrolling column on phones, column by column with each group's heading (`client-host/host.css`; `host.js` orders the items from upstream's grid placement). The status band reads "New character" until the character exists.

## Rogue

Rogue's 80×24 screen is drawn with `packages/term-view` in monochrome (curses standout in reverse video), or with Display: Tiles (RLTiles) or 1-Bit (Kenney's 1-Bit Pack) the map in pictures at a readable size; a start screen (`packages/start-screen`) names the character or continues a saved game.

- **Layout on phones:** a status band (hit points first, then level, gold, strength, armour and experience, chips for Hungry, Weak, Fainting, Blind, Confused and the like, and up to two lines of Rogue's message; tap for the message log), the map at a readable size following the hero (pinch to zoom, drag to look around); long press on the map identifies the symbol there (`/`).
- **What Rogue is waiting for** comes from the game itself (`port/rogue-archive.c`), with the data the question is about, not from the text on the screen.
- **Dialogs:** the pack (an item offers what can be done with it: the likely thing first), item questions (the things that fit; "You have nothing to read." instead of a dead end), the options as one form, naming, Discoveries, the commands, "What is this?", the yes/no questions and the end of a game. Menu → Menus → As the game draws them gives Rogue's own screens with the docks below.
- **Leaving:** the game is kept when the page is hidden, closed or dropped, and continues at the last command (Rogue's own save on a dropped line). Leaving asks "Save and leave".

| Context | Dock |
|---|---|
| Map | Search (fan: rest, search ×10, rest ×10, run, careful run, pick up, step over, identify trap) · Rest (fan: rest ×10, search ×10, fight, throw, zap, again) · Pack (fan: eat, quaff, read, wield, wear, take off, ring on/off, drop, call, one item, again) · Run (fan: careful run, again) · Look (fan: discoveries, last message, weapon, armor, rings, help) · More, plus the pad with Search in the centre. Leads: an object underfoot → Pick up; a monster next to the hero → "Fight ↖B" (`f` and the direction, one tap; only the direction while hallucinating); one further off in a straight line, with something made for throwing in the pack → "Throw →K" (the direction and the item, one tap); other monsters in sight → Zap or Throw; below half the hit points with a monster about → the stairs underfoot, else Zap, Read and Quaff, as far as the pack has any, before Fight; with nobody about → Rest ×10; an aquator in sight with armour worn → Take off; Hungry with food in the pack → Eat; on the stairs → Down >, with the Amulet Up <. While floating, stairs and things underfoot are out of reach and don't lead. A latched Run (⇧) or careful run (⌃, Ctrl+direction) turns the next pad direction into a run; any other action lets go |
| `--More--` | By default not shown: Menu → `--More--` prompts → Continue automatically (the default) sends Space as soon as Rogue shows it; the message stays in the band and the log. With Wait for a key (original): Continue, plus the pad: a move or search continues first, then acts (Rogue ignores every key but Space at `--More--`, which in a fight comes after almost every blow) |
| Detected monsters, magic or food over the map | Close; never continued automatically |
| "Which direction?" | The pad; Cancel |
| Busy (running, resting, a repeat count) | Nothing: Rogue reads no keys until it is done |
| With Rogue's own screens: item question | The things that fit, Show items, Cancel |
| … the pack | The lettered lines; a tapped one offers what can be done with it; Close |
| … options, one line at a time | True, False or the style; Next; Back; Stop |
| … yes/no | No first; Yes |
| … typed answers | Type, OK, Cancel |
| … the tombstone and the scores | Continue (Enter); the top ten Rogue then prints is shown on the start screen |

`games/rogue/tests/conformance/key-coverage.ts` checks each command against `command.c`.

## HyperRogue

HyperRogue draws its own interface with WebGL (upstream's web build), so the phone layout keeps it whole: the canvas fills the area the shell's controls leave (upright: below the floating tools and above the dock; sideways: the column between the rails), at up to twice the CSS resolution, and the game lays out its own HUD (kills, score, messages) for that size. Touch follows upstream's mobile version (`mobile.cpp`) on top of the web build's click handling: the finger shows what is under it (the game's hover), lifting it acts there (move towards the cell, attack, use a ranged orb on it, choose a menu line), and holding still for half a second asks for help about it (the desktop's right-click). Upstream's Android interface itself (`mobile.cpp`, its on-screen compass) is built around the Android app's own platform code, so it is not compiled in.

| Context | Dock |
|---|---|
| Map | What applies, first: Aim (a ranged orb is held and can be used on something in view) · Fire (crossbow mode; lit while aiming, with the reload count) · Wind jump `t` (strong wind) · Drop Dead Orb `g` (Dead Orbs carried) · Orbs `i` (Orb Strategy) · Mark (in or next to the Minefield). Then Centre (fan: rotate either way) · Overview `o` (fan: Inspect) · Quest (fan: help, new game, menu; "Cancel fire" while the crossbow aims, as Esc does) · More, plus the pad (vi keys, Wait in the centre) |
| Guided tour | **Next slide** (fan: previous) · the slide's own command, by its name · On a sphere (fan: On a plane), then **Back to the slide** · Centre · Tour menu · More, plus the pad |
| Menus as the game draws them | Back (Esc) and what a tap on their lines cannot do: Yes and No for a question; Done, More, Less and the keyboard for a value; pages; scrolling and sorting the scores |
| Caught (game over): the quest screen the game opens | **New game** (F5; casual mode with a checkpoint: **Load checkpoint**; the tour: **Teleport away**), Back (look at the scene) |
| Caught, looking at the scene | The same, then Quest (the score), Menu |

**Sheets:** the game draws its menus in small text (about 8 px on a phone). They are sheets instead (`games/hyperrogue/adapter/sheets.ts`), from the lines the game itself lists: the quest screen, start menu, special modes, settings, help and questions, and the lists it draws: the world overview (each land with its treasure and orb, and their help), the scores (sorted several ways), pure tactics mode's lands, Orb Strategy mode's orbs. A value has Less, More, its default and a field to type in. Once caught, the quest screen leads with going on. Only what needs the map or a drawing beside it (editors, geometry tools, colour pickers) stays drawn. With the setting Menus as the game draws them, all of them do. Either way the game's own text is no smaller than 12 px on phones.

What a tap on the map does can be switched from the dock (lit while on):

- **Aim** (shown while a ranged orb is held and something in view can be its target): upstream's own "touch for ranged" mode (`touchmode`, which its `touch_interface` button cycles; the port sets it with `ra_set_touch_mode`). The next tap always targets a ranged orb there, with the game's messages if it can't, and never walks: the desktop's Shift+click. Aim ends once a turn passes (the orb was used) or no ranged orb is left. Without Aim, a tap on a distant cell still uses an orb if one applies (as upstream's mobile version); while the finger is down the hint names the orb a release would use ("Release uses Orb of Teleport", from the game's `orbToTarget`).
- **Inspect** (Overview's fan): upstream's "touch for info" mode: taps show help about the cell (the desktop's right-click), never move, until switched off.
- **Mark** (Minefield): taps mark or unmark a possible mine (the adapter points at the cell, then presses `m`, upstream's key for the cell under the pointer). Ends on leaving the Minefield.

A small hint above the dock says which mode is on, and shows the Orb of Safety's charge while it is powered ("leaving now keeps this game"), and with several players that each moves by a tap next to them. Leaving says what HyperRogue does with the game: kept with an Orb of Safety, back to the last checkpoint in casual mode, otherwise ended and its score recorded (or not, in the modes HyperRogue does not record). `t` targets the cell at the centre of the view, which after any move is the player, so the dock offers it only with strong wind (where it jumps); it stays in More.

`games/hyperrogue/tests/conformance/key-coverage.ts` checks each command against `control.cpp`, `quit.cpp` and `tour.cpp`, including the touch modes the dock switches.

## NetHack

NetHack's interface is its window port (`games/nethack/adapter/windowport.ts`), drawn as tty draws it on an 80×24 screen (see [games/nethack/PORTING.md](../../games/nethack/PORTING.md)).

- **Layout on phones:** a band with NetHack's two status lines (hit points as a bar) and the message line (tap for the message log); the map at a readable size following the hero (pinch to zoom, drag to look around), in text or NetHack's own tiles; menus, questions, typed answers and texts (the inventory, character creation, help, "Things that are here") as the site's own dialogs, built from the whole menu or text NetHack passes its window port. With Settings → *Menus* → as the game draws them, NetHack's own screen of it is lifted into a large sheet over the map, whose "a - item" lines can be tapped.
- **Taps and presses** (the design: [nethack-controls.md](nethack-controls.md)):
  - a menu line chooses it (its key, as tty); a text window, a menu only to read or `--More--` continues on a tap anywhere;
  - a map cell: NetHack's own click action (`mouseaction`): far away travels there, next to the hero moves, attacks or opens;
  - the hero: NetHack's menu of what can be done here (`#herecmdmenu`: stairs, pick up, loot, fountain, altar…);
  - a long press next to the hero: its menu of what can be done there (`#therecmdmenu`: doors, walls, pets, monsters, traps); farther away: what is there (farlook, `;`);
  - while choosing a position: the cell; while asked for a direction: the direction towards the cell.
- **--More--** continues by itself (Settings → *--More-- prompts* → wait, to read each one); the band shows this turn's messages whole, up to about six lines of them (and says how many earlier ones are in the log).
- **Dock:** from a read-only snapshot of what the player sees and knows (never hidden state):

| Context | Dock |
|---|---|
| Exploring | A lead when the place or moment calls for it (Up/Down on stairs, Pick up or Loot, Offer on an altar with a corpse, or with the Amulet on the Astral Plane, Up with the Amulet, Apply on the vibrating square, Fountain… or Sink… with the game's own menu for it (drinking there is a gamble), Sit on a throne, Eat when hungry, Pay in a shop, Drop several when burdened, Enhance after "You feel more confident"; Apply for a unicorn horn when confused, stunned, blind, ill or hallucinating) · Search, or Rest ×20 below two thirds of the hit points (fan: rest, ×10, ×20, here menu) · Travel (fan: to the stairs, stairs, run, jump) · Pack (fan: eat, quaff, read, wear, wield…) · Look (fan: look here, discoveries, equipment, overview…) · More |
| Fighting (a hostile monster next to the hero or lined up) | Fight ↖x (one tap, at the monster) · Fire →x (quiver loaded, monster lined up) or Throw · Cast with spells, Zap with a wand · Quaff · Elbereth · More. Below half the hit points: Flee ▴ and Quaff before more shots. No one-tap Fight on a floating eye, nor bare-handed on a cockatrice |
| In trouble (stoned, slimed, strangled, ill, weak from hunger, low hit points) | Pray (never in Gehennom, where no god answers) · Quaff · Elbereth · Fight ↖x or Flee ▴ (NetHack's own travel to up stairs the hero has seen) · Pack · More |
| Question ("[ynq]") | Its answers as buttons (Yes, No, Quit, All; other letters as themselves), Cancel |
| Item prompt ("What do you want to eat? [fg or ?*]") | On a phone the suitable items open at once (`?`), whatever asked (a button, the game's own menus, the keyboard), once per question; on desktop for touch commands; up to three items are buttons of their own (letter and name); Choose, All items (`*`), Hands (`-`) when offered, Cancel |
| Direction | The pad (Self in the centre), At ↖x (the monster), Down `>`, Up `<`, Cancel; or tap towards a cell |
| Position (travel, farlook, jump…) | Select (also the pad's centre; the pad moves the cursor), Monster (fan: objects, doors, altars, anything, unexplored), Stairs (fan: up, traps), Yourself, Cancel; or tap the cell |
| Menu | Choosing one: a button per line when there are five or fewer, else its Random line (`*`); Accept and All (several to choose), pages, Cancel, Type; a menu to read: pages and Close |
| Text window, `--More--` | Next or Continue, Close |
| The end of a game ("Do you want your possessions identified?" and the questions after it) | Yes, No, **Skip to the end** (`q`); the lists after them: Continue; the tombstone and "Goodbye": Continue; then NetHack's scores on the start screen |
| Typed line, extended command | Elbereth when engraving (with strategy shortcuts on), Type (the keyboard), OK, Cancel |

The window port tells NetHack its windows are up (`iflags.window_inited`, as tty does), so the end of a game shows the tombstone and the "Goodbye" summary, and the scores NetHack prints after closing its windows reach the start screen.

Character creation: "Shall I pick a character for you?" answers as Pick for me, Let me choose, Pick, no questions, Quit; the role, race, gender and alignment menus have a Random button; "Is this ok?" has a button per choice.

The Elbereth button (fighting, trouble, the command list; only with Settings → *Strategy shortcuts* on, off by default, since the game never tells you about Elbereth directly) engraves it in the dust: `E`, fingers, no to adding to an engraving, the text; every question is still the game's, and the game decides whether it works.

## Angband

Angband draws an 80×24 screen (`games/angband/adapter/index.ts`, drawn with `packages/term-view`), or with Display set to Tiles, the map with Adam Bolt's tiles through Angband's own graphics mode, in square cells (on desktop between the text sidebar, message line and status line, at the size that fits the whole map panel; on phones the whole map view). Angband 4.2 has mouse support of its own, so on any screen a tap is a click on that cell, as a mouse would give it.

- **Layout on phones:** a status band replaces the sidebar: health (with a bar), mana for casters, level and depth (Town, or feet and level); Angband's own status line (light, hunger, speed, timed effects, what is underfoot) as it words it; and the message line. Tapping it opens the message log. The map is drawn at a readable cell size following the player; pinch to zoom, drag to look around (it recentres when the player moves). The savefile menu, character creation, stores and full-screen pages (the character sheet, knowledge, help) are fitted whole, with their choices also as dock buttons.
- **The character sheet and the help** are dialogs (`adapter/pages.ts`). The sheet's panels stand one under another in full-size text, read off the page Angband drew (labels told from values by their colours); its second page keeps its marks per piece of equipment, two tables beside each other. The same dialog is the last step of a new character, the roller, the quick start and the first page about a dead character, followed by what they had. The help is the file Angband has open, whole: prose as prose, tables of keys as a list.
- **Full-screen pages** (the point-based stats, the map, knowledge menus, and any page drawn over the whole map) are fitted whole; pinch to zoom in (around the cursor) and drag to move about; each new page opens fitted. Keys a page names in its prompt ("'c' to change name, 'h' to change mode") are buttons.
- **Menus, questions and texts are sheets** (setting *Menus*: phones and tablets, always, or as the game draws them; `adapter/ask.ts`). Angband says what it asks (`port/ask.c`, through its own `textui_input_init` hooks and menu code), so a sheet holds the whole list, not the page in view: creation's menus with what each choice brings; the pack, with a menu for each item; shops and the home with prices and what the purse allows; spells with level, mana, chance of failure and what they do; options with their values; knowledge menus; amounts; typed answers; descriptions. Rows that cannot be chosen say why.
- **Without sheets**, text over the map (the inventory, item prompts, the command menu, context menus, monster and object lists) is drawn over the dimmed map, which leaves the list's own text out; item lists include their weight column; a button per item only when there are three or fewer; tap a row to choose it (a click on it, which Angband's menus take), tap outside to close (Escape).
- **Hiding the page saves the game** (and about once a minute while playing), at the next moment Angband waits for a map command, with Angband's own save. A page the browser closes in the background is continued from the savefile menu.
- **Auto-explore** and **Skip -more- prompts** (settings, both off): Angband's own options `autoexplore_commands` and `auto_more`. Off, as Angband has them; skipped messages can hide danger.
- **Taps on the map** are Angband's clicks (`ui-context.c`, the `mouse_movement` option, on by default): next to the player walks there (attacking a monster in the way), farther away travels there by Angband's pathfinding (stopped, as running is, when something comes into view); on the player picks up or holds. **Long-press** looks at the cell (Alt+click: look mode with its cursor there; Next, Target, Recall, Close in the dock). On desktop, right-click opens Angband's context menu for the cell.
- **Situation** comes from read-only fields the port adds to its snapshot (`port/main-web.c`, read with upstream's own predicates): stairs, a shop entrance or objects underfoot; visible monsters in view and adjacent, with the direction to an adjacent one (the current target first); a launcher with ammunition (`player_can_fire`); a spellcasting class and whether it can cast now; known closed doors, chests, traps and veins with treasure next to the player; hunger, and whether there is anything to eat, drink, read or throw; a spell to learn; whether someone can be stolen from; resting or running. Whether it waits for a map command comes from the game too (`inkey_flag`), never from guessing at the text.
- **Keysets:** buttons send Angband's original keys, or the roguelike keyset's when that option is on (the snapshot carries it; each command knows both, from `ui-game.c`'s tables). Movement uses the arrow and Home/PageUp/End/PageDown keys, which `pref.prf` maps to walking in both keysets; Run latches Shift for the next direction.

| Context | Dock |
|---|---|
| Splash screen, scores and other "press any key" pages | Continue (Enter), Skip; on pages left with Escape (the scores), Done and Next page |
| Savefile menu (Angband's own, at start and after save and quit) | **New character** and **Continue *name*** for each savefile (two clicks on its row: the menu moves to a row on the first and chooses it on the second); the pad |
| Character creation | The screen's lettered choices (race, class, how to roll stats); OK (Enter), Random (`*`), Back (Escape); the pad (up/down move, left/right change the point-based stats) |
| Map, exploring | The lead (below) · up to two of what the place calls for: **Eat** when hungry with food, **Study** with a spell to learn, **Open chest**, **Disarm** a trap next to the player, **Door** (`o`), **Tunnel** at a vein with treasure · with Auto-explore on, **Explore** and **To stairs** · Rest (`R`, Enter: as needed; fan: hold, run, open, close, disarm, tunnel, alter, stairs, pick up) · Cast for casters who can cast now (fan: browse, study, staffs, wands, rods, activate) · Pack (fan: equipment, quiver, wear, take off, eat, quaff, read, use, drop, examine, fuel) · Look (fan: map, monster and object lists, character, knowledge, messages, locate) · More (fan: Angband's command menu); the pad with Hold in the centre |
| Map, monsters in view | Lead · **Fire** at the nearest (`h`; roguelike Tab) with a launcher and ammunition, else **Throw** with something made for throwing · Cast · **Use** with a wand, staff, rod or activation that works now · Look · Pack · More |
| Map, monster adjacent | Stairs if standing on them · **Attack** (one tap: a move towards the monster) · **Steal** (rogues) · Cast · Use · Fire/Throw · Pack · More |
| Map, below half health, blind or confused with monsters in view | Stairs if standing on them · **Quaff** (fan: eat, use), Read and Use, when there is anything to drink, read or use · Attack if one is adjacent · Cast · Pack · More |
| Lead | Down/Up on stairs · **Enter shop** on a shop entrance (`,`, which enters it) · **Pick up** with objects underfoot |
| Item prompt ("Drop which item? (Inven: a-d, / for Equip, ESC)") | The items by letter and name; Worn/Pack (`/`), Quiver (`\|`), Floor (`-`) when offered; Cancel |
| Store or home | A sheet: the wares with weight and price (what the purse or the pack does not allow says so), Sell, Examine, Leave; without sheets: Buy (`p`), Sell (`s`), Examine (`l`), Pack, Leave (Escape), the wares by letter; the pad |
| Menus and lists | A sheet; without sheets: the lettered rows, Close, Select, Page, Type; the pad |
| yes/no | Yes, No, Cancel |
| Aim ("Direction ('*' or <click> to target, "'" for closest…)") | The pad; **Closest** (`'`), **At target** (`t`) once one is set, Choose target (`*`), Cancel; or tap the map |
| Direction (open, close, disarm, tunnel) | The pad and Cancel; or tap the map |
| Look / target | The pad; Next (Space), Target (`t`), Recall (`r`), Close |
| Text field (name, quantities, rest count, inscriptions) | Type, OK, Back; the character's name: OK, **Random name** (`*`), Type, Back |
| The last step of creation ("'ESC' to step back, 'S' to start over") | **Start playing**, Back, Start over |
| "Please verify RETIRING THIS CHARACTER by typing the '@' sign" | **Retire character** (`@`), Cancel |
| The death menu beside the tombstone (ui-death.c) | In reading order: Scores, Information, Messages, Examine items, History, File dump, Quit, then the lead **New game** (then "Start a new game?") |

`games/angband/tests/conformance/key-coverage.ts` checks that each command sends, in both keysets, the key `ui-game.c`'s tables bind to that command and that no keymap takes first; the conformance replays send the same keys and clicks as the dock and the map gestures.

## DRL

With the Text display (the default), DRL plays its console mode (`games/drl/adapter/index.ts`, drawn with `packages/term-view`): an 80×25 screen of characters, drawn in a VGA text-mode palette with the curses line characters as box drawing. What DRL is doing comes from the engine itself (`games/drl/port/rahost.pas`, [PORTING.md](../../games/drl/PORTING.md)): the dock, the status band and the sheets follow its state, not the drawn screen.

- **Layout on phones:** a status band: health (with a bar; DRL shows a percentage, or current/maximum), the weapon and its ammunition, armour, experience, the level's name, status effects and the like as chips (a nuke's countdown first); then DRL's latest message lines, with the prompt, hint or target it writes over the map's first row. Tapping it opens the message log. The map (rows 2-21) follows the player at a readable cell size; pinch to zoom, drag to look around (it recentres when the player moves).
- **Sheets:** all of DRL's menus, lists, questions and texts: the main menu, a new game's choices, the inventory (an item's own card has Use, Drop, Quick slot), equipment, character, traits (each trait's card says what it does and needs), assemblies, the game menu, message history, settings, help, confirmations, level feelings and stories, the mortem, scores. With the setting Menus as the game draws them, a box DRL draws over the map is lifted over the dimmed map (tap outside to close it), full screens fit the screen whole, and a tap on an entry chooses it (DRL's console code has a mouse; curses only gives it none).
- **Leaving and hiding:** Save and leave works from any screen (DRL's own Save & Quit); if a trait or an answer has to come first, the prompt says so. When the page is hidden DRL keeps a save and goes on, so a page the phone closed continues where it was. Exit in DRL's main menu leaves the play screen.
- **Long-press** on the map opens DRL's look mode (`l`).
- **No modifiers:** the console reads none (as upstream's Linux console), so there is no Run toggle; Run is DRL's own `,` then a direction.

| Context | Dock |
|---|---|
| Map (`map`), nobody in view | What is at hand first: Go down (on stairs), Pick up, Use or Wear (what lies underfoot, by its kind), Open or Close (a door within reach); **Run** (`,`; fan: Rest `W`, Action, Skill), Fire, Reload (only when it would do something; fan: Alt reload, Swap, Unload), Items (`i`; fan: Equipment, Traits, Player, Assemblies), Quick (`1`-`9`, a sheet of the slots; only with something in them), Look, More; the pad with Wait (`w`) in the centre |
| Map, an enemy in view | **Fire** (fan: Target, Alt fire, Alt target, Next target) if the weapon is loaded, else **Reload**, else **Swap to** the prepared weapon; the alternative fire by its name; the rest as above, without Run |
| Map, health at 30% or less | **Use** the smallest med-pack carried leads (fan: the largest, a phase device, Items) |
| Map, an enemy in view and health at 50% or less | The med-pack and **Phase away** (or **Homing phase**, to the stairs) in reach; the class's skill (a marine's run) stays in sight in any fight |
| Map, a nuke ticking | **Go down**, or a phase device, leads |
| Targeting (`target`) | **Fire** (Enter), Next (Tab), Info (`m`), Cancel; the pad moves the cursor |
| Look (`look`) | Done, Info (`m`; leads when a creature is under the cursor), Self (`M`); the pad moves the cursor |
| Direction (`direction`) | The pad; Cancel |
| Menus as DRL draws them (`menu`, `title`) | **Select**, by what it does (Use, Wear, Drop, Choose...), what else DRL's screen takes (Drop, Swap, Info), Back unless DRL insists on an answer; the pad moves through the choices, Select in its centre |
| Texts as DRL draws them (`read`) | **Continue** or **Close**, Down, Up, the pages |
| `[more]` (`pager`) | **Continue** (Enter), wide |
| Typing (`text`: the name, a seed) | **Done** (Enter), Keyboard, Delete, Cancel |
| Running, resting, an animation (`busy`) | Stop |

`games/drl/tests/conformance/key-coverage.ts` checks that each command reaches, through the console's input path, the binding DRL gives its action by default.

### DRL's Tiles display (`games/drl/adapter/tiles.ts`)

The Display setting (the game's settings, applied when DRL next starts) offers DRL's own graphical mode: its sprites, lighting and its mouse, drawn by DRL with WebGL 2 on the page. The design choices, for review on a real phone:

- **DRL's picture, not a recomposition.** The canvas fills the game's area; DRL draws everything, its own HUD, minimap and menus included. DRL sizes its window once, when it starts: one canvas pixel a CSS pixel where its 80×25 interface fits (landscape phones, desktops), larger where it does not (an upright phone: about 820 pixels across 412 CSS pixels, so DRL's 10×19 font is about 5 CSS pixels wide, as small as the Text display's full screens). The art is pixel art and is scaled with sharp pixels. Turning the phone fits the picture with bars until DRL is started again (DRL cannot change its window while it runs).
- **The status band, dock and sheets are the Text display's:** the band covers DRL's message rows at the top and the dock and pad cover its HUD at the foot, and repeat both (the messages are read from the text DRL draws over its graphics, its GL console's cells). DRL's own full-screen pages, when they are not sheets, are shown whole above the dock.
- **Taps are DRL's mouse** (`drlbase.pas` `HandleMouseEvent`): a tap is a left click (on the map: walk to a neighbouring cell, travel to an explored one, or use, pick up or open the inventory on the player's own cell; in menus: choose the entry), a long press (half a second) a right click (fire at that cell; reload when out of ammunition or on the player's cell). Drag and pinch do nothing: DRL's camera follows the player, and its tile and font scales are in DRL's own Settings (tile multiplier).
- **Keys** from the dock and pad reach SDL as keyboard events, each held for two of DRL's own frames (DRL reads key states once a frame); they reach DRL a frame or two later than in the Text display.
- **Memory:** in WebKit on Linux about 120 MB more than the Text display while playing (about 540 MB for the page's process), 650 MB at its peak (BUILDING.md); not yet measured on an iPhone.

## Infra Arcana

The map is drawn from the game's own drawing calls (`games/infra-arcana/adapter/index.ts`), in text or, with Display set to Tiles, with the game's own tiles. Tiles are 20 by 20 pixels in one colour each, so they are only drawn at whole multiples of that size, on phones and on a desktop: pinching goes from one to the next. What the game is asking comes from its own screens and lists as data ([PORTING.md](../../games/infra-arcana/PORTING.md)), so the dock and the dialogs do not depend on reading the picture.

- **Layout on phones:** a status band with health (and a bar), spirit, shock, insanity, depth, level, what is in hand and its ammunition, the lantern, then the conditions the game lists; below it the game's messages. Tapping the band opens the message log. The map has the rest of the screen and follows the character; pinch to zoom, drag to look around.
- **Taps on the map:** next to the character, a step (or an attack, or opening a door, as walking there does). Further off, the game's look marker goes there and the band says what is seen; a second tap on the same square opens the full description. While aiming or throwing, a tap moves the marker and a second tap on it fires. A long press always looks.
- **Dialogs:** the main menu, background, religion, trait and name, the inventory and every "which item?" list, spells, medical bag, popups and hints, options, the Tome of Wisdom, character page, message history, descriptions, Graveyard and the summary after death. An item opens to its whole description, with Use, Wear, Throw, Drop and so on as buttons. A trait or background is read before it is taken. With *Menus: as the game draws them* the game's own screens are shown whole instead, with their choices in the dock.
- **Directions** are always asked with the pad: kicking, closing and disarming, and the centre where the game accepts the character's own square.
- **Leaving:** Save and leave works anywhere, and a page the browser closed goes on at the last turn. Upstream's own save on the stairs is there as well.

| Context | Dock |
|---|---|
| Map, nobody in view | What is here first: Pick up (`g`), Disarm, Close, Kick a corpse that will rise again; then Reload when the gun is not full, Heal below half health or with an infection or a wound, Lantern in the dark, **Run** (then a direction on the pad; fan: wait 5 turns, wait), Use (`a`; fan: medical bag, lantern, throw, drop), Cast when a spell is known, Pack (`i`; fan: use, drop, swap, lantern, character), Look (`v`; fan: minimap, log, character), More; the pad with Wait in the centre |
| Map, a creature in view | **Attack** if it is in reach; else **Fire** with a loaded gun, **Reload** with an empty one, or **Throw** when something is made for it (none leads while nobody has noticed the character); Use with explosives in the pack; Swap to a gun held ready; Cast; Pack, Look, More |
| Map, a lit explosive in hand | **Throw** it, by its name |
| Looking | Describe (leads when a creature is marked), Next (when there are others), Done; the pad moves the marker |
| Aiming, throwing | **Fire**, **Attack** or **Throw**, Next, the other way to attack, Cancel; the pad moves the marker |
| Teleporting, controlling an object | **Teleport** or **Choose**, Cancel where the game allows it |
| A direction | The pad; Cancel |
| Yes or no | A dialog with the question; the third answer where there is one (unloading a weapon) |
| "More" | **Continue**, wide |
| Minimap | Close; the band holds its legend |

`games/infra-arcana/tests/conformance/key-coverage.ts` checks each command and key against `game_commands.cpp`.

## IVAN

The map is the game's own picture, cut to size around the character; everything else on the page comes from what the game asks and says, as data ([PORTING.md](../../games/ivan/PORTING.md)). IVAN asks almost everything with lists, so almost everything is a dialog.

- **Layout on phones:** a status band with health and a bar, the place and the time of day; below it only what is wrong or about to matter: lost or badly hurt limbs with their health, the states the game's panel lists (Hungry, Burdened, Poisoned, On Fire …), and an enemy beside the character with how hurt it looks. Then the game's messages. A tap on the first line opens the character, a tap on the messages the log. The map has the rest of the screen and follows the character. A tile is 16 by 16 pixels and is only drawn at whole multiples of the screen's own pixels; pinching goes from one step to the next, dragging looks around.
- **Taps on the map:** next to the character a step (which is also an attack, or opens a door); farther away the game's own walk there, which stops when something appears. While the game asks for a place, a tap moves its cursor and a second tap on the same square chooses it. A long press looks at the square.
- **Dialogs:** the main menu, the name, every page to read, the bag, equipment and every "which item?" list, an item's page with what can be done with it, shops, crafting, prayers, offerings, chat, yes or no and one key out of some (with words instead of letters), numbers, the options, messages, skills, scores, and the character with every limb. The game's own warnings ("This might cause a hostile reaction") lead with the answer that goes back.
- **Going on:** a page the browser closed is on the map again at the last turn, without a menu.
- **When the game is busy** for longer than a moment after an answer (an earthquake), the dialog closes and shows the map.
- With *Menus: as the game draws them* the game's own screens are shown instead, with their keys in the dock.

| Context | Dock |
|---|---|
| Map, nobody hostile in view | What cannot wait leads: **Dip** what burns into water beside you, **Eat** when very hungry (else **Pray**), **Drop** when overloaded, **Pray** with a lost limb or when badly hurt. Then what is here: Down, Up, Pick up (Buy in a shop, with Sell), Pray and Offer on an altar, Drink at a fountain, Sit, Chat with who stands beside you, Open, Eat when hungry, Rest when hurt or tired, Drop when stressed. Stairs down, things to pick up and things to open lead; the others are choices and do not. Always: Explore while the game's own exploring would find a way (the first village is known from the start), after that Stairs down if the level has them; Go (fan: go on, to the stairs, to a place, run, commands to your team), Bag (fan: equipment, and eat, drink, read, use, zap, drop as far as the bag has any), Look (fan: character, notes on the map, search, log), More; the pad with Wait in the centre |
| Map, an enemy in view | **Attack** beside you; else Zap and Throw as far as the bag has something for it; Swap when a second set of weapons is chosen; Kick; Drink. Go, with the stairs in its fan, as long as nobody is beside you |
| The game said "You sense danger!" | **Attack** beside you, else Zap and Throw, and with them the ways out: what the bag has to get away with (by its command: "Escape: Read"), stairs, Pray, Run |
| Badly hurt in a fight | The ways out first, then Attack, Drink, Zap, Throw |
| World map | **Enter** on a place; Eat when hungry, Rest when hurt, Pray when badly hurt; Bag, Look, More |
| A direction | The question in the band, the pad, its centre where the own square counts; the same direction again where the game offers it; Cancel |
| Looking | The pad moves the cursor; Who, Things, Done |
| A place | **Here**, Cancel |
| Go (`g`) | The pad; Explore if there is anything left, Go on, Stairs down, Stairs up, To a place, Cancel |
| "Press any key" | **Continue**, wide |

**Why these lead.** Experienced players repeat a few rules, and the dock follows them:

- *Leave early.* "Escape as soon as combat turns": with a scroll or wand of teleportation, by the stairs, or running; prayer to a god in a good mood is the last way out ([JoKe's guide to Elpuri](https://attnam.com/wiki/JoKe%27s_Guide_to_Elpuri), [SilverSliver's guide](https://attnam.com/wiki/SilverSliver's_Guide_to_Ivan)). "Badly hurt" is the game's own measure: a limb one cannot live without, or all of them together, below a third.
- *Do not pray too often.* About three hours of the game between two prayers to the same god (both guides; [Gods](https://attnam.com/wiki/Gods)). Pray is only offered when a known god has not been asked for that long, and did not answer badly the last time. The page knows when the player prayed; the god's mood since then is the game's secret and is not used.
- *Know what is too strong.* The game compares strengths itself and says "You sense danger!"; that, and no list of monsters, brings the ways out forward.
- *Limbs.* Losing one is not the end: some gods give one back (JoKe's guide), so Pray leads when the character is out of a fight.
- *Fire* is put out with water: the manual and SilverSliver's guide say to dip a burning thing.
- *Load.* Burdened costs a quarter of the speed and stressed half (SilverSliver's guide): from stressed on Drop is offered, and it leads when overloaded.
- *What the game keeps secret stays so.* Leprosy and parasites are cured by things a player has to find out about; the page shows the game's messages and does not name the illness.

**How it was checked deeper in the game.** With upstream's wizard mode in a private build, a tester that uses only the buttons of the page (`e2e/late-game.ts`) played in Attnam, the castle of Aslona, the fourth level of the underwater tunnel, the fungal cave, the pyramid and the sixth level of the Gloomy Caves, more than 6,000 steps in all. What it got stuck on, a dialog that stayed open during the earthquake its prayer caused, is fixed. Shops, an altar and prayers were tried by hand. Not visited: the Gloomy Caves deeper down with Elpuri, the mausoleum, the catacombs, the fortress and the last quests.

`games/ivan/tests/conformance/key-coverage.ts` checks each command against `command.cpp`.

## Umoria

The game draws letters on a terminal of 80 by 24. On a phone the page draws the level itself, from what the character knows of it, and everything else comes from what the game asks and says, as data ([PORTING.md](../../games/umoria/PORTING.md)). The desktop has the original screen.

- **Layout on phones:** a status band with hit points and a bar, mana for those who cast, the depth in feet as the game counts it, level, armour class and gold; below it only what is out of the ordinary: the nearest creature in view with its distance and direction and how many more there are, the states the game's bottom line shows (Hungry, Poisoned, Blind …), speed, light that is about to go out, too much weight, and what lies here. Then the game's messages. A tap on the first line opens the character, a tap on the messages the log. The map has the rest of the screen and follows the character; pinch to zoom, drag to look around. Creatures, stairs, shops, doors and things have colours (the setting *Colours* gives one, as the original).
- **Taps on the map:** next to the character a step, which is also an attack; onto a closed door, a trap that was found or rubble the command for it (open, disarm, tunnel), repeated until it works. Farther away a walk there over the squares the character knows, around traps, which stops when a creature comes into view, when hit points are lost or something is found. The original can only run in a line; the page takes ordinary steps, one at a time. A long press looks in that direction.
- **Dialogs:** race, sex, the dice, class; the pack and what is worn on one page, a thing's own page with what can be done with it; every "which item?", spells and prayers with mana and chance to fail, learning, shops, haggling, "how long?" and "how many?", yes or no, the options, recall, help, messages, scores, the character, and the end: the tomb, the character's page, what they carried, the scores.
- **Haggling** is part of the game and cannot be turned off (Umoria has no such option). A price takes one tap: two sensible offers with what they mean ("a little more than half", "a small step closer"), **Pay** with what is asked now, **Another price** for a number of one's own, and **No deal**. The offers come from what the shopkeeper says and from [how haggling works](https://beej.us/moria/mmspoilers/dungeon.html) (`adapter/haggle.ts`), not from the price the game keeps secret.
- **-more-** goes on by itself on phones: all messages of a turn are in the band. Settings → *More* can make it wait.
- **Going on:** a page the browser closed is on the map again at the last command, without a key.
- With *Menus: as the game draws them* the game's own screen is shown for its lists and questions, with a button for each letter it takes.

| Context | Dock |
|---|---|
| Map, nobody in view | What cannot wait leads: a cure for blindness, confusion or poison and for wounds below half, **Eat** when hungry, **Light** or **Fill lamp** when the light goes out in less than 200 turns. Then what is here or beside the character: Down (leads), Up, Enter, Pick up, Open, Disarm, Clear rubble, Dig; Learn when there is a spell to learn; Rest until whole. In the town Recall (when the character has been deeper and has the scroll) and Shops; To stairs once some are known. Always: Run (then a direction; fan: tunnel, open, close, disarm, bash, search), Cast or Pray, Bag (fan: quaff, read, eat, aim, use, throw, wear, drop, as far as the bag has any), Look at everything around (fan: look, character, map, identify a sign, search, log), More; the pad with "stay" in the centre |
| Map, a creature in view (in the town: beside the character) | **Attack** beside the character (for a mage after spells); an attack spell, a missile or a wand, each with its arrow, only when something stands in one of the eight directions the game can shoot in and nothing is in the way. Below half: the ways out and cures. From 750 feet down: haste, and the ways out always |
| Hit points below a third, or a breath in view that would kill | The ways out first, the farther one before the nearer: stairs under the feet, a scroll, spell or staff of teleportation, Phase Door or Portal, Teleport Other or a wand of Teleport Away at the enemy; then cures, then Attack and the rest |
| A direction | The question in the band, the pad, Cancel |
| Looking | Next, Recall (what is known of the creature), Done; the band says what is seen |
| Another part of the level (`L`, `W`) | The pad moves the map; Done |
| "-more-", when it waits | **Continue**, wide |

**Why these lead.** What the dock puts first follows what experienced players write:

- *Leave in time.* The [frequently asked questions](https://github.com/dungeons-of-moria/umoria/blob/v5.7.15/historical/faq.md) that come with the game: attack from afar, teleport out and come back. The [old FAQ](https://beej.us/moria/files/Moria.FAQ.txt) and the [guide to dragons](https://beej.us/moria/dragonslayer.html): phase door or portal when cornered, and always something that takes one farther. Phase Door comes first for who is only hurt, a real teleport for who is nearly dead.
- *Word-of-Recall is no way out of a fight.* It takes 26 to 55 turns; the [manual](https://github.com/dungeons-of-moria/umoria/blob/v5.7.15/historical/manual.md) says not to expect it to save a character in a crisis. So it is offered in the town, for the way back down, and among the bag's scrolls.
- *Never be breathed on.* The guide to dragons again. A breath takes a third of a dragon's hit points (a quarter for lightning), up to 693 from the Ancient Multi-Hued Dragon and more from the Balrog. The dock knows the most each can do (`BREATH` in `adapter/dock.ts`, checked against the game's tables) and puts the ways out first as long as a creature in view could kill with one.
- *Free action.* Whoever is paralysed beside a monster is dead ([combat spoilers](https://beej.us/moria/mmspoilers/combat.html)). Attack never leads against what paralyses unless the character wears Free Action, which the game shows on the ring or the gloves.
- *Speed.* Haste for the dragons, the Emperor Lich and the Balrog (FAQ, guide to dragons); from 750 feet down it is offered while the character is not fast.
- *Mana.* Every missing point adds five percent to the chance to fail, and casting without enough can harm ([spell spoilers](https://beej.us/moria/mmspoilers/spells.html)): only spells there is mana for are in the dock, a cheap one as long as a strong one would take more than a sixth of the mana, the strongest when it matters. None that fails in 60 of 100 tries.
- *Light.* Nothing can be read in the dark, and nobody seen coming.
- *The Balrog* is met from 2500 feet (level 50) down. Nothing on the page says so: that is for the player to find out.

The dock knows a potion or a scroll by the name the game shows; an unknown one is only in the bag.

**How it was checked deeper in the game.** Umoria's wizard mode is in every build, so `e2e/late-game.mobile.spec.ts` takes a mage to 2500 feet and a priest to 1500 feet, with books, scrolls, potions and wands, has the game put creatures beside them, and lets a tester that uses only the buttons of the page play on. The situations it met were read: fights with and without light, with a wand, at low mana, blind, with a full pack. What was wrong and is fixed: buttons for wands without charges, Phase Door leading at full health, no light offered in a fight in the dark, and Attack leading against a Floating Eye. The engine tests also kill the Balrog and are crowned. Nobody has played a long game by hand.

`games/umoria/tests/conformance/key-coverage.ts` checks each command and both sets of keys against `game_run.cpp`.

## NLarn

NLarn draws letters on a terminal of 90 by 28, and it knows a mouse: a click travels to a square, attacks or fires at a monster, and the right button opens a menu of what can be done there. So on a phone a tap is a click. The page draws the level (67 by 17) around the character, and everything else comes from what the game asks and says, as data ([PORTING.md](../../games/nlarn/PORTING.md)). The desktop has the original screen.

- **Layout on phones:** a status band with hit points and a bar, mana, the place, level, armour class, gold and the **time left in mobuls**, red when there are fewer than 60; below it only what is out of the ordinary: the nearest monster in view with its distance and direction and how many more there are, effects (poisoned, blind, burdened, a spell that is about to end), taxes to pay, and what is here. Then the game's messages. A tap on the first lines opens the character, a tap on the messages the log. The map has the rest of the screen and follows the character; pinch to zoom, drag to look around.
- **Taps on the map:** next to the character a step or an attack; farther away the game travels there, and stops when a monster comes into view. **Go on** then takes the journey up again. On a monster farther away it fires when a bow or a sling is in the hands, and takes one step towards it otherwise. A long press opens the game's menu for that square.
- **Dialogs:** every list, menu, question, number and text: the pack and a thing's own page with what can be done with it (drinking and reading first), the store, the trading post, the bank, the college, the monastery, home, taxes, spells with their mana and why one cannot be cast, what is picked up on the way, the settings, help, messages, places, the hall of fame, the character, and the story of the dead. The drawing of the last level in that story is 67 characters wide: the dialog leaves it out and says that the memorial file has it.
- **Going on:** a page the browser closed is on the map again, a moment before it was closed at most ([Saves](../../games/nlarn/PORTING.md#saves)).
- With *Menus: as the game draws them* the game's own windows are shown for its lists and questions, each as large as fits, with buttons for the keys it takes.

| Context | Dock |
|---|---|
| Map, no danger in view | What cannot wait leads: a cure for blindness, poison and drained strength, and for wounds below half. Then what is here or beside the character: Pick up, Open, Down, Up, Volcano, Enter, Altar, Fountain or Throne (the game's menu for them), Open a door with its arrow, Rest. Then the way on: Go on with a journey, Home when the potion is in the pack, Places in the town, the scroll of time warp when fewer than 60 mobuls are left, To the caverns or To stairs once some are known (up first with the potion), Disarm. Always: Run (then a direction), Cast when a spell is known, Bag (fan: drink, read, wear, take off, drop, throw, swap), Look (fan: character, here, places, worn, search, log), More; the pad with "wait" in the centre |
| Map, a danger in view | **Attack** beside the character with its arrow; then what works from afar: Fire, the attack spell that does most here, a throwing weapon, each aimed at the nearest. Stairs under the feet. Against the great dragons, spirit nagas and demons first haste and protection while they are not beside the character, and always the ways out. Below half: the ways out and cures |
| Hit points below a third, or monsters in view who can take the rest in two turns | The ways out first: stairs under the feet, a scroll of teleportation, the spells that send the enemy away, stop time, hold it or put it to sleep; then cures, then Attack and the rest |
| A direction | The question in the band, the pad, Cancel |
| Looking, or a target | Next (monsters in view), Select, Here or Travel here, Done or Cancel; the band says what is there; a tap moves there |

**Why these lead.** What the dock puts first follows what the game's authors and experienced players write:

- *Time is the game.* 300 mobuls until the daughter dies; courses, trips and rest cost some, and most scrolls of time warp give some back ([upstream's guide](https://nlarn.github.io/spoilers), [a player's report on Larn](https://crpgaddict.blogspot.com/2010/08/game-21-larn-1986.html)). So what is left is always in the band, travelling is one tap, and the scroll is offered when it gets short. Trips to the town cost time as well ([a review](https://blog.roguetemple.com/reviews/larn-124/)): the dock never suggests one unless the potion is in the pack.
- *Retreat early.* "Most deaths happen because the player waited one turn too long" (upstream's guide). The ways out come at half the hit points and lead at a third, or earlier when what is in view can take the rest in two turns: the dock knows what the hardest blow or breath of each strong monster can do (`THREAT` in `adapter/things.ts`, checked against the source).
- *Stairs are the best way out*: [monsters do not follow over them](https://setsideb.com/larn-turns-40-can-run-everywhere/). A scroll of teleportation leads to another level of the same place. In the town it does nothing, and there it is not offered.
- *Shoot first.* Ranged combat is one of the strongest tools (upstream's guide); a player of 2017 lived on [magic missiles from the start and on protection](https://oldmachinery.blogspot.com/2017/03/larn-larn-larn.html). So Fire, spells and throwing stand next to Attack, and lead when nobody is beside the character.
- *Mana is short at first.* A spell is offered when there is mana for it, when the character's intelligence allows it and when it works at least every other time. One that takes more than a fifth of the mana left waits for a strong enemy. Stronger spells replace the weak ones as they are learnt; none is offered against a monster it does little to, and no blast that would reach the character.
- *Do not hit what paralyses.* Against a floating eye, Attack comes after everything that works from afar.
- *Save protection and haste for the volcano*, whose [three levels are much harder](https://setsideb.com/larn-turns-40-can-run-everywhere/) than the caverns: dragons, spirit nagas, and demons who are fast, mostly invisible and hard to hurt with spells. Whoever has seen one gets **Protection** first while it is still some steps away.
- *Gems are money*, and the bank pays best for them; unpaid taxes close the bank and the shops (upstream's guide). Coins, gems, books and amulets are picked up on the way by the game's own setting, and taxes to pay are in the band.
- *Home with the potion.* Then the way up leads instead of the way down, and in the town **Home**. A dragon's fire can burn the potion and a spirit naga can steal it: nothing on the page says so.

The dock knows a potion or a scroll by the name the game shows; an unknown or a cursed one is only in the bag. An invisible monster is not in the dock or the band, as it is not on the game's screen.

**How it was checked deeper in the game.** NLarn's wizard mode is in every build, so `e2e/late-game.mobile.spec.ts` takes a mage to the second level of the volcano and an archer to the bottom of the caverns, with things from the store, has the game put dragons and others beside them, and lets a tester that uses only the buttons of the page play on. Three longer runs of a minute each made about 3,200 presses, one until the character died. The situations they met were read. What was wrong and is fixed: "Use" for potions and scrolls, which now says Drink and Read, two buttons for one key in the pack as the game draws it, and **Go on** where nobody had travelled. The engine tests also win three games. Nobody has played a long game by hand.

`games/nlarn/tests/conformance/key-coverage.ts` checks each command against `nlarn.c`.

## Cataclysm: DDA

Cataclysm has more commands and more screens than any other game here, so its phone interface is not a list of screens the page knows: the module reports what the game asks and which actions it takes at that moment, and the page shows those ([games/cataclysm-dda/PORTING.md](../../games/cataclysm-dda/PORTING.md), "The game drives the phone's controls"; every screen and what is hard about it on a phone in [UI-INVENTORY.md](../../games/cataclysm-dda/UI-INVENTORY.md)).

| Screen | What a phone shows |
|---|---|
| Main menu | the game's own, with its tabs as buttons: Load leads when there is a saved game, New Game otherwise (a sheet with Play Now! and the kinds of character) |
| World generation, loading | the game's picture and what it is doing; no buttons |
| The map | the tiles over the whole page, also under the controls, about 18 across upright, the player in the middle of what is free; the status top left (press it for all the game's sidebar says, as a dialog) and the last messages above the controls; the pad, Inventory, Look, Actions, More, and up to three commands the game suggests now (Pick up, Examine, Ignore enemy, Run / walk in a fight, Treat wound when bleeding, bitten or infected, Smash corpse for one that will rise again, Catch breath, Drive…); a long press on the others opens more |
| Direction prompts | the question with the messages ("Smash where?"), the pad, a tap on the place, Back |
| Look around, aiming, the overmap | what the game writes in its sidebar about the place, with the messages; the pad moves the cursor, a tap too; the first few commands, All…, Back, and OK or Fire |
| Menus, questions, item lists, descriptions, typed answers | sheets |
| Other screens (crafting, character, options, construction, scores…) | the game's own screen, whole, above its commands as buttons: ← Tab, Tab →, the first few, All…, Back, OK; **Larger text** where the letters are small (upright), then dragging moves it |
| Waiting, sleeping, crafting, reading | the map, what the game says of it ("Crafting: … (57%)") below the last messages, and **Stop** (not while asleep: the game takes no key then) |

- **Tiles are whole dots.** A pixel of the map is a whole number of the screen's own dots, so tiles are sharp and without seams at any density; two fingers use the game's own zoom steps for the same reason.
- **The map stays still** when rows of buttons come and go, and behind sheets.
- **Fingers** are upstream's mouse: a tap shows the way and a second one goes there; a long press picks up, examines, closes or fires. While looking a tap only moves the cursor.
- **Sideways** the controls stand left and right of the game, and its screens are large enough to read as they are; what a long description says of a place is in two columns.
- The game's **Display** setting (Tiles, or Text for less memory) is in its menu (the gear); it sets the game's own Use tiles options at the next start.

Seen in Chromium with touch emulation (393×660 and 852×330). **Known limits:** upright, what the game says while aiming takes about a third of the page; with menus as the game draws them, pressing the status shows the sidebar itself, whose text is small; the screen is black for a moment when one of the game's own screens opens or closes, because the game's window changes its size.

## Shared touch components (`apps/web/src/features/game-shell/TouchControls.tsx`)

- **ThumbPad** (160–192 CSS px across, scaled to the screen): press anywhere on the disc and slide; the direction follows the finger (8 sectors, dead zone in the middle). Holding repeats steps until the finger lifts (one direction at a time however many fingers are on the pad; it also stops when the page is left, a dialog opens or the game shows another screen); sliding to the centre stops; tapping the centre sends the centre command. Each direction is also a labelled button.
- **ActionDock order**: by default the first action sits nearest the thumb (the bottom of the dock) and the rest stack away from it, so the map docks keep their lead in reach and do not shift when a lead comes and goes. A layout with `reading: true` (menus, lettered choices, character creation) is shown in reading order instead, top to bottom and left to right in rows, still anchored at the bottom: "a" before "b", Page up before Page down, and the lead listed last to sit nearest the thumb.
- **ActionDock**: toggles (`TouchAction.active`) render as pressed buttons (`aria-pressed`). Tap = main action. Long-press (340 ms) fans out alternates; slide onto one and release to choose, release on the button to keep the fan open for tapping, release elsewhere to cancel. Optional vibration (Settings → Vibration, off by default).
- Shell commands `shell:palette` and `shell:keyboard` let adapters place "More" and "Type" buttons.
- Dock buttons cancel `touchend`, so the browser's follow-up click can't land on what the action just opened (e.g. a command in the menu "More" opens under the finger).

## Not yet done

- Verification on real phones (all tests use Chromium's mobile emulation).
- iPhone has no Fullscreen API for pages; "Add to Home Screen" gives a full-screen app instead. The library and the games' pages suggest it (docs/architecture/storage.md, "How long browsers keep saves").
- Pinch zoom is unit-tested through the layout code but not end-to-end (Playwright has no multi-touch helper).
