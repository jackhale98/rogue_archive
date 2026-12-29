/**
 * Rogue Archive common game API.
 *
 * This is the contract between the shared web platform (library, launcher,
 * shell, storage) and an independently adapted game. It deliberately covers
 * lifecycle, capabilities, input transport, persistence and status only.
 * Game semantics (moving, attacking, inventories, spells...) stay inside each
 * adapter: the platform never interprets them.
 */

export const GAME_API_VERSION = 1 as const;
export type GameApiVersion = typeof GAME_API_VERSION;

// ---------------------------------------------------------------------------
// Runtime artifacts

/** One file in a game's runtime build, as written by tools/write-runtime-manifest.mjs. */
export interface RuntimeFile {
  path: string;
  size: number;
  sha256: string;
}

/** Describes a reproducible runtime build of a game. */
export interface RuntimeManifest {
  schemaVersion: 1;
  gameId: string;
  buildId: string;
  /** Directory (relative to the manifest) holding the immutable runtime files. */
  baseUrl: string;
  upstream: { repository: string; tag: string; commit: string };
  toolchain: string;
  files: RuntimeFile[];
}

// ---------------------------------------------------------------------------
// Lifecycle and status

export type RuntimeStage =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'initializing'
  | 'restoring-saves'
  | 'ready'
  | 'running'
  | 'stopping'
  | 'stopped'
  | 'error';

export interface RuntimeStatus {
  stage: RuntimeStage;
  /** Short human-readable description of what is happening. */
  detail?: string;
  /** Only present when real progress is measurable. */
  progress?: { loaded: number; total: number };
}

export type ErrorKind = 'network' | 'integrity' | 'unsupported' | 'out-of-memory' | 'storage' | 'crash';

export interface GameError {
  kind: ErrorKind;
  message: string;
  /** What the player can do about it. */
  action?: string;
}

// ---------------------------------------------------------------------------
// Input

export interface KeyModifiers {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
}

export type GameInput =
  | { type: 'key'; key: string; code: string; modifiers: KeyModifiers }
  | { type: 'text'; text: string }
  | { type: 'command'; commandId: string }
  /** The player's answer to the sheet on show (see GameSheet). */
  | { type: 'sheet'; sheetId: string; answer: GameSheetAnswer }
  | { type: 'game-specific'; name: string; payload?: unknown };

/** A game command offered to touch/command-palette users. The adapter decides validity. */
export interface GameCommandDescriptor {
  id: string;
  label: string;
  /** Compact label for small touch buttons. */
  shortLabel?: string;
  /** The original key binding, shown so players learn the real controls. */
  shortcut?: string;
  category?: string;
  description?: string;
}

/** Commands the shell handles itself; adapters may place them in layouts. */
export const SHELL_COMMAND = {
  /** Open the full command list. */
  palette: 'shell:palette',
  /** Open the device keyboard for typing to the game. */
  keyboard: 'shell:keyboard',
  /** Open the message log. */
  log: 'shell:log',
} as const;

/** One line of a game's message history, with optional colors. */
export interface LogEntry {
  /** Stable and increasing; an entry with a known id replaces the earlier version (e.g. "(x3)"). */
  id: number;
  /** Optional grouping label, e.g. "Turn 152". */
  group?: string;
  runs: { text: string; color?: string }[];
}

/** One touch button. */
export interface TouchAction {
  command: string;
  /** Overrides the command's shortLabel/label for this context. */
  label?: string;
  /** Long-press fans these out; slide onto one and release to choose it. */
  alternates?: string[];
  /** Visually emphasized as the likely next action. */
  emphasis?: 'primary';
  /** Spans the full dock width (e.g. a lone "Continue"). */
  wide?: boolean;
  /** For toggles (e.g. a latching Shift): whether it is currently on. */
  active?: boolean;
}

/** Declarative touch-control layout. The shell renders it; the adapter interprets it. */
export interface TouchControlLayout {
  /** Command ids for an eight-way pad, clockwise from north-west; null for no button. */
  directionPad?: {
    nw: string;
    n: string;
    ne: string;
    w: string;
    center: string | null;
    e: string;
    sw: string;
    s: string;
    se: string;
  };
  /**
   * Primary actions shown as buttons (a bare string is a command id). The
   * first sits nearest the thumb (the bottom of the dock) and the rest stack
   * away from it, unless `reading` is set.
   */
  actions: (string | TouchAction)[];
  /**
   * Show the actions in reading order instead (top to bottom, left to right in
   * rows, anchored at the bottom of the dock): for menus and lettered choices,
   * so "a" comes before "b" and Page up before Page down. A lead the thumb
   * should reach goes last.
   */
  reading?: boolean;
  /** Commands available from the "more" command palette. */
  palette: string[];
}

// ---------------------------------------------------------------------------
// Sheets: a game's own menus, questions and texts as native dialogs

/** Coloured text, as in LogEntry. */
export interface TextRun {
  text: string;
  /** CSS colour, as the game draws it; the shell keeps it readable. */
  color?: string;
}

/** One line of a menu. */
export interface GameSheetItem {
  /** Unique within the sheet; sent back when chosen. */
  id: string;
  /** The game's own key for it ("a", "Enter"), shown so players learn it. */
  key?: string;
  label: string | readonly TextRun[];
  /** A second, quieter line: cost, weight, fail rate, "being worn"... */
  detail?: string | readonly TextRun[];
  /** Items with the same heading that follow each other are listed under it. */
  group?: string;
  /** Marked in a choose-many menu. */
  selected?: boolean;
  /** How many are marked, of `max` (stacks). */
  count?: number;
  max?: number;
  /** The game's cursor is here: focused and scrolled to when the sheet opens. */
  current?: boolean;
  /** Not available now, and why ("Not enough gold"). The game decides. */
  disabled?: string;
}

/** A button of the sheet: the game's own commands for this screen. */
export interface GameSheetAction {
  id: string;
  label: string;
  /** The original key. */
  key?: string;
  primary?: boolean;
  destructive?: boolean;
  disabled?: string;
}

/**
 * One of the game's own screens, shown by the shell as a native dialog: a menu
 * (inventory, spells, a shop), a question, typed text, or something to read.
 *
 * The engine stays in charge. The adapter shows a sheet when the engine opens
 * its screen, updates it (same `id`) as the engine changes it, and removes it
 * (`sheet: null`) when the engine closes it: never because the player tapped.
 * Every answer goes to `sendInput`, and the adapter turns it into the
 * engine's own keys. Answers with an old `sheetId` are dropped.
 */
/** What a status page says of one thing: "Str 8", "Wielding: a long sword". */
export interface GameSheetFact {
  label?: string | readonly TextRun[];
  /** Of several lines (a small map, a figure): kept as written, in the game's columns. */
  value: string | readonly TextRun[];
}

export interface GameSheetFacts {
  heading?: string;
  facts: readonly GameSheetFact[];
}

export interface GameSheet {
  /** New for each screen the engine opens; the same while it is updated. */
  id: string;
  title: string;
  /** Under the title: weight carried, gold, what the item is for. */
  subtitle?: string | readonly TextRun[];
  /** Text before the items, one entry per paragraph or line. */
  text?: readonly (string | readonly TextRun[])[];
  /**
   * The text's columns matter (tables, maps): monospace, as written wherever it fits at a readable
   * size. On a narrower screen its lines wrap, so that every word can be read.
   */
  preformatted?: boolean;
  /** Short facts by subject (the character's state), as many beside each other as there is room for. */
  facts?: readonly GameSheetFacts[];
  items?: readonly GameSheetItem[];
  /** `one`: a tap chooses. `many`: taps mark, an action confirms. `none`: a list to read. */
  select?: 'one' | 'many' | 'none';
  /** Typed answer: a name, a wish, a number. */
  input?: {
    label: string;
    value?: string;
    numeric?: boolean;
    maxLength?: number;
    /** Offered as buttons that fill the field. */
    suggestions?: readonly string[];
    /** The submit button ("Wish", "Drop"); default "OK". */
    submit?: string;
  };
  actions?: readonly GameSheetAction[];
  /**
   * The engine's way out (its Escape), as the close button, Escape, the
   * backdrop and Back. Null: the engine insists on an answer, so there is none.
   */
  cancel: string | null;
  /** `question`: a small card, the map stays visible. `list` (default): a bottom sheet. `full`: the whole screen. */
  size?: 'question' | 'list' | 'full';
}

export type GameSheetAnswer =
  /** A tapped item; `count` when the player set how many. */
  | { type: 'item'; id: string; count?: number }
  | { type: 'action'; id: string }
  | { type: 'text'; text: string }
  | { type: 'cancel' };

/**
 * The setting an adapter with sheets offers (add it to `settings`; the value
 * reaches the adapter as any setting does). `auto`: on phones.
 */
export const SHEET_SETTING = {
  key: 'menus',
  label: 'Menus',
  description: 'Show the game’s menus and questions as large, scrollable lists, or as the game draws them.',
  options: [
    { value: 'auto', label: 'Large on phones' },
    { value: 'always', label: 'Large' },
    { value: 'never', label: 'As the game draws them' },
  ],
  default: 'auto',
  appliesOn: 'immediately',
} as const satisfies GameSettingDescriptor;

/** Whether to show sheets, from the setting's value and the presentation. */
export function wantsSheets(setting: unknown, compact: boolean): boolean {
  return setting === 'always' || (setting !== 'never' && compact);
}

/** What kind of input the game is currently waiting for. */
export interface InputContext {
  /** True when the game expects typed text (a name, a seed...). */
  textEntry: boolean;
  /** Adapter-defined label, e.g. "map", "menu", "title". */
  mode?: string;
}

// ---------------------------------------------------------------------------
// Persistence

/** A file belonging to a game's save area, exchanged verbatim with the engine. */
export interface SaveFile {
  path: string;
  bytes: Uint8Array;
  modifiedAt: number;
}

export type SaveState =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'saved'; at: number }
  | { state: 'error'; message: string };

// ---------------------------------------------------------------------------
// Events from a game to the host

export type GameEvent =
  | { type: 'status'; status: RuntimeStatus }
  | { type: 'error'; error: GameError }
  | { type: 'message'; text: string; severity?: 'info' | 'warning' }
  | { type: 'input-context'; context: InputContext }
  | { type: 'save-state'; state: SaveState }
  | { type: 'setting-changed'; key: string; value: unknown }
  /** Messages for the shell's scrollable log. `reset` clears it first (e.g. a new game). */
  | { type: 'message-log'; reset: boolean; entries: LogEntry[] }
  /** Ask the shell to do something it owns (see SHELL_COMMAND), e.g. from a tap inside the game's own UI. */
  | { type: 'shell-command'; command: string }
  /** The game's situation changed; show these touch controls (context is a label for tests and styling). */
  | { type: 'touch-layout'; layout: TouchControlLayout; context: string }
  /** One of the game's screens to show as a native dialog; null when the engine closed it. */
  | { type: 'sheet'; sheet: GameSheet | null }
  | { type: 'exit'; reason: 'user' | 'game-over' | 'error' };

export interface GameLogger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

/** Services the platform provides to an adapter. */
export interface GameHost {
  emit(event: GameEvent): void;
  logger: GameLogger;
}

export interface InitializeOptions {
  /** Element the adapter renders into; it owns everything inside it. */
  mount: HTMLElement;
  /** Absolute URL of the directory holding the runtime files. */
  runtimeBaseUrl: string;
  runtime: RuntimeManifest;
  /** Per-game settings, namespaced by the platform. */
  settings: Record<string, unknown>;
  signal: AbortSignal;
}

/** A per-game preference the shell can render without knowing what it means. */
export interface GameSettingDescriptor {
  key: string;
  label: string;
  description?: string;
  options: { value: string | number; label: string }[];
  default: string | number;
  /** When the change takes effect. */
  appliesOn: 'immediately' | 'next-launch';
  /** The option that needs the least memory: the shell offers it after the browser closed the game. */
  lowMemory?: string | number;
}

export interface GameCapabilities {
  keyboard: boolean;
  pointer: boolean;
  touch: boolean;
  save: boolean;
  saveExport: boolean;
  offline: boolean;
  audio: boolean;
}

export interface Presentation {
  compact: boolean;
  insets: { top: number; right: number; bottom: number; left: number };
  /**
   * Width (CSS px) of the shell's floating tools in the top-right corner, in
   * compact mode; absent or 0 when no tools are over the game (phones held
   * sideways have them in a rail beside it).
   */
  topRightReserve?: number;
}

/** A way to leave a game in progress (e.g. "Save and leave"), offered before leaving. */
export interface GameExitOption {
  id: string;
  label: string;
  /** The main choice. */
  primary?: boolean;
  /** Progress is lost: shown as a warning. */
  destructive?: boolean;
}

/** What the shell asks before leaving a game in progress. */
export interface GameExitPrompt {
  /** How saving works for this game, now: a sentence or two. */
  message: string;
  options: readonly GameExitOption[];
  /**
   * The game in progress is already kept: `persist()` writes it and
   * `exportSaves()` includes it. Without this the shell warns that an export,
   * or closing the page, leaves it out.
   */
  saved?: boolean;
}

/** Implemented by every game package. */
export interface GameAdapter {
  readonly apiVersion: GameApiVersion;
  readonly gameId: string;
  readonly capabilities: GameCapabilities;
  readonly commands: readonly GameCommandDescriptor[];
  readonly touchLayout?: TouchControlLayout;
  readonly settings?: readonly GameSettingDescriptor[];
  /**
   * File extensions of the game's own save files (e.g. ".broguesave"). Files
   * with these extensions can be downloaded individually and imported as-is,
   * so saves move to and from the native desktop game.
   */
  readonly nativeSaveExtensions?: readonly string[];
  /** How saving works and how to continue next time (shown in the game menu). */
  readonly resumeHint?: string;
  /**
   * Asked when the player leaves: what to tell them and how they can leave
   * (save and quit, leave without saving...). Null, or no method: nothing is
   * in progress, so the shell leaves at once.
   */
  exitPrompt?(): GameExitPrompt | null;
  /**
   * Carries out an exit option (e.g. the game's own save and quit); resolves
   * once it is done, rejects if it could not be. The shell then persists and
   * leaves.
   */
  exitWith?(optionId: string): Promise<void>;

  initialize(host: GameHost, options: InitializeOptions): Promise<void>;
  start(): Promise<void>;
  sendInput(input: GameInput): void;
  /** Make progress durable now (page hidden, player leaving). Resolves when written. */
  persist(): Promise<void>;
  setVisible?(visible: boolean): void;
  /**
   * Tells the adapter how it is being presented. `compact` means a small touch
   * screen (a phone); the adapter may then use a layout designed for phones.
   * Upright, the shell overlays its controls on the game; held sideways, it
   * puts them in rails beside the game. `insets` are CSS pixels on each edge
   * covered by shell controls, so important content can avoid them.
   */
  setPresentation?(presentation: Presentation): void;
  applySetting?(key: string, value: string | number): void;
  /** Adapter-defined view controls (e.g. zoom); returns the new label to display. */
  cycleView?(): string;
  exportSaves?(): Promise<SaveFile[]>;
  importSaves?(files: SaveFile[]): Promise<void>;
  /**
   * Whether importing a file replaces the one of the same path here (true, and
   * assumed when this is missing), or keeps both, the imported one under a new
   * name (false). The shell asks before anything is replaced.
   */
  replacesOnImport?(path: string): boolean;
  shutdown(): Promise<void>;
}

/** Entry point exported by a game package. */
export interface GameModule {
  createAdapter(): GameAdapter;
}

export { LifecycleMachine, type LifecycleState, type LifecycleTransition } from './lifecycle.ts';
export { domKeyToInput } from './keyboard.ts';
export { waitUntil } from './wait.ts';
