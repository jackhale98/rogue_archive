// SPDX-License-Identifier: GPL-2.0-only
/**
 * Rogue Archive adapter for Angband 4.2.
 *
 * Angband runs in a Web Worker with our display module (port/main-web.c),
 * which sends its 80x24 screen (characters, colours and, in a graphics mode,
 * tiles) on each refresh. The screen is drawn with the shared terminal
 * renderer (@rogue-archive/term-view): whole on desktop; on phones the map is
 * cropped, zoomed and follows the player, text drawn over the map is lifted
 * into a large sheet, and the sidebar and status line become a band.
 *
 * Tiles are Angband's own graphics modes: the game switches to one (its
 * graf-*.prf visuals) and draws the map with tile coordinates, which are drawn
 * here from the mode's tile sheet. Only tilesets whose licences allow
 * redistribution are shipped (games/angband/LICENSES.md).
 */
import {
  GAME_API_VERSION,
  SHEET_SETTING,
  SHELL_COMMAND,
  waitUntil,
  wantsSheets,
  type GameAdapter,
  type GameExitPrompt,
  type GameHost,
  type GameInput,
  type GameModule,
  type GameSettingDescriptor,
  type GameSheet,
  type InitializeOptions,
  type LogEntry,
  type Presentation,
  type RuntimeFile,
  type SaveFile,
} from '@rogue-archive/game-api';
import {
  TermRenderer,
  attachGestures,
  fitCell,
  fittedView,
  followView,
  rowRuns,
  rowText,
  usedRect,
  type Grid,
  type Rect,
  type View,
} from '@rogue-archive/term-view';
import {
  answerEvents,
  askChoices,
  askSheet,
  leaveEvent,
  moreSheet,
  savedSheet,
  parseAsk,
  type Ask,
  type AskScreen,
} from './ask.ts';
import {
  ANGBAND_COMMANDS,
  ANGBAND_TOUCH_LAYOUT,
  ATTACK,
  CHOOSE,
  DIRECTION_COMMANDS,
  KC,
  MOD,
  SAVE_ROW,
  clickEvent,
  commandKeys,
  controlsFor,
  findCommand,
  keyEvent,
  keyToAngband,
  textToAngband,
  type AngbandContext,
} from './input.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import {
  detectContext,
  isMore,
  itemPrompt,
  lastLine,
  mapOverlay,
  mapRect,
  parseState,
  playerCell,
  saveMenu,
  screenChoices,
  statusLine,
  type AngbandState,
  type SaveChoice,
} from './state.ts';

/** The shell's tools row over the top of an upright phone (CSS px). */
const TOOLS_ROW_HEIGHT = 50;
/** The palette's white (COLOUR_WHITE), which text has that has no colour of its own. */
const WHITE = 1;

export const GAME_ID = 'angband';
const FLUSH_TIMEOUT_MS = 8000;
const BUSY_DELAY_MS = 350;
const DEFAULT_MAP_CELL_CSS = 22;
/** The cell the display module sends for a tile (port/main-web.c TILE_CELL). */
const TILE_CELL = 0x7f;

/** The tilesets shipped: Angband's graphics mode id (lib/tiles/list.txt) and sheet. */
const TILESET = { mode: 2, sheet: 'tiles/adam-bolt.png', size: 16, name: "Adam Bolt's tiles" };

type Display = 'text' | 'tiles';

/** Options of Angband's own that are also settings here: site setting → option name. */
const ENGINE_OPTIONS = { autoexplore: 'autoexplore_commands', autoMore: 'auto_more' } as const;
type EngineSetting = keyof typeof ENGINE_OPTIONS;
const isEngineSetting = (key: string): key is EngineSetting => key in ENGINE_OPTIONS;
const OFF_ON = [
  { value: 'off', label: 'Off (as Angband comes)' },
  { value: 'on', label: 'On' },
];

/** What is drawn: a screen with its tiles. */
interface Picture {
  grid: Grid;
  tiles: Uint16Array;
}

export interface AngbandDebugState {
  context: AngbandContext | null;
  inGame: boolean;
  /** The map is drawn with tiles now. */
  tiled: boolean;
  state: AngbandState | null;
  /** What the game asks, as port/ask.c says. */
  ask: Ask | null;
  saves: string[];
  screenText(): string;
  rowText(y: number): string;
  views(): string[];
  cellToClient(x: number, y: number): { x: number; y: number } | null;
  /** The game's cursor (look/target mode places it on the cell described), if shown. */
  cursor(): { x: number; y: number } | null;
  /** The tile drawn at a screen cell (0x8000 | row << 7 | col), 0 if none. */
  tileAt(x: number, y: number): number;
  /** The character code at a screen cell (floors are 0xB7, a middle dot, which rowText leaves out). */
  codeAt(x: number, y: number): number;
}

function findFile(files: readonly RuntimeFile[], path: string): RuntimeFile {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`Runtime manifest is missing ${path}`);
  return file;
}

async function verifiedImage(url: string, file: RuntimeFile): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download ${file.path} (HTTP ${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== file.sha256) throw new Error(`${file.path} failed its integrity check.`);
  return createImageBitmap(new Blob([bytes], { type: 'image/png' }));
}

class AngbandAdapter implements GameAdapter {
  readonly apiVersion = GAME_API_VERSION;
  readonly gameId = GAME_ID;
  readonly capabilities = {
    keyboard: true,
    pointer: true,
    touch: true,
    save: true,
    saveExport: true,
    offline: true,
    audio: false,
  };
  readonly commands = ANGBAND_COMMANDS;
  readonly touchLayout = ANGBAND_TOUCH_LAYOUT;
  readonly settings: readonly GameSettingDescriptor[] = [
    {
      key: 'display',
      label: 'Display',
      description: `Text is Angband's own screen, as in a terminal. Tiles draws the map with Angband's own graphics mode for ${TILESET.name} (part of Angband; freely redistributable). Messages, the sidebar and menus stay text.`,
      options: [
        { value: 'text', label: 'Text (original)' },
        { value: 'tiles', label: 'Tiles' },
      ],
      default: 'text',
      appliesOn: 'immediately',
    },
    SHEET_SETTING,
    {
      key: 'autoexplore',
      label: 'Auto-explore',
      description:
        'Angband’s own option “Auto-explore commands”: buttons to explore on your own and to travel to the nearest known stairs. It stops when a monster comes into view.',
      options: OFF_ON,
      default: 'off',
      appliesOn: 'immediately',
    },
    {
      key: 'autoMore',
      label: 'Skip -more- prompts',
      description:
        'Angband’s own option “Automatically clear -more- prompts”. Messages stay in the message log, but nothing waits for you to read them: danger can go by unseen.',
      options: OFF_ON,
      default: 'off',
      appliesOn: 'immediately',
    },
  ];
  readonly resumeHint =
    'Angband saves when you take the stairs, and here also when you switch away and every minute or so (not while a menu or a prompt is open). Saved characters are listed when the game starts.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #renderer: TermRenderer | null = null;
  #mount: HTMLElement | null = null;
  #grid: Grid | null = null;
  #tiles: Uint16Array | null = null;
  #state: AngbandState | null = null;
  #ask: Ask | null = null;
  /** The screen at the last map command: what stands behind a sheet. */
  #mapPicture: Picture | null = null;
  /** What is drawn now. */
  #shown: Picture | null = null;
  #menus: unknown = SHEET_SETTING.default;
  /** The sheet the shell shows, and what its answers are sent to (null: a message to go past). */
  #gameSheet: GameSheet | null = null;
  #gameSheetAsk: Ask | null = null;
  #gameSheetSignature = '';
  /** Settings to pass on as Angband's own options at the next map command. */
  #optionsDue = new Map<EngineSetting, boolean>();
  #engineSettings: Record<EngineSetting, boolean> = { autoexplore: false, autoMore: false };
  /** The player chose to leave without saving. */
  #leaving = false;
  /** Times the game has stopped to wait for input: grows with each key it has acted on. */
  #waits = 0;
  #palette: string[] = [];
  #context: AngbandContext | null = null;
  #layoutSignature = '';
  #busyTimer: ReturnType<typeof setTimeout> | undefined;
  #presentation: Presentation | null = null;
  #band: HTMLDivElement | null = null;
  #mapCellCss = DEFAULT_MAP_CELL_CSS;
  #pan = { x: 0, y: 0 };
  /**
   * Phones: full-screen text pages (character creation, the character sheet,
   * stores, help) are fitted whole; a pinch zooms them (1 = fitted) and a drag
   * moves around the zoomed page.
   */
  #pageZoom = 1;
  #pagePan = { x: 0, y: 0 };
  #showingPage = false;
  /** The screen region lifted into a sheet over the map (phones), if any. */
  #sheetSource: Rect | null = null;
  #lastPlayer: { x: number; y: number } | null = null;
  #run = false;
  #started = false;
  #exited = false;
  #display: Display = 'text';
  #runtimeFiles: readonly RuntimeFile[] = [];
  #runtimeBaseUrl = '';
  #sheet: ImageBitmap | null = null;
  #sheetLoading: Promise<void> | null = null;
  readonly #tileImages = new Map<number, CanvasImageSource>();
  #tiledNow = false;
  /** The graphics mode last asked of the game (it applies it at its next wait). */
  #requestedMode = 0;
  #requestId = 0;
  #pending = new Map<number, (message: FromWorker) => void>();
  #logId = 0;
  #log: LogEntry[] = [];
  #saveMenu: SaveChoice[] = [];
  #cleanup: (() => void)[] = [];
  readonly debug: AngbandDebugState;

  constructor() {
    const row = (y: number) => (this.#grid ? rowText(this.#grid, y) : '');
    this.debug = {
      context: null,
      inGame: false,
      tiled: false,
      state: null,
      ask: null,
      saves: [],
      rowText: row,
      screenText: () =>
        this.#grid ? Array.from({ length: this.#grid.rows }, (_, y) => row(y)).join('\n') : '',
      views: () => this.#renderer?.views.map((view) => view.name) ?? [],
      cellToClient: (x, y) => this.#renderer?.cellToClient(x, y) ?? null,
      cursor: () => {
        const cursor = this.#grid?.cursor;
        return cursor?.visible ? { x: cursor.x, y: cursor.y } : null;
      },
      codeAt: (x, y) => this.#grid?.cells[(y * this.#grid.cols + x) * 2] ?? 0,
      tileAt: (x, y) => (this.#grid && this.#tiles ? (this.#tiles[(y * this.#grid.cols + x) * 2] ?? 0) : 0),
    };
  }

  async initialize(host: GameHost, options: InitializeOptions): Promise<void> {
    this.#host = host;
    this.#mount = options.mount;
    const { runtime, runtimeBaseUrl, signal } = options;
    this.#runtimeFiles = runtime.files;
    this.#runtimeBaseUrl = runtimeBaseUrl;
    const verified = (path: string) => {
      const file = findFile(runtime.files, path);
      return { url: new URL(file.path, runtimeBaseUrl).href, file };
    };
    const stored = Number(options.settings.mapCellCss);
    if (Number.isFinite(stored) && stored > 0) this.#mapCellCss = stored;
    this.#display = options.settings.display === 'tiles' ? 'tiles' : 'text';
    this.#menus = options.settings[SHEET_SETTING.key];
    for (const key of Object.keys(ENGINE_OPTIONS) as EngineSetting[])
      this.#engineSettings[key] = options.settings[key] === 'on';

    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'angband' });
    this.#worker = worker;
    const ready = new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<FromWorker>) => {
        const message = event.data;
        if (message.type === 'ready') resolve();
        else if (message.type === 'error' && !this.#started)
          reject(
            Object.assign(new Error(message.error.message), {
              kind: message.error.kind,
              action: message.error.action,
            }),
          );
        this.#onWorkerMessage(message);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        reject(
          Object.assign(new Error(event.message || 'The game worker failed to start.'), { kind: 'crash' }),
        );
      };
    });
    signal.addEventListener('abort', () => void this.shutdown(), { once: true });
    this.#post({
      type: 'init',
      glue: verified('angband.mjs'),
      wasm: verified('angband.wasm'),
      data: verified('angband-data.data'),
    });
    await ready;
    if (signal.aborted) return;

    const renderer = new TermRenderer(options.mount, {
      glyph: (code) => (code === TILE_CELL ? '' : String.fromCharCode(code)),
      // Solid walls (the solid_walls option): the cell filled with its colour.
      inverse: (color) => color >= 0x80,
      tile: (code, x, y, view) => this.#tileAt(code, x, y, view),
    });
    renderer.canvas.classList.add('angband-canvas');
    renderer.canvas.setAttribute('role', 'img');
    renderer.canvas.setAttribute('aria-label', 'Angband game screen');
    renderer.onResize = () => this.#layout();
    this.#renderer = renderer;
    if (this.#palette.length) renderer.setPalette(this.#palette);
    const contextMenu = (event: MouseEvent) => {
      event.preventDefault();
      // Chrome on Android sends this for a long press too, which is taken as one below.
      if ((event as PointerEvent).pointerType !== 'touch') this.#click(event.clientX, event.clientY, 2);
    };
    renderer.canvas.addEventListener('contextmenu', contextMenu);
    this.#cleanup.push(
      () => renderer.canvas.removeEventListener('contextmenu', contextMenu),
      attachGestures(renderer.canvas, {
        tap: (x, y, event) => {
          if (event.button === 2) return;
          this.#tap(x, y);
        },
        longPress: (x, y) => this.#longPress(x, y),
        pan: (dx, dy) => this.#panBy(dx, dy),
        pinch: (scale) => this.#zoomBy(scale),
      }),
    );
    if (this.#display === 'tiles') await this.#loadTiles();
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  /** The tile sheet, downloaded once, when tiles are first chosen. */
  #loadTiles(): Promise<void> {
    this.#sheetLoading ??= verifiedImage(
      new URL(TILESET.sheet, this.#runtimeBaseUrl).href,
      findFile(this.#runtimeFiles, TILESET.sheet),
    )
      .then((sheet) => {
        this.#sheet = sheet;
        this.#syncGraphics();
        this.#layout();
      })
      .catch((error: unknown) => {
        this.#sheetLoading = null;
        this.#host?.logger.warn('Could not load the tiles; showing text', error);
      });
    return this.#sheetLoading;
  }

  /** The graphics mode the game should use: tiles once the sheet is here. */
  #wantedMode(): number {
    return this.#display === 'tiles' && this.#sheet ? TILESET.mode : 0;
  }

  /**
   * Asks the game to switch graphics mode when it waits at a safe point (the
   * map, or before a character is loaded): Angband redraws the map then, as
   * its SDL2 front end does from its menu.
   */
  #syncGraphics(): void {
    const mode = this.#wantedMode();
    if (mode === this.#requestedMode || !this.#started) return;
    const context = this.#context;
    if (context !== 'map' && context !== 'select' && context !== 'birth') return;
    this.#requestedMode = mode;
    this.#post({ type: 'graphics', mode });
  }

  /** One tile from the sheet, cut out once. */
  #tileImage(code: number): CanvasImageSource | null {
    const sheet = this.#sheet;
    if (!sheet || !(code & 0x8000)) return null;
    let image = this.#tileImages.get(code);
    if (!image) {
      const size = TILESET.size;
      const row = (code >> 7) & 0x7f;
      const col = code & 0x7f;
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(sheet, col * size, row * size, size, size, 0, 0, size, size);
      image = canvas;
      this.#tileImages.set(code, image);
    }
    return image;
  }

  /** A tile cell: the terrain, then what stands on it (as upstream's SDL2 front end draws them). */
  #tileAt(code: number, x: number, y: number, view: string): readonly CanvasImageSource[] | null {
    // Phones: under a list lifted into a sheet, the map shows nothing of the list itself.
    const under = this.#sheetSource;
    if (
      view === 'map' &&
      under &&
      x >= under.x &&
      x < under.x + under.width &&
      y >= under.y &&
      y < under.y + under.height
    )
      return [];
    const picture = this.#shown;
    if (code !== TILE_CELL || view === 'sheet' || !picture) return null;
    const at = (y * picture.grid.cols + x) * 2;
    const fg = picture.tiles[at] ?? 0;
    const bg = picture.tiles[at + 1] ?? 0;
    const images: CanvasImageSource[] = [];
    const terrain = bg && bg !== fg ? this.#tileImage(bg) : null;
    if (terrain) images.push(terrain);
    const top = this.#tileImage(fg);
    if (top) images.push(top);
    return images;
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    // Upstream main.c's "gcu" entry is our display module (see port/main-web.c);
    // -c opens Angband's own savefile menu; -n lets new characters name their savefiles.
    this.#requestedMode = this.#wantedMode();
    this.#post({ type: 'start', args: ['-c', '-mgcu', '--', '-n', `-g${this.#requestedMode}`] });
    this.#renderer?.canvas.focus({ preventScroll: true });
  }

  sendInput(input: GameInput): void {
    if (input.type === 'key') {
      const events = keyToAngband(input);
      if (events) this.#send(events);
      return;
    }
    if (input.type === 'text') {
      this.#send(textToAngband(input.text));
      return;
    }
    if (input.type === 'sheet') {
      // Answers to a sheet that is gone are dropped: they were meant for it.
      if (input.sheetId !== this.#gameSheet?.id) return;
      this.#send(this.#gameSheetAsk ? answerEvents(this.#gameSheetAsk, input.answer) : [keyEvent(KC.ENTER)]);
      return;
    }
    if (input.type !== 'command') return;
    const id = input.commandId;
    if (id.startsWith(CHOOSE)) {
      this.#send([keyEvent(id.codePointAt(CHOOSE.length)!)]);
      return;
    }
    if (id.startsWith(SAVE_ROW)) {
      // The savefile menu takes a click to move to a row and a second to choose it.
      const row = Number(id.slice(SAVE_ROW.length));
      this.#send([clickEvent(1, row), clickEvent(1, row)]);
      return;
    }
    if (id.startsWith(ATTACK)) {
      const move = findCommand(DIRECTION_COMMANDS[Number(id.slice(ATTACK.length))] ?? '');
      if (move) this.#send(move.keys.map((code) => keyEvent(code)));
      return;
    }
    if (id === 'run') {
      this.#run = !this.#run;
      this.#publishContext(true);
      return;
    }
    const command = findCommand(id);
    if (!command) return;
    if (this.#run && id.startsWith('move-')) {
      // Shift+direction runs (pref.prf keymaps, both keysets).
      this.#run = false;
      this.#send(command.keys.map((code) => keyEvent(code, MOD.SHIFT)));
      this.#publishContext(true);
      return;
    }
    this.#send(commandKeys(command, this.#state?.roguelike ?? false).map((code) => keyEvent(code)));
  }

  #send(events: number[]): void {
    // Escape by any button or key, where the menu on show would not take it for one.
    if (events.length === 1 && events[0] === keyEvent(KC.ESCAPE)) events = [leaveEvent(this.#ask)];
    if (events.length) this.#post({ type: 'events', events });
  }

  exitPrompt(): GameExitPrompt | null {
    if (this.#exited || !this.#state?.inGame) return null;
    return {
      message:
        'Save and leave keeps everything up to now. Leaving without saving goes back to your last save: on the stairs, when you last switched away, or a minute or so ago.',
      // At a map command persist() has Angband save first.
      saved: this.#state.command,
      options: [
        { id: 'save', label: 'Save and leave', primary: true },
        { id: 'leave', label: 'Leave without saving', destructive: true },
      ],
    };
  }

  /**
   * Closes whatever is open, one Escape (or Enter, at a -more-) at a time, until
   * Angband waits for a map command. Each key waits for Angband's answer to the
   * last one, so that none is left over for the map.
   */
  async #toMap(): Promise<boolean> {
    for (let i = 0; i < 40; i++) {
      if (this.#state?.waiting && this.#state.command) return true;
      const before = this.#waits;
      this.#send([keyEvent(this.#context === 'more' ? KC.ENTER : KC.ESCAPE)]);
      await waitUntil(() => this.#waits !== before, 3000, 'Closing a menu').catch(() => {});
    }
    return false;
  }

  /** Save and leave: Angband's own save (Ctrl-S), from the map, then wait for "Saving game... done.". */
  async exitWith(optionId: string): Promise<void> {
    this.#leaving = optionId !== 'save';
    if (this.#leaving) return;
    if (!(await this.#toMap())) throw new Error('Angband is not ready for a command.');
    this.#send([keyEvent(19)]);
    await waitUntil(
      () => {
        const line = this.debug.rowText(0);
        if (/Saving game\.\.\. failed/.test(line)) throw new Error('Angband could not save.');
        return /Saving game\.\.\. done/.test(line);
      },
      15_000,
      'Saving',
    );
  }

  /**
   * Angband saves the game (its own save, if it waits for a map command: it
   * can't be saved in the middle of a prompt, and then does so at the next
   * command), and the files are written.
   */
  async persist(): Promise<void> {
    if (!this.#worker || this.#exited) return;
    const save = !this.#leaving;
    const reply = await this.#request<'flushed'>((id) => ({ type: 'flush', id, save }), FLUSH_TIMEOUT_MS);
    if (reply.error) throw new Error(reply.error);
  }

  setVisible(visible: boolean): void {
    if (!visible)
      void this.persist().catch((error: unknown) => this.#host?.logger.warn('persist failed', error));
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#publishSheet();
    this.#layout();
  }

  applySetting(key: string, value: string | number): void {
    if (key === SHEET_SETTING.key) {
      this.#menus = value;
      this.#publishSheet();
      this.#layout();
      return;
    }
    if (isEngineSetting(key)) {
      this.#engineSettings[key] = value === 'on';
      this.#optionsDue.set(key, value === 'on');
      this.#sendOptions();
      return;
    }
    if (key !== 'display') return;
    this.#display = value === 'tiles' ? 'tiles' : 'text';
    if (this.#display === 'tiles') void this.#loadTiles();
    this.#syncGraphics();
    this.#layout();
  }

  /**
   * Angband's own options from the settings here, once it waits for a map
   * command: those turned on when a character is loaded, and either way when
   * the player changes the setting. An option turned on or off in Angband's
   * own menu stays as it is there.
   */
  #sendOptions(): void {
    if (!this.#state?.command || !this.#state.inGame) return;
    for (const [key, value] of this.#optionsDue)
      this.#post({ type: 'option', name: ENGINE_OPTIONS[key], value });
    this.#optionsDue.clear();
  }

  async exportSaves(): Promise<SaveFile[]> {
    // The game in progress too, as it is now.
    await this.persist().catch((error: unknown) => this.#host?.logger.warn('persist failed', error));
    const reply = await this.#request<'exported'>((id) => ({ type: 'export', id }), FLUSH_TIMEOUT_MS * 2);
    if (reply.error) throw new Error(reply.error);
    return reply.files;
  }

  /** An imported file whose name is taken gets a new one (worker.ts). */
  replacesOnImport(): boolean {
    return false;
  }

  async importSaves(files: SaveFile[]): Promise<void> {
    const reply = await this.#request<'imported'>(
      (id) => ({ type: 'import', id, files }),
      FLUSH_TIMEOUT_MS * 2,
    );
    if (reply.error) throw new Error(reply.error);
  }

  #shutdownPromise: Promise<void> | null = null;
  shutdown(): Promise<void> {
    this.#shutdownPromise ??= this.#shutdown();
    return this.#shutdownPromise;
  }

  async #shutdown(): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    if (this.#started && !this.#exited) {
      try {
        await this.persist();
      } catch (error) {
        this.#host?.logger.warn('Could not persist before shutdown', error);
      }
    }
    worker.terminate();
    this.#worker = null;
    for (const cleanup of this.#cleanup.splice(0)) cleanup();
    clearTimeout(this.#busyTimer);
    this.#band?.remove();
    this.#band = null;
    this.#renderer?.destroy();
    this.#renderer = null;
    for (const resolve of this.#pending.values())
      resolve({ type: 'flushed', id: -1, error: 'Game stopped.' });
    this.#pending.clear();
  }

  #post(message: ToWorker): void {
    this.#worker?.postMessage(message);
  }

  #request<T extends 'flushed' | 'exported' | 'imported'>(
    build: (id: number) => ToWorker,
    timeoutMs: number,
  ): Promise<Extract<FromWorker, { type: T }>> {
    const id = ++this.#requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('The game did not respond in time.'));
      }, timeoutMs);
      this.#pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message as Extract<FromWorker, { type: T }>);
      });
      this.#post(build(id));
    });
  }

  #onWorkerMessage(message: FromWorker): void {
    const host = this.#host;
    switch (message.type) {
      case 'frame': {
        const grid: Grid = {
          cols: message.cols,
          rows: message.rows,
          cells: message.cells,
          cursor: message.cursor,
        };
        this.#grid = grid;
        this.#tiles = message.tiles;
        const generated = this.#state?.generated ?? false;
        this.#state = parseState(message.state);
        this.#ask = parseAsk(message.ask);
        if (this.#state.waiting) this.#waits++;
        if (this.#state.command) this.#mapPicture = { grid, tiles: message.tiles };
        if (this.#state.generated && !generated)
          for (const key of Object.keys(ENGINE_OPTIONS) as EngineSetting[])
            if (this.#engineSettings[key]) this.#optionsDue.set(key, true);
        if (this.#optionsDue.size) this.#sendOptions();
        this.debug.state = this.#state;
        this.debug.ask = this.#ask;
        this.debug.inGame = this.#state.inGame;
        const player = playerCell(this.#state);
        if (player?.x !== this.#lastPlayer?.x || player?.y !== this.#lastPlayer?.y)
          this.#pan = { x: 0, y: 0 };
        this.#lastPlayer = player;
        this.#publishContext();
        this.#layout();
        break;
      }
      case 'palette': {
        const colors: string[] = [];
        const count = message.table.length / 4;
        for (let i = 0; i < count; i++) {
          const [r, g, b] = [message.table[i * 4 + 1]!, message.table[i * 4 + 2]!, message.table[i * 4 + 3]!];
          colors.push(`rgb(${r},${g},${b})`);
        }
        // Colours with bit 7 set are solid blocks of the same colour.
        this.#palette = Array.from({ length: 256 }, (_, i) => colors[i & 0x7f] ?? '#fff');
        this.#renderer?.setPalette(this.#palette);
        break;
      }
      case 'message': {
        // Angband's log has blank lines and a "====" rule between characters;
        // the shell's log is per session, so they are left out.
        if (/^\s*$|^=+$/.test(message.text.trim())) break;
        const entry: LogEntry = {
          id: ++this.#logId,
          runs: [{ text: message.text, color: this.#palette[message.color] ?? '#fff' }],
        };
        if (message.repeat && this.#log.length > 0) {
          this.#log[this.#log.length - 1] = entry;
          host?.emit({ type: 'message-log', reset: true, entries: [...this.#log] });
        } else {
          this.#log.push(entry);
          if (this.#log.length > 1000) this.#log.splice(0, this.#log.length - 1000);
          host?.emit({ type: 'message-log', reset: false, entries: [entry] });
        }
        break;
      }
      case 'status':
        host?.emit({ type: 'status', status: message.status });
        break;
      case 'error':
        if (this.#started) host?.emit({ type: 'error', error: message.error });
        break;
      case 'exit':
        // After a save and quit Angband starts again at its savefile menu; quitting there ends the session.
        if (message.restarted) {
          this.#requestedMode = 0;
          this.#mapPicture = null;
          break;
        }
        this.#exited = true;
        host?.emit({ type: 'exit', reason: 'user' });
        break;
      case 'log':
        if (message.level === 'error') host?.logger.error(message.text);
        else host?.logger.debug(message.text);
        break;
      case 'flushed':
      case 'exported':
      case 'imported': {
        const resolve = this.#pending.get(message.id);
        if (resolve) {
          this.#pending.delete(message.id);
          resolve(message);
        }
        break;
      }
      case 'saves':
        this.debug.saves = message.names;
        break;
      case 'ready':
        break;
    }
  }

  #publishContext(force = false): void {
    const grid = this.#grid;
    const state = this.#state;
    if (!grid || !state) return;
    const context = detectContext(grid, state, this.#ask);
    if (context === 'busy' && !force) {
      // A sheet stays up while the game works on its answer, unless that takes a while
      // (counted from the first busy screen: an animation sends many).
      this.#busyTimer ??= setTimeout(() => {
        this.#setSheet(null, null);
        this.#emitContext('busy');
        this.#layout();
      }, BUSY_DELAY_MS);
      return;
    }
    clearTimeout(this.#busyTimer);
    this.#busyTimer = undefined;
    this.#emitContext(context);
    this.#publishSheet();
  }

  #askScreen(state: AngbandState): AskScreen {
    return {
      row: (y) => (this.#grid ? rowText(this.#grid, y) : ''),
      runs: (y, from, to) =>
        this.#grid ? rowRuns(this.#grid, y, (index) => this.#tint(index), from, to) : [],
      color: (index) => this.#palette[index] ?? '#fff',
      gold: state.gold,
      covered: state.screens > 0 || !state.inGame,
      cursorRow: this.#grid?.cursor?.y,
    };
  }

  /** The colour of text, undefined for white: the text's own. */
  #tint(index: number): string | undefined {
    return index === WHITE ? undefined : this.#palette[index];
  }

  /** What the game asks as a sheet, if sheets are wanted and it is one. */
  #publishSheet(): void {
    const grid = this.#grid;
    const state = this.#state;
    if (!grid || !state?.waiting) return;
    if (!wantsSheets(this.#menus, this.#presentation?.compact ?? false)) {
      this.#setSheet(null, null);
      return;
    }
    const screen = this.#askScreen(state);
    if (isMore(grid)) {
      // (The pages about a dead character end in -more- too.)
      const page = this.#ask?.kind === 'any' ? askSheet(this.#ask, screen) : null;
      if (page) this.#setSheet(page, this.#ask);
      else this.#setSheet(screen.covered ? moreSheet(this.#waits, this.#ask, screen) : null, null);
      return;
    }
    const saved = this.#ask ? null : savedSheet(screen);
    if (saved) {
      this.#setSheet(saved, null);
      return;
    }
    // The savefile menu's few rows are buttons; many saves need a list.
    const few = this.#context === 'select' && this.#saveMenu.length <= 6;
    this.#setSheet(few || state.command ? null : askSheet(this.#ask, screen), this.#ask);
  }

  #setSheet(sheet: GameSheet | null, ask: Ask | null): void {
    this.#gameSheet = sheet;
    this.#gameSheetAsk = sheet ? ask : null;
    const signature = sheet ? JSON.stringify(sheet) : '';
    if (signature === this.#gameSheetSignature) return;
    this.#gameSheetSignature = signature;
    this.#host?.emit({ type: 'sheet', sheet });
  }

  #emitContext(context: AngbandContext): void {
    // A new page (or the map) starts fitted, not at the last page's zoom.
    if (context !== this.#context) {
      this.#pageZoom = 1;
      this.#pagePan = { x: 0, y: 0 };
    }
    this.#context = context;
    this.debug.context = context;
    const state = this.#state;
    const grid = this.#grid;
    const top = grid ? rowText(grid, 0) : '';
    const overlay =
      grid && state && (context === 'menu' || context === 'item') ? mapOverlay(grid, state) : null;
    const lettered =
      context === 'birth' ||
      context === 'death' ||
      context === 'menu' ||
      context === 'item' ||
      context === 'store';
    const choices =
      grid && state && lettered
        ? this.#ask?.kind === 'menu'
          ? askChoices(this.#ask, this.#askScreen(state))
          : context === 'birth'
            ? []
            : screenChoices(grid, overlay ?? undefined)
        : [];
    this.#saveMenu = grid && context === 'select' ? (saveMenu(grid) ?? []) : [];
    const layout = controlsFor(
      context,
      {
        ...state,
        hp: state?.hp ?? 0,
        maxHp: state?.maxHp ?? 0,
        run: this.#run,
        menuKeys: this.#ask?.keys,
        options: this.#ask?.options,
        symbols: this.#ask?.symbols,
        quantity: this.#ask?.kind === 'quantity',
        aiming: this.#ask?.kind === 'look' && this.#ask.depth > 1,
        prompt: top,
        bottom: grid ? lastLine(grid) : '',
        cursorLine: grid?.cursor?.visible ? rowText(grid, grid.cursor.y) : '',
      },
      choices,
      context === 'item' ? itemPrompt(top) : null,
      this.#saveMenu,
    );
    this.#syncGraphics();
    const signature = JSON.stringify([context, layout]);
    if (signature === this.#layoutSignature) return;
    this.#layoutSignature = signature;
    this.#host?.emit({ type: 'touch-layout', layout, context });
    this.#host?.emit({
      type: 'input-context',
      context: { textEntry: context === 'text', mode: context },
    });
  }

  /** The map is drawn with tiles: the game is in a graphics mode and on the map. */
  #tiled(): boolean {
    return !!this.#sheet && (this.#state?.graphics ?? 0) === TILESET.mode && !!this.#state?.inGame;
  }

  /** Views for the current presentation and screen. */
  #layout(): void {
    const renderer = this.#renderer;
    const grid = this.#grid;
    const state = this.#state;
    if (!renderer || !grid) return;
    this.#sheetSource = null;
    this.#showingPage = false;
    // Behind a sheet stands the map as it was, not the list the game drew over it.
    const behind = this.#gameSheet && state?.inGame && !state.page ? this.#mapPicture : null;
    this.#shown = behind ?? { grid, tiles: this.#tiles ?? new Uint16Array() };
    renderer.setGrid(this.#shown.grid);
    this.#tiledNow = this.#tiled();
    this.debug.tiled = this.#tiledNow;
    const { width, height } = renderer.size;
    const dpr = renderer.dpr;
    const whole: Rect = { x: 0, y: 0, width: grid.cols, height: grid.rows };
    const presentation = this.#presentation;
    const inMap = !!state?.inGame && this.#context !== 'store';
    if (!presentation?.compact) {
      this.#setBand(null);
      const covered = !!state?.over && this.#context !== 'map' && !behind;
      if (!this.#tiledNow || !inMap || covered || !state) {
        renderer.setViews([fittedView('screen', whole, { x: 0, y: 0, width, height })]);
        return;
      }
      // Tiles: the message line, sidebar and status line as text, the map in square cells.
      const text = fitCell(whole, width, height);
      const map = mapRect(grid, state);
      const side = map.x * text.cellWidth;
      const top = map.y * text.cellHeight;
      const bottom = height - text.cellHeight;
      renderer.setViews([
        fittedView(
          'top',
          { x: 0, y: 0, width: grid.cols, height: map.y },
          { x: 0, y: 0, width, height: top },
        ),
        fittedView(
          'side',
          { x: 0, y: map.y, width: map.x, height: map.height },
          { x: 0, y: top, width: side, height: bottom - top },
        ),
        fittedView(
          'map',
          map,
          { x: side, y: top, width: width - side, height: bottom - top },
          Infinity,
          {},
          1,
        ),
        fittedView(
          'status',
          { x: 0, y: grid.rows - 1, width: grid.cols, height: 1 },
          { x: 0, y: bottom, width, height: text.cellHeight },
        ),
      ]);
      return;
    }
    const insets = presentation.insets;
    const page = !inMap || !state || (state.page && this.#context !== 'map');
    const bandHeight = this.#setBand(page ? null : state);
    // Without the band, full-screen pages start below the shell's tools when they
    // are above the game (an upright phone), so nothing drawn is under them.
    const mount = this.#mount;
    const toolsAbove =
      (presentation.topRightReserve ?? 0) > 0 && !!mount && mount.clientHeight > mount.clientWidth;
    const band = bandHeight || (toolsAbove ? TOOLS_ROW_HEIGHT : 0);
    const area: Rect = {
      x: Math.round(insets.left * dpr),
      y: Math.round(band * dpr),
      width: Math.max(1, width - Math.round((insets.left + insets.right) * dpr)),
      height: Math.max(1, height - Math.round((band + insets.bottom) * dpr)),
    };
    // Full-screen text (the savefile menu, character creation, stores): the
    // whole screen fitted (pinch to zoom); its choices are also large buttons in the dock.
    const overlay = inMap && state && !behind && this.#context !== 'map' ? mapOverlay(grid, state) : null;
    // A page (the character sheet, knowledge, options) hides the map and the sidebar:
    // it is shown whole too, not cropped to the map.
    this.#showingPage = page;
    if (page) {
      renderer.setViews([this.#pageView(usedRect(grid), area)]);
      return;
    }
    const map = followView(
      'map',
      mapRect(grid, state),
      area,
      this.#mapCellCss * dpr,
      playerCell(state),
      this.#pan,
      this.#tiledNow ? 1 : undefined,
    );
    const views: View[] = [map];
    if (overlay) {
      const margin = Math.round(8 * dpr);
      // Dim enough that the list's own text, drawn on the map underneath, stays out of the way.
      map.dim = 0.85;
      // To the end of the list's weight column ("2.4 lb"), which sits well right of the names.
      const end = overlay.x + overlay.width;
      let right = end;
      for (let y = overlay.y; y < overlay.y + overlay.height; y++)
        for (const match of rowText(grid, y)
          .slice(end)
          .matchAll(/\d+\.\d lb/g))
          right = Math.max(right, end + match.index! + match[0].length);
      const src = {
        x: Math.max(0, overlay.x - 1),
        y: overlay.y,
        width: Math.min(grid.cols, right + 1) - Math.max(0, overlay.x - 1),
        height: overlay.height,
      };
      this.#sheetSource = src;
      views.push(
        fittedView(
          'sheet',
          src,
          {
            x: area.x + margin,
            y: area.y + margin,
            width: area.width - 2 * margin,
            height: area.height - 2 * margin,
          },
          28 * dpr,
          { modal: true, frame: true },
        ),
      );
    }
    renderer.setViews(views);
  }

  /** Phones: the status band (health, mana, depth, Angband's status line and message line); returns its height in CSS px. */
  #setBand(state: AngbandState | null): number {
    const mount = this.#mount;
    if (!state || !mount || !this.#grid) {
      this.#band?.remove();
      this.#band = null;
      return 0;
    }
    if (!this.#band) {
      const band = document.createElement('div');
      band.className = 'angband-band';
      band.style.cssText =
        'position:absolute;top:0;left:0;right:0;z-index:1;box-sizing:border-box;padding:6px 10px;display:grid;gap:4px;background:var(--surface);border-bottom:1px solid var(--line-strong);color:var(--text);font:0.82rem/1.3 var(--font-mono,ui-monospace,monospace);cursor:pointer';
      band.addEventListener('click', () =>
        this.#host?.emit({ type: 'shell-command', command: SHELL_COMMAND.log }),
      );
      mount.append(band);
      this.#band = band;
    }
    const portrait = mount.clientHeight > mount.clientWidth;
    this.#band.style.paddingTop = portrait
      ? 'max(50px, env(safe-area-inset-top))'
      : 'max(6px, env(safe-area-inset-top))';
    this.#band.style.paddingRight = portrait
      ? '10px'
      : `${(this.#presentation?.topRightReserve ?? 0) + 10}px`;
    const message = rowText(this.#grid, 0).trim();
    const hpFraction = state.maxHp > 0 ? Math.max(0, Math.min(1, state.hp / state.maxHp)) : 1;
    const depth = state.depth > 0 ? `${state.depth * 50} ft (L${state.depth})` : 'Town';
    const mana = state.maxSp > 0 ? ` · ${state.sp}/${state.maxSp} SP` : '';
    const status = `${state.hp}/${state.maxHp} HP${mana} · Level ${state.level} · ${depth}`;
    // Angband's status line (light, hunger, speed, timed effects; hidden on phones).
    const conditions = statusLine(this.#grid);
    const asking = state.waiting && !state.command && !this.#gameSheet;
    const signature = `${status}|${message}|${conditions}|${asking}|${portrait}`;
    if (this.#band.dataset.signature !== signature) {
      this.#band.dataset.signature = signature;
      this.#band.replaceChildren();
      const top = document.createElement('div');
      top.style.cssText =
        'display:flex;align-items:center;gap:8px;font-weight:600;font-variant-numeric:tabular-nums';
      const bar = document.createElement('span');
      bar.style.cssText = `flex:none;width:64px;height:10px;border:1px solid var(--line-strong);background:linear-gradient(90deg,${hpFraction > 0.5 ? 'var(--success)' : 'var(--danger)'} ${hpFraction * 100}%,transparent 0)`;
      const text = document.createElement('span');
      text.textContent = status;
      top.append(bar, text);
      this.#band.append(top);
      if (conditions) {
        const row = document.createElement('div');
        row.className = 'angband-band__status';
        row.style.cssText = 'font-size:0.76rem;color:var(--text-muted)';
        row.textContent = conditions;
        this.#band.append(row);
      }
      const line = document.createElement('div');
      // Always whole; room for two lines, so that the map stays where it is.
      line.style.cssText = `font-size:0.76rem;line-height:1.35;min-height:${portrait ? 2.7 : 1.35}em;overflow-wrap:anywhere;color:${asking ? 'var(--text)' : 'var(--text-muted)'}`;
      line.textContent = message;
      this.#band.append(line);
      this.#band.setAttribute(
        'aria-label',
        `${status}.${conditions ? ` ${conditions}.` : ''} ${message}. Open the message log`,
      );
    }
    return this.#band.getBoundingClientRect().height;
  }

  /** The screen cell under a point (any view), or null. */
  #cellAt(clientX: number, clientY: number) {
    return this.#renderer?.hitTest(clientX, clientY) ?? null;
  }

  /** A click on a screen cell, as Angband's mouse support takes it (menus, the map: walk or travel there). */
  #click(clientX: number, clientY: number, button: number, mods = 0): void {
    const hit = this.#cellAt(clientX, clientY);
    if (!hit) return;
    if (hit.kind === 'dismiss') {
      this.#send([keyEvent(KC.ESCAPE)]);
      return;
    }
    this.#send([clickEvent(hit.x, hit.y, button, mods)]);
  }

  /** A tap is a click: on the map Angband walks or travels there; in menus it picks the row. */
  #tap(clientX: number, clientY: number): void {
    if (this.#context === 'busy') {
      // Resting or running: a tap stops, as a key does.
      this.#send([keyEvent(KC.ESCAPE)]);
      return;
    }
    this.#click(clientX, clientY, 1);
  }

  /**
   * Long-press on the map opens Angband's own menu for that square, as its
   * second mouse button does (ui-context.c context_menu_cave, or
   * context_menu_player on the player): look, attack, open, disarm, travel...
   */
  #longPress(clientX: number, clientY: number): void {
    const hit = this.#cellAt(clientX, clientY);
    if (hit?.kind !== 'cell' || hit.view !== 'map' || this.#context !== 'map') return;
    this.#send([clickEvent(hit.x, hit.y, 2)]);
  }

  /** A full-screen page: fitted, or zoomed around the cursor (the choice being made) and moved by drags. */
  #pageView(whole: Rect, area: Rect): View {
    if (this.#pageZoom <= 1.01) return fittedView('screen', whole, area);
    const fit = fitCell(whole, area.width, area.height);
    const cursor = this.#grid?.cursor;
    return followView(
      'screen',
      whole,
      area,
      fit.cellHeight * this.#pageZoom,
      cursor?.visible ? { x: cursor.x, y: cursor.y } : null,
      this.#pagePan,
    );
  }

  #panBy(dx: number, dy: number): void {
    if (!this.#presentation?.compact) return;
    if (this.#showingPage) {
      if (this.#pageZoom <= 1.01) return;
      this.#pagePan = { x: this.#pagePan.x + dx, y: this.#pagePan.y + dy };
    } else this.#pan = { x: this.#pan.x + dx, y: this.#pan.y + dy };
    this.#layout();
  }

  #zoomBy(scale: number): void {
    if (!this.#presentation?.compact) return;
    if (this.#showingPage) {
      this.#pageZoom = Math.max(1, Math.min(3, this.#pageZoom * scale));
      if (this.#pageZoom <= 1.01) this.#pagePan = { x: 0, y: 0 };
      this.#layout();
      return;
    }
    this.#mapCellCss = Math.max(12, Math.min(48, this.#mapCellCss * scale));
    this.#host?.emit({ type: 'setting-changed', key: 'mapCellCss', value: Math.round(this.#mapCellCss) });
    this.#layout();
  }
}

export function createAdapter(): GameAdapter & { readonly debug: AngbandDebugState } {
  return new AngbandAdapter();
}

const module: GameModule = { createAdapter };
export default module;
