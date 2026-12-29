# Game API (version 1)

Source: [`packages/game-api/src/index.ts`](../../packages/game-api/src/index.ts). This page explains intent; the types are authoritative.

## Principles

- Small, asynchronous at the host boundary, framework-free, versioned.
- **No game semantics.** There is no `move()` or `openInventory()`. Games publish *commands* (id, label, original shortcut) and a *touch layout*; the platform renders buttons and sends back command ids.
- Adapters are honest about capabilities (`keyboard`, `pointer`, `touch`, `save`, `saveExport`, `offline`, `audio`).

## Adapter lifecycle

```
created ─initialize→ initializing ─initialized→ ready ─start→ running ─stop→ stopping ─stopped→ stopped
                         └──────── fail ─────────┴──────────────┴──→ failed
```

`LifecycleMachine` enforces this order in the shell, so the UI cannot claim a game is running when it is not.

| Method | Contract |
|---|---|
| `initialize(host, { mount, runtimeBaseUrl, runtime, settings, signal })` | Download and verify the runtime, prepare saves, mount the renderer. Report real progress through `host.emit({ type: 'status' })`. Reject with an error whose `kind` is `network`, `integrity`, `unsupported`, `out-of-memory`, `storage` or `crash`. Honor `signal`. |
| `start()` | Begin the game's normal flow (title screen, character creation...). |
| `sendInput(input)` | `key` (normalized DOM key + modifiers), `text`, `command` (touch/palette), `game-specific`. Must not throw. The adapter decides validity. |
| `persist()` | Make progress durable; resolve only when written. Called on page hide and before exit. |
| `exportSaves()` / `importSaves(files)` | Optional. Raw save files, byte for byte. Import must never overwrite silently: rename (and say so with `replacesOnImport`), or let the shell ask first. |
| `applySetting(key, value)`, `cycleView()`, `setVisible(visible)` | Optional conveniences. |
| `shutdown()` | Persist if needed, then release the worker, WASM memory, GL contexts and listeners. Idempotent. |

Adapters may also implement `setPresentation({ compact, insets, topRightReserve })`: the shell tells them when it is on a phone, overlaying its controls, and which edges they cover, so the adapter can use a layout designed for small screens.

Touch layouts can change with the game's situation: the adapter emits `{ type: 'touch-layout', layout, context }` and the shell re-renders its pad and dock. Actions are command ids or `TouchAction` objects (`label`, `alternates` for long-press fans, `emphasis`, `wide`). `SHELL_COMMAND.palette` and `SHELL_COMMAND.keyboard` place shell features (command list, device keyboard) in a layout.

Adapters also expose `commands`, `touchLayout`, `settings` (setting descriptors the shell can render without understanding them) and `resumeHint` (how saving works, shown in the game menu). Before leaving a game in progress the shell asks `exitPrompt()` for what to tell the player and how they can leave (e.g. "Save and leave", "Leave without saving"); it shows these with "Keep playing", and runs the chosen one with `exitWith(id)` (the game's own save and quit, which resolves once it is done), then `persist()` and leaves. No prompt (nothing in progress): it leaves at once.

## Sheets: the game's menus as native dialogs

A game's own menus, questions and texts are hard to use on a phone when drawn as an 80-column terminal. An adapter can hand one to the shell as data: `host.emit({ type: 'sheet', sheet })` with a title, items (key, label, detail, group, marked, disabled and why), actions, a typed answer, text to read or short facts by subject (`facts`: the character's state, laid out in as many columns as fit) (`GameSheet`). The shell shows it as a dialog with rows of at least 44 px and sends the player's answer back with `sendInput({ type: 'sheet', sheetId, answer })`; the adapter turns that into the engine's own keys.

Rules:

- **The engine drives it.** The sheet opens when the engine opens its screen, is updated with the same `id` while the engine changes it, and closes (`sheet: null`) when the engine closes it, never because the player tapped. Answers with an old `sheetId` are dropped.
- **From the engine's data, not from guesses.** Take items, keys, counts and what is allowed from the engine's menu structures (a read-only hook in the port's platform layer) rather than from the drawn text, so screens nobody has reached by playing work too.
- **Escape, the close button, the backdrop and Back all send the engine's own cancel.** `cancel: null` when the engine insists on an answer.
- **The original stays available.** Offer `SHEET_SETTING` and follow `wantsSheets(value, compact)`: large lists on phones by default, the game's own drawing elsewhere.
- Maps, targeting and screens where position carries meaning stay as the game draws them.

What the shell does with it (`apps/web/src/features/game-shell/GameSheet.tsx`), so an adapter need not:

- **One dialog for all sheets.** `sheet: null` closes it after 90 ms, so a screen that follows at once replaces the contents without a flicker. An update (same `id`) keeps the scroll position; a new sheet with the title of an earlier one in the same chain returns to where that one was scrolled.
- **Focus** goes to the typed field, else the `current` item (scrolled to, and followed as it changes), else the dialog itself.
- **Physical keys:** arrows, Page up/down, Home, End and Tab work in the dialog; Enter and Space press what has the focus; Escape cancels. Everything else (letters, digits, Ctrl keys, and Enter with nothing focused) goes to `sendInput` as a `key`, as without a sheet.
- **Answers:** one per tap (a double tap is sent once), except marks in a choose-many menu. A stepper's `count` is sent when the player pauses, and always before another answer. Touches in the first 180 ms of a new screen are ignored: they were meant for the one before.
- **Colours** of runs are lightened until they read at 4.5:1 on the panel. `preformatted` text is as large as its longest line allows; where that would be under 0.72rem, its lines wrap (paragraphs flow, table rows hang), so nothing is past the edge.
- **`cancel: null`:** no close button; the sheet has a ⋯ button for the shell's menu, so the player can still leave the game.
- The dock and the pad are hidden while a sheet is up but keep their place: the insets do not change.

In tests (`?debug`), `window.__rogueArchive.sheet` is the sheet on show and `window.__rogueArchive.emit({ type: 'sheet', sheet })` shows any other.

## Keeping a game in progress

What the shell does so that a game is not lost by accident, for every adapter (`apps/web/src/features/game-shell`, `routes/PlayPage.tsx`):

- **Back** (the button, the browser's, the swipe): closes what is open over the game (a sheet gets the engine's own cancel, then the message log, the menu, the leave dialog); with nothing open it asks `exitPrompt()` as the shell's own back button does. A game that was left is replaced in the history, so Back never starts it again. Only leaving the site altogether from the first page of a tab cannot be caught; desktop browsers show their own question there.
- **One tab per game** (`game-lock.ts`, Web Locks): two tabs with the same files would overwrite each other's saves when they write their file systems back. A second tab offers *Play here instead*, which asks the first to `shutdown()` and waits for it, or *Go back*.
- **A page that ended by itself** (`session-marker.ts`, sessionStorage): a game that was running when the browser killed or reloaded the page is not started again without a word. The player gets *Continue*, *Back to the library* and, when a setting has `lowMemory` (the value that needs the least memory), *Continue with less memory*. A reload by the player starts the game at once.
- **Exports** while a game is running warn when the save files would not have it: `exitPrompt()` returns something and it is not marked `saved`. Set `saved: true` when `persist()` writes the game in progress and `exportSaves()` includes it (Brogue's LastGame). Desktop browsers also ask before closing the tab unless it is set.
- **Imports** ask before replacing anything. An adapter whose `importSaves` keeps both files says so with `replacesOnImport(path)` → `false`; without the method the shell assumes that a file with the path of an existing one is replaced, lists those, and asks.
- **Errors** offer *Try again* and the library, *Export saves* if the game had been running, and *Reload* when the site was updated while the page was open. A runtime file that fails its integrity check is removed from the cache, so that trying again fetches a new one.

## Colours for what an adapter draws

Everything inside the mount inherits the shell's design tokens (`apps/web/src/styles/tokens.css`, always the dark palette): `--text`, `--text-muted`, `--accent` (with `--accent-ink` on it), `--danger`, `--success`, `--surface`, `--surface-raised`, `--line` (dividers), `--line-strong` (borders of buttons and fields, 3:1), `--field`, `--font-mono`, `--font-body`, and square corners (`--radius-s`). Status bands, start screens and readers use these, so the games and the shell look like one thing. A canvas reads them with `getComputedStyle(mount)`; a page of its own (an iframe) needs a copy.

## Events to the host

`status`, `error`, `message`, `message-log` (entries for the shell's scrollable log; ids replace earlier versions), `shell-command` (e.g. open the log), `sheet`, `touch-layout`, `input-context` (`textEntry` true while the game wants typed text, which shows the keyboard prompt), `save-state`, `setting-changed` (persisted per game), `exit`.

## Versioning

`GAME_API_VERSION` is checked when an adapter loads. Breaking changes bump it and must come with migration notes for every adapter in the monorepo. Third-party adapter loading is out of scope.
