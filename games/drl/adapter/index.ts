// SPDX-License-Identifier: GPL-2.0-only
/**
 * Rogue Archive adapter for DRL, in either of DRL's displays (the Display
 * setting, applied at the next launch):
 *
 * - Text (the default): DRL runs in a Web Worker in its console mode, on a
 *   small curses (port/ncurses.pas) that sends its 80x25 screen on each
 *   refresh. The screen is drawn with the shared terminal renderer
 *   (@rogue-archive/term-view): whole on desktop; on phones the map is
 *   zoomed and follows the player, and the HUD becomes a status band.
 * - Tiles: DRL's own graphical mode (sprites, lighting, its mouse) runs on
 *   the page with WebGL 2 (adapter/tiles.ts, adapter/host.ts); the text it
 *   draws over the graphics is read back in the same 80x25 form.
 *
 * Both displays ask the engine itself what it is doing (port/rahost.pas,
 * adapter/engine.ts): the dock follows it, its menus, questions and texts
 * are the shell's sheets on phones (adapter/sheets.ts), and Save & Quit
 * works from any screen. The drawn screen is only read for the HUD's words
 * and for where the player is on it.
 *
 * DRL has its own launcher: its main menu starts, continues and ends games,
 * and shows the scores. Leaving a game in progress uses its Save & Quit.
 */
import {
  GAME_API_VERSION,
  SHEET_SETTING,
  SHELL_COMMAND,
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
  fittedView,
  followView,
  type Grid,
  type Rect,
  type View,
} from '@rogue-archive/term-view';
import {
  DRL_COMMANDS,
  DRL_TOUCH_LAYOUT,
  contextOf,
  controlsFor,
  findCommand,
  keyToCurses,
  medkits,
  phaseDevices,
  KEY,
  type DrlContext,
} from './input.ts';
import { healthPercent, inGame, ioColour, leavePrompt, plainText, type EngineState } from './engine.ts';
import { DrlSheets, type EngineAct } from './sheets.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import { createHost } from './host.ts';
import { TilesSurface } from './tiles.ts';
import {
  MAP_BOTTOM,
  MAP_TOP,
  boxRect,
  glyph,
  messageLines,
  promptText,
  withoutPrompt,
  parseHud,
  playerCell,
  screenRow,
  screenText,
  type DrlHud,
} from './state.ts';

export const GAME_ID = 'drl';
const FLUSH_TIMEOUT_MS = 8000;
/** Save & Quit from anywhere: an action under way ends first. */
const LEAVE_TIMEOUT_MS = 15_000;
const BUSY_DELAY_MS = 350;
const DEFAULT_MAP_CELL_CSS = 20;

type Display = 'text' | 'tiles';
/**
 * The terminal's colours, by curses number (black, red, green, yellow, blue,
 * magenta, cyan, white), then bold: a VGA text-mode palette, as DRL's
 * console looks on Windows and most terminals.
 */
const PALETTE = [
  '#000000',
  '#aa0000',
  '#00aa00',
  '#aa5500',
  '#2d3fd6',
  '#aa00aa',
  '#00aaaa',
  '#aaaaaa',
  '#555555',
  '#ff5555',
  '#55ff55',
  '#ffff55',
  '#5f6fff',
  '#ff55ff',
  '#55ffff',
  '#ffffff',
];

export interface DrlDebugState {
  /** The display this run uses (the Display setting when it started). */
  display: Display;
  context: DrlContext | null;
  /** What the engine says of itself (adapter/engine.ts). */
  engine: EngineState | null;
  /** A game is in progress. */
  inGame: boolean;
  state: DrlHud | null;
  /** A saved game exists (user/drl/save). */
  hasSave: boolean;
  /** The WebAssembly module's memory size, in bytes. */
  memoryBytes(): number;
  screenText(): string;
  rowText(y: number): string;
  views(): string[];
  cellToClient(x: number, y: number): { x: number; y: number } | null;
  /** Tiles: DRL's window (canvas pixels). */
  tilesWindow(): { width: number; height: number } | null;
}

function findFile(files: RuntimeFile[], path: string): RuntimeFile {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`Runtime manifest is missing ${path}`);
  return file;
}

class DrlAdapter implements GameAdapter {
  readonly apiVersion = GAME_API_VERSION;
  readonly gameId = GAME_ID;
  get capabilities() {
    return {
      keyboard: true,
      // DRL's graphical mode has its mouse; its console has none.
      pointer: this.#display === 'tiles',
      touch: true,
      save: true,
      saveExport: true,
      offline: true,
      audio: false,
    };
  }
  readonly settings: GameSettingDescriptor[] = [
    {
      key: 'display',
      label: 'Display',
      description:
        "Text is DRL's console screen, as in a terminal. Tiles is DRL's own graphical mode: its sprites and lighting, and its mouse (tap to walk, long-press to fire). Tiles needs WebGL 2 and downloads about 4 MB (Text: 1.5 MB). Takes effect the next time DRL starts.",
      options: [
        { value: 'text', label: 'Text' },
        { value: 'tiles', label: 'Tiles' },
      ],
      default: 'text',
      lowMemory: 'text',
      appliesOn: 'next-launch',
    },
    SHEET_SETTING,
  ];
  readonly commands = DRL_COMMANDS;
  readonly touchLayout = DRL_TOUCH_LAYOUT;
  readonly nativeSaveExtensions = [] as const;
  readonly resumeHint =
    'Leaving saves the game with DRL’s own Save & Quit; Continue game in its main menu goes on from there. DRL also saves on each new level and when you switch to another app, always over the same save. The save is gone when the game ends, as in DRL.';

  #host: GameHost | null = null;
  #display: Display = 'text';
  #worker: Worker | null = null;
  /** Tiles: the page's surface and the host running DRL on this page. */
  #tiles: TilesSurface | null = null;
  #tilesHost: ReturnType<typeof createHost> | null = null;
  #resizeObserver: ResizeObserver | null = null;
  #renderer: TermRenderer | null = null;
  #mount: HTMLElement | null = null;
  /** DRL's latest screen, and the one on show. */
  #grid: Grid | null = null;
  #shown: Grid | null = null;
  #hud: DrlHud | null = null;
  #engine: EngineState | null = null;
  readonly #sheets = new DrlSheets();
  /** The sheet on show. */
  #sheet: GameSheet | null = null;
  #sheetSetting: unknown;
  /** Save & Quit failed: leaving without it is offered. */
  #leaveFailed = false;
  #context: DrlContext | null = null;
  #started = false;
  #layoutSignature = '';
  #busyTimer: ReturnType<typeof setTimeout> | undefined;
  #presentation: Presentation | null = null;
  #band: HTMLDivElement | null = null;
  #mapCellCss = DEFAULT_MAP_CELL_CSS;
  #pan = { x: 0, y: 0 };
  #lastPlayer: { x: number; y: number } | null = null;
  #requestId = 0;
  #pending = new Map<number, (message: FromWorker) => void>();
  #logId = 0;
  #lastMessages: string[] = [];
  #cleanup: (() => void)[] = [];
  #memoryBytes = 0;
  readonly debug: DrlDebugState;

  constructor() {
    this.debug = {
      display: 'text',
      context: null,
      engine: null,
      inGame: false,
      state: null,
      hasSave: false,
      memoryBytes: () => this.#memoryBytes,
      rowText: (y) => (this.#grid ? screenRow(this.#grid, y).trimEnd() : ''),
      screenText: () => (this.#grid ? screenText(this.#grid) : ''),
      views: () => (this.#tiles ? ['tiles'] : (this.#renderer?.views.map((view) => view.name) ?? [])),
      cellToClient: (x, y) =>
        this.#tiles ? this.#tiles.cellToClient(x, y) : (this.#renderer?.cellToClient(x, y) ?? null),
      tilesWindow: () => (this.#tiles ? this.#tiles.window : null),
    };
  }

  async initialize(host: GameHost, options: InitializeOptions): Promise<void> {
    this.#host = host;
    this.#mount = options.mount;
    const { runtime, runtimeBaseUrl, signal } = options;
    const verified = (path: string) => {
      const file = findFile(runtime.files, path);
      return { url: new URL(file.path, runtimeBaseUrl).href, file };
    };
    const stored = Number(options.settings.mapCellCss);
    if (Number.isFinite(stored) && stored > 0) this.#mapCellCss = stored;
    this.#display = options.settings.display === 'tiles' ? 'tiles' : 'text';
    this.debug.display = this.#display;
    this.#sheetSetting = options.settings[SHEET_SETTING.key];

    let resolveReady!: () => void;
    let rejectReady!: (error: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const receive = (message: FromWorker) => {
      if (message.type === 'ready') resolveReady();
      else if (message.type === 'error' && !this.#started)
        rejectReady(
          Object.assign(new Error(message.error.message), {
            kind: message.error.kind,
            action: message.error.action,
          }),
        );
      this.#onWorkerMessage(message);
    };
    signal.addEventListener('abort', () => void this.shutdown(), { once: true });
    if (this.#display === 'tiles') {
      // DRL's graphical mode, on this page (SDL draws into a canvas of the document).
      const tiles = new TilesSurface(options.mount);
      this.#tiles = tiles;
      this.#resizeObserver = new ResizeObserver(() => this.#layout());
      this.#resizeObserver.observe(tiles.root);
      this.#layout();
      // Messages arrive as from a worker: after the call that caused them.
      this.#tilesHost = createHost({ post: (message) => queueMicrotask(() => receive(message)), tiles });
      this.#post({
        type: 'init',
        glue: verified('drl-tiles.mjs'),
        wasm: verified('drl-tiles.wasm'),
        data: verified('drl-tiles.data'),
      });
    } else {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'drl' });
      this.#worker = worker;
      worker.onmessage = (event: MessageEvent<FromWorker>) => receive(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        rejectReady(
          Object.assign(new Error(event.message || 'The game worker failed to start.'), { kind: 'crash' }),
        );
      };
      this.#post({
        type: 'init',
        glue: verified('drl.mjs'),
        wasm: verified('drl.wasm'),
        data: verified('drl-data.data'),
      });
    }
    await ready;
    if (signal.aborted) return;
    if (this.#tiles) {
      host.emit({ type: 'status', status: { stage: 'ready' } });
      return;
    }

    const renderer = new TermRenderer(options.mount, { glyph });
    renderer.canvas.classList.add('drl-canvas');
    renderer.canvas.setAttribute('role', 'img');
    renderer.canvas.setAttribute('aria-label', 'DRL game screen');
    renderer.setPalette(PALETTE);
    renderer.onResize = () => this.#layout();
    this.#renderer = renderer;
    this.#cleanup.push(
      attachGestures(renderer.canvas, {
        tap: (x, y) => this.#tap(x, y),
        longPress: (x, y) => this.#longPress(x, y),
        pan: (dx, dy) => this.#panBy(dx, dy),
        pinch: (scale) => this.#zoomBy(scale),
      }),
    );
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#post({ type: 'start' });
    (this.#tiles?.canvas ?? this.#renderer?.canvas)?.focus({ preventScroll: true });
  }

  sendInput(input: GameInput): void {
    if (!this.#started) return;
    if (input.type === 'key') {
      const key = keyToCurses(input);
      if (key !== null) this.#send([key]);
      return;
    }
    if (input.type === 'text') {
      this.#send(
        [...input.text]
          .map((char) => (char === '\n' ? 13 : char === '\b' ? KEY.BACKSPACE : char.charCodeAt(0)))
          .filter((code) => code === 13 || code === KEY.BACKSPACE || (code >= 32 && code < 127)),
      );
      return;
    }
    if (input.type === 'sheet') {
      const { acts, sheet } = this.#sheets.answer(input.sheetId, input.answer);
      if (sheet !== undefined) this.#showSheet(sheet);
      this.#act(acts);
      return;
    }
    if (input.type === 'command') this.#command(input.commandId);
  }

  #command(id: string): void {
    switch (id) {
      case 'heal':
      case 'heal-large':
      case 'phase': {
        const player = this.#engine?.player;
        if (!player) return;
        const kit =
          id === 'phase'
            ? phaseDevices(player)[0]
            : id === 'heal'
              ? medkits(player)[0]
              : medkits(player).at(-1);
        if (kit) this.#post({ type: 'use', item: kit.id });
        return;
      }
      case 'quick-slots': {
        const sheet = this.#sheets.openQuickSlots();
        if (sheet) this.#showSheet(sheet);
        return;
      }
    }
    const command = findCommand(id);
    if (command) this.#send(command.keys);
  }

  #act(acts: EngineAct[]): void {
    for (const action of acts) {
      if (action.type === 'keys') this.#send(action.keys);
      else this.#post(action);
    }
  }

  #send(keys: number[]): void {
    if (!keys.length) return;
    // Tiles: the keys as the browser events SDL reads.
    if (this.#tiles) this.#tiles.sendKeys(keys);
    else this.#post({ type: 'keys', keys });
  }

  exitPrompt(): GameExitPrompt | null {
    return leavePrompt(this.#engine, this.#leaveFailed);
  }

  /** Save and leave: DRL's own Save & Quit, asked of the engine, which ends at its main menu. */
  async exitWith(optionId: string): Promise<void> {
    if (optionId !== 'save') return;
    try {
      const { result } = await this.#request<'left'>((id) => ({ type: 'leave', id }), LEAVE_TIMEOUT_MS);
      if (result === 'trait') throw new Error('You gained a level: choose its trait first.');
      if (result === 'question') throw new Error('DRL is waiting for an answer: give it first.');
      await this.persist();
    } catch (error) {
      this.#leaveFailed = true;
      throw error;
    }
  }

  async persist(): Promise<void> {
    if (!this.#worker && !this.#tilesHost) return;
    const reply = await this.#request<'flushed'>((id) => ({ type: 'flush', id }), FLUSH_TIMEOUT_MS);
    if (reply.error) throw new Error(reply.error);
  }

  setVisible(visible: boolean): void {
    // Hidden, the page may never come back: DRL writes its save, and goes on.
    this.#post({ type: 'visible', visible });
    if (!visible)
      void this.persist().catch((error: unknown) => this.#host?.logger.warn('persist failed', error));
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#updateSheet();
    this.#layout();
  }

  applySetting(key: string, value: string | number): void {
    if (key !== SHEET_SETTING.key) return;
    this.#sheetSetting = value;
    this.#updateSheet();
    this.#showGrid();
  }

  async exportSaves(): Promise<SaveFile[]> {
    const reply = await this.#request<'exported'>((id) => ({ type: 'export', id }), FLUSH_TIMEOUT_MS * 2);
    if (reply.error) throw new Error(reply.error);
    return reply.files;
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
    if (!worker && !this.#tilesHost) return;
    try {
      await this.persist();
    } catch (error) {
      this.#host?.logger.warn('Could not persist before shutdown', error);
    }
    worker?.terminate();
    this.#worker = null;
    this.#tilesHost?.stop();
    this.#tilesHost = null;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#tiles?.destroy();
    this.#tiles = null;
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
    if (this.#tilesHost) this.#tilesHost.receive(message);
    else this.#worker?.postMessage(message);
  }

  #request<T extends 'flushed' | 'exported' | 'imported' | 'left'>(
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
      case 'ready':
      case 'saves':
        this.debug.hasSave = message.hasSave;
        break;
      case 'engine':
        this.#engine = message.state;
        this.debug.engine = message.state;
        this.debug.inGame = message.state.session === 'playing' && Boolean(message.state.player);
        this.#updateSheet();
        this.#act(this.#sheets.takeHeld(message.state));
        this.#publishContext();
        this.#layout();
        break;
      case 'frame':
        this.#grid = {
          cols: message.cols,
          rows: message.rows,
          cells: message.cells,
          cursor: message.cursor,
        };
        this.#memoryBytes = message.memoryBytes;
        this.#showGrid();
        break;
      case 'open':
        this.#openPage(message.url);
        break;
      case 'exit':
        // DRL's Exit, in its main menu.
        this.#engine = null;
        this.#showSheet(null);
        host?.emit({ type: 'exit', reason: 'user' });
        break;
      case 'status':
        host?.emit({ type: 'status', status: message.status });
        break;
      case 'error':
        if (this.#started) host?.emit({ type: 'error', error: message.error });
        break;
      case 'log':
        if (message.level === 'error') host?.logger.error(message.text);
        else host?.logger.debug(message.text);
        break;
      case 'flushed':
      case 'exported':
      case 'imported':
      case 'left': {
        const resolve = this.#pending.get(message.id);
        if (resolve) {
          this.#pending.delete(message.id);
          resolve(message);
        }
        break;
      }
    }
  }

  /** Draws DRL's screen; under a sheet, a phone keeps the map DRL would cover with its own list. */
  #showGrid(): void {
    const grid = this.#grid;
    if (!grid) return;
    const hud = parseHud(grid);
    const covered = !hud || boxRect(grid) !== null;
    if (this.#sheet && this.#presentation?.compact && this.#hud && covered && inGame(this.#engine)) return;
    if (!hud && this.#hud) this.#lastMessages = [];
    this.#hud = hud;
    this.debug.state = hud;
    const player = hud ? playerCell(grid) : null;
    if (player?.x !== this.#lastPlayer?.x || player?.y !== this.#lastPlayer?.y) this.#pan = { x: 0, y: 0 };
    this.#lastPlayer = player;
    this.#shown = grid;
    // On phones the band has DRL's prompt whole; the map shows a part of its row.
    this.#renderer?.setGrid(this.#presentation?.compact && hud && !covered ? withoutPrompt(grid) : grid);
    this.#logMessages(grid);
    this.#layout();
  }

  /** The engine's screen as a sheet, on phones or when the player prefers it. */
  #updateSheet(): void {
    const sheet = this.#sheets.update(this.#engine);
    // A command from a list runs: the list stays until the next screen.
    if (sheet === undefined) return;
    const wanted = wantsSheets(this.#sheetSetting, Boolean(this.#presentation?.compact));
    // The quick slots have no screen of DRL's to fall back to.
    this.#showSheet(wanted || !this.#engine?.top ? sheet : null);
  }

  #showSheet(sheet: GameSheet | null): void {
    if (JSON.stringify(sheet) === JSON.stringify(this.#sheet)) return;
    const closed = !sheet && this.#sheet;
    this.#sheet = sheet;
    this.#host?.emit({ type: 'sheet', sheet });
    if (closed) this.#showGrid();
  }

  /** The link in DRL's main menu, in a new tab; its address in the log if the browser refuses. */
  #openPage(address: string): void {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    const opened = window.open(url.href, '_blank');
    if (opened) opened.opener = null;
    else
      this.#host?.emit({
        type: 'message-log',
        reset: false,
        entries: [{ id: ++this.#logId, runs: [{ text: `DRL’s page: ${url.href}` }] }],
      });
  }

  /**
   * The shell's log collects each new message line as DRL shows it (rows
   * 0-1; DRL's own history is its Message history screen, `s`). A line that
   * grew replaces the shorter one.
   */
  #logMessages(grid: Grid): void {
    if (!this.#hud) return;
    const lines = messageLines(grid);
    const before = this.#lastMessages;
    this.#lastMessages = lines;
    const entries: LogEntry[] = [];
    for (const line of lines) {
      if (before.includes(line)) continue;
      const grown = before.find((old) => line.startsWith(old));
      const added = grown ? line.slice(grown.length).trim() : line;
      if (added) entries.push({ id: ++this.#logId, runs: [{ text: added }] });
    }
    if (entries.length) this.#host?.emit({ type: 'message-log', reset: false, entries });
  }

  #publishContext(): void {
    const context = contextOf(this.#engine);
    clearTimeout(this.#busyTimer);
    // The controls stay through the moments between turns.
    if (context === 'busy') this.#busyTimer = setTimeout(() => this.#emitContext('busy'), BUSY_DELAY_MS);
    else this.#emitContext(context);
  }

  #emitContext(context: DrlContext): void {
    this.#context = context;
    this.debug.context = context;
    const layout = controlsFor(context, this.#engine);
    const signature = JSON.stringify([context, layout]);
    if (signature === this.#layoutSignature) return;
    this.#layoutSignature = signature;
    this.#host?.emit({ type: 'touch-layout', layout, context });
    this.#host?.emit({ type: 'input-context', context: { textEntry: context === 'text', mode: context } });
  }

  /** Views for the current presentation and screen. */
  #layout(): void {
    if (this.#tiles) {
      this.#layoutTiles(this.#tiles);
      return;
    }
    const renderer = this.#renderer;
    const grid = this.#shown;
    if (!renderer || !grid) return;
    const { width, height } = renderer.size;
    const dpr = renderer.dpr;
    const whole: Rect = { x: 0, y: 0, width: grid.cols, height: grid.rows };
    const presentation = this.#presentation;
    if (!presentation?.compact) {
      this.#setBand(null);
      renderer.setViews([fittedView('screen', whole, { x: 0, y: 0, width, height })]);
      return;
    }
    const hud = this.#hud;
    const insets = presentation.insets;
    const band = this.#setBand(hud);
    const area: Rect = {
      x: Math.round(insets.left * dpr),
      y: Math.round(band * dpr),
      width: Math.max(1, width - Math.round((insets.left + insets.right) * dpr)),
      height: Math.max(1, height - Math.round((band + insets.bottom) * dpr)),
    };
    const box = boxRect(grid);
    if (!hud || (box && box.width >= grid.cols - 2 && box.height >= grid.rows - 2)) {
      // Full screens (the main menu, the inventory...): the whole screen.
      renderer.setViews([fittedView('screen', whole, area)]);
      return;
    }
    const mapRect: Rect = { x: 0, y: MAP_TOP, width: grid.cols, height: MAP_BOTTOM - MAP_TOP + 1 };
    const map = followView('map', mapRect, area, this.#mapCellCss * dpr, playerCell(grid), this.#pan);
    const views: View[] = [map];
    if (box) {
      // A box over the map (the game menu): a sheet.
      const margin = Math.round(8 * dpr);
      map.dim = 0.62;
      views.push(
        fittedView(
          'sheet',
          box,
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

  /**
   * Tiles: the canvas fills the game's area (DRL sizes its window once, when
   * it starts, so the area must not depend on the shell's controls, which
   * may arrive later). On phones the status band covers DRL's message rows
   * at the top and the controls its HUD at the foot: the band shows both.
   * DRL's own menus and pages have words to the edges: they are shown whole,
   * smaller, above the controls.
   */
  #layoutTiles(tiles: TilesSurface): void {
    const presentation = this.#presentation;
    const map = this.#hud !== null;
    const band = this.#setBand(presentation?.compact ? this.#hud : null);
    const width = tiles.root.clientWidth;
    const height = tiles.root.clientHeight;
    const covered = presentation?.compact && this.#started && !this.#sheet && !map;
    const { insets, topRightReserve = 0 } = presentation ?? {
      insets: { left: 0, right: 0, top: 0, bottom: 0 },
    };
    // Upright, the shell's tools are over the top.
    const top = covered ? Math.max(band, topRightReserve && height > width ? 50 : 0) : 0;
    tiles.setArea(
      covered
        ? {
            left: insets.left,
            top,
            width: Math.max(1, width - insets.left - insets.right),
            height: Math.max(1, height - top - insets.bottom),
          }
        : { left: 0, top: 0, width, height },
    );
  }

  /** Phones: DRL's HUD and its latest messages as a band; returns its height in CSS px. */
  #setBand(hud: DrlHud | null): number {
    const mount = this.#mount;
    if (!hud || !mount) {
      this.#band?.remove();
      this.#band = null;
      return 0;
    }
    if (!this.#band) {
      const band = document.createElement('div');
      band.className = 'drl-band';
      band.style.cssText =
        'position:absolute;top:0;left:0;right:0;z-index:1;box-sizing:border-box;padding:6px 10px;display:grid;gap:3px;background:color-mix(in srgb,var(--surface) 95%,transparent);border-bottom:1px solid var(--line);color:var(--text);font:13px/1.3 var(--font-body,system-ui,sans-serif);cursor:pointer';
      band.addEventListener('click', () =>
        this.#host?.emit({ type: 'shell-command', command: SHELL_COMMAND.log }),
      );
      mount.append(band);
      this.#band = band;
    }
    // The shell's tools over the top-right corner (none when a phone held
    // sideways has them in a rail): above the band on a narrow screen, else beside it.
    const reserve = this.#presentation?.topRightReserve ?? 0;
    const toolsAbove = reserve > 0 && mount.clientHeight > mount.clientWidth;
    this.#band.style.paddingTop = toolsAbove
      ? 'max(50px, env(safe-area-inset-top))'
      : 'max(6px, env(safe-area-inset-top))';
    this.#band.style.paddingRight = toolsAbove ? '10px' : `${reserve + 10}px`;
    const grid = this.#shown;
    const player = this.#engine?.player;
    const messages = grid ? messageLines(grid) : [];
    const prompt = grid ? promptText(grid) : '';
    const percent = player ? healthPercent(player) : hud.health;
    const fraction = Math.max(0, Math.min(1, percent / 100));
    const place = player?.place ?? hud.level;
    const chips: { text: string; color?: string; strong?: boolean }[] = [
      ...(player?.nuke ? [{ text: `Nuke in ${Math.ceil(player.nuke / 10)} s`, strong: true }] : []),
      ...(player?.status ?? []).map((status) => ({
        text: `${plainText(status.name ?? status.label)}${status.ending ? ' (ending)' : ''}`,
        color: ioColour(status.color),
      })),
      ...(player?.cleared ? [{ text: 'Cleared' }] : []),
    ];
    const signature = JSON.stringify([hud, percent, place, chips, messages, prompt]);
    if (this.#band.dataset.signature !== signature) {
      this.#band.dataset.signature = signature;
      this.#band.replaceChildren();
      const row = (css: string) => {
        const element = document.createElement('div');
        element.style.cssText = css;
        this.#band!.append(element);
        return element;
      };
      const line = 'overflow-wrap:anywhere;min-width:0';
      const top = row(
        'display:flex;align-items:center;gap:8px;font-weight:600;font-variant-numeric:tabular-nums;min-width:0',
      );
      const bar = document.createElement('span');
      const colour = fraction > 0.6 ? '--success' : fraction > 0.3 ? '--accent' : '--danger';
      bar.style.cssText = `flex:none;width:48px;height:10px;border:1px solid var(--line-strong);background:linear-gradient(90deg,var(${colour}) ${fraction * 100}%,transparent 0)`;
      const text = document.createElement('span');
      text.style.cssText = `${line};font-size:12px`;
      text.textContent = `${hud.healthText} · ${hud.weapon}`;
      top.append(bar, text);
      const rest = row(`${line};font-size:12px;color:var(--text-muted)`);
      rest.textContent = `${place} · Exp ${hud.exp} · A: ${hud.armor}`;
      if (chips.length) {
        const list = row('display:flex;flex-wrap:wrap;gap:3px 6px;font-size:11px;line-height:1.4');
        for (const chip of chips) {
          const element = document.createElement('span');
          element.style.cssText = `padding:0 6px;border:1px solid ${chip.strong ? 'var(--danger)' : 'var(--line-strong)'};color:${chip.strong ? 'var(--danger)' : (chip.color ?? 'var(--text)')}`;
          element.textContent = chip.text;
          list.append(element);
        }
      }
      for (const message of [...messages, ...(prompt && !messages.includes(prompt) ? [prompt] : [])].slice(
        -2,
      ))
        row(
          'overflow-wrap:anywhere;font:12px/16px var(--font-mono,ui-monospace,monospace);color:var(--text-muted);min-height:16px',
        ).textContent = message;
      this.#band.setAttribute(
        'aria-label',
        `${[text.textContent, rest.textContent, ...chips.map((chip) => chip.text)].join('. ')}. ${messages.join(' ')}. Open the message log`,
      );
    }
    return this.#band.getBoundingClientRect().height;
  }

  /**
   * A tap: on DRL's own menus a click at that cell (its console has the
   * mouse code, only no mouse), on a text or [more] the way on; outside a
   * box over the map, Escape.
   */
  #tap(clientX: number, clientY: number): void {
    const hit = this.#renderer?.hitTest(clientX, clientY);
    if (hit?.kind === 'dismiss') this.#send([27]);
    else if (this.#context === 'pager') this.#send([13]);
    else if (hit?.kind === 'cell' && ['menu', 'title', 'read'].includes(this.#context ?? ''))
      this.#post({ type: 'click', x: hit.x, y: hit.y });
  }

  /** Long press on the map: DRL's look mode. */
  #longPress(clientX: number, clientY: number): void {
    const hit = this.#renderer?.hitTest(clientX, clientY);
    if (hit?.kind === 'cell' && hit.view === 'map' && this.#context === 'map')
      this.#send(['l'.charCodeAt(0)]);
  }

  #panBy(dx: number, dy: number): void {
    if (!this.#presentation?.compact) return;
    this.#pan = { x: this.#pan.x + dx, y: this.#pan.y + dy };
    this.#layout();
  }

  #zoomBy(scale: number): void {
    if (!this.#presentation?.compact) return;
    this.#mapCellCss = Math.max(12, Math.min(48, this.#mapCellCss * scale));
    this.#host?.emit({ type: 'setting-changed', key: 'mapCellCss', value: Math.round(this.#mapCellCss) });
    this.#layout();
  }
}

export function createAdapter(): GameAdapter & { readonly debug: DrlDebugState } {
  return new DrlAdapter();
}

const module: GameModule = { createAdapter };
export default module;
