// SPDX-License-Identifier: GPL-2.0-only
/**
 * Rogue Archive adapter for Sil-Q.
 *
 * Sil-Q runs in a Web Worker with our display module (port/main-web.c), which
 * sends its 80x24 character screen on each refresh. The screen is drawn with
 * the shared terminal renderer (@rogue-archive/term-view): whole on desktop;
 * on phones the map is cropped, zoomed and follows the player, text drawn over
 * the map is lifted into a large sheet, and the status line becomes a band.
 */
import {
  GAME_API_VERSION,
  SHELL_COMMAND,
  waitUntil,
  type GameAdapter,
  type GameExitPrompt,
  type GameHost,
  type GameInput,
  type GameModule,
  type InitializeOptions,
  type LogEntry,
  type Presentation,
  type GameSettingDescriptor,
  type RuntimeFile,
  type SaveFile,
} from '@rogue-archive/game-api';
import {
  TermRenderer,
  attachGestures,
  fitCell,
  fittedView,
  followView,
  rowText,
  usedRect,
  type Grid,
  type Rect,
  type View,
} from '@rogue-archive/term-view';
import {
  SIL_COMMANDS,
  SIL_TOUCH_LAYOUT,
  controlsFor,
  CHOOSE,
  OIL,
  KEYMAP_BYPASS,
  LOAD,
  SONG_NAMES,
  findCommand,
  isMapCommand,
  keyToSil,
  stepsTo,
  type SilContext,
} from './input.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import {
  COL_MAP,
  birthStep,
  currentColumn,
  detectContext,
  itemPrompt,
  mapOverlay,
  mapRect,
  parseState,
  playerCell,
  screenChoices,
  songPrompt,
  tombstoneName,
  statusTags,
  type SilState,
  type StatusTone,
} from './state.ts';

/** The shell's tools row over the top of an upright phone (CSS px). */
const TOOLS_ROW_HEIGHT = 50;

export const GAME_ID = 'sil-q';
const FLUSH_TIMEOUT_MS = 8000;
const BUSY_DELAY_MS = 350;
/** Where main.c's "Open saved character" name prompt starts (Term_gotoxy(50, 21)). */
const LOAD_PROMPT_X = 50;
const DEFAULT_MAP_CELL_CSS = 20;

export interface SilDebugState {
  context: SilContext | null;
  inDungeon: boolean;
  state: SilState | null;
  screenText(): string;
  rowText(y: number): string;
  views(): string[];
  cellToClient(x: number, y: number): { x: number; y: number } | null;
  /** The game's cursor (look/target mode places it on the cell described), if shown. */
  cursor(): { x: number; y: number } | null;
}

function findFile(files: RuntimeFile[], path: string): RuntimeFile {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`Runtime manifest is missing ${path}`);
  return file;
}

/** MicroChasm's tile sheet: 16×16 tiles, row `attr & 0x3F`, column `char & 0x3F`. */
const TILE = 16;
/** The tiles' background, the colour Sil's X11 and Windows builds treat as transparent (pixel 0,0). */
const TILE_BLANK = 'rgb(20,20,20)';

async function verifiedImage(url: string, file: RuntimeFile): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download ${file.path} (HTTP ${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== file.sha256) throw new Error(`${file.path} failed its integrity check.`);
  return createImageBitmap(new Blob([bytes], { type: 'image/png' }));
}

type Display = 'text' | 'tiles';

class SilAdapter implements GameAdapter {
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
  readonly commands = SIL_COMMANDS;
  readonly touchLayout = SIL_TOUCH_LAYOUT;
  readonly settings: GameSettingDescriptor[] = [
    {
      key: 'display',
      label: 'Display',
      description:
        "Text is Sil's classic ASCII screen. Tiles draws the map with Sil-Q's own tiles by MicroChasm, as the desktop game does by default; the sidebar, messages and menus stay text. Takes effect the next time the game starts.",
      options: [
        { value: 'text', label: 'Text (classic ASCII)' },
        { value: 'tiles', label: 'Tiles by MicroChasm' },
      ],
      default: 'text',
      appliesOn: 'next-launch',
    },
  ];
  readonly resumeHint =
    'Sil-Q saves when you change level and with Ctrl-S. Your character loads when you start the game.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #renderer: TermRenderer | null = null;
  #mount: HTMLElement | null = null;
  #grid: Grid | null = null;
  #state: SilState | null = null;
  /** Times the game has stopped to wait for a key: grows with each key it has acted on. */
  #waits = 0;
  #palette: string[] = [];
  #context: SilContext | null = null;
  #layoutSignature = '';
  #busyTimer: ReturnType<typeof setTimeout> | undefined;
  #presentation: Presentation | null = null;
  #band: HTMLDivElement | null = null;
  #mapCellCss = DEFAULT_MAP_CELL_CSS;
  /** The Display setting when the game started (it applies from the start). */
  #display: Display = 'text';
  #runtimeFiles: RuntimeFile[] = [];
  #runtimeBaseUrl = '';
  #sheet: ImageBitmap | null = null;
  #tileImages = new Map<string, CanvasImageSource>();
  /** Tiles mode: the terrain under each tile cell (attr, char), from the latest frame. */
  #terrain: Uint8Array | null = null;
  #pan = { x: 0, y: 0 };
  #lastPlayer: { x: number; y: number } | null = null;
  #run = false;
  #started = false;
  #exited = false;
  #requestId = 0;
  #pending = new Map<number, (message: FromWorker) => void>();
  #logId = 0;
  #log: LogEntry[] = [];
  #saves: string[] = [];
  /** Saved characters that died (their savefiles start a new character), as Settings keep them. */
  #dead = new Set<string>();
  /** The saved character being opened, until the map shows. */
  #opening: string | null = null;
  #cleanup: (() => void)[] = [];
  readonly debug: SilDebugState;

  constructor() {
    const row = (y: number) => (this.#grid ? rowText(this.#grid, y) : '');
    this.debug = {
      context: null,
      inDungeon: false,
      state: null,
      rowText: row,
      screenText: () =>
        this.#grid ? Array.from({ length: this.#grid.rows }, (_, y) => row(y)).join('\n') : '',
      views: () => this.#renderer?.views.map((view) => view.name) ?? [],
      cellToClient: (x, y) => this.#renderer?.cellToClient(x, y) ?? null,
      cursor: () => {
        const cursor = this.#grid?.cursor;
        return cursor?.visible ? { x: cursor.x, y: cursor.y } : null;
      },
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
    this.#dead = new Set(
      String(options.settings.deadCharacters ?? '')
        .split(',')
        .filter(Boolean),
    );
    this.#runtimeFiles = runtime.files;
    this.#runtimeBaseUrl = runtimeBaseUrl;

    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'sil-q' });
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
      glue: verified('sil.mjs'),
      wasm: verified('sil.wasm'),
      data: verified('sil-data.data'),
    });
    await ready;
    if (signal.aborted) return;

    const renderer = new TermRenderer(options.mount, {
      tile: (code, x, y) => this.#tileAt(code, x, y),
    });
    renderer.canvas.classList.add('sil-canvas');
    renderer.canvas.setAttribute('role', 'img');
    renderer.canvas.setAttribute('aria-label', 'Sil-Q game screen');
    renderer.onResize = () => this.#layout();
    this.#renderer = renderer;
    if (this.#palette.length) renderer.setPalette(this.#palette);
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
    // Upstream main.c's "gcu" entry is our display module (see port/main-web.c).
    // Tiles: the sheet first (if it can't be loaded, the game starts in text).
    if (this.#display === 'tiles') await this.#loadTiles();
    this.#post({ type: 'start', args: this.#sheet ? ['-mgcu', '--', '-g'] : ['-mgcu'] });
    this.#renderer?.canvas.focus({ preventScroll: true });
  }

  sendInput(input: GameInput): void {
    if (input.type === 'key') {
      const keys = keyToSil(input);
      if (keys) this.#send(keys);
      return;
    }
    if (input.type === 'text') {
      this.#send(
        [...input.text].map((char) => (char === '\n' ? 13 : char.charCodeAt(0))).filter((code) => code < 128),
      );
      return;
    }
    if (input.type !== 'command') return;
    if (input.commandId.startsWith(LOAD)) {
      // From the main menu, choose "Open saved character" first. At its name
      // prompt, clear whatever was typed (the default "<name>" goes on the first key).
      const fromMenu = this.#context === 'title';
      const typed = !fromMenu && this.#grid?.cursor ? Math.max(0, this.#grid.cursor.x - LOAD_PROMPT_X) : 0;
      const name = input.commandId.slice(LOAD.length);
      this.#opening = name;
      this.#send([
        ...(fromMenu ? ['c'.charCodeAt(0)] : []),
        ...Array<number>(typed).fill(8),
        ...[...name].map((char) => char.charCodeAt(0)),
        13,
      ]);
      return;
    }
    if (input.commandId.startsWith(CHOOSE)) {
      this.#send([input.commandId.charCodeAt(CHOOSE.length)]);
      return;
    }
    // A flask of oil: throw (`t`) and answer "Throw which item?" with its letter.
    if (input.commandId.startsWith(OIL)) {
      const letter = input.commandId.charCodeAt(OIL.length);
      if (this.#context === 'map' && letter >= 97)
        this.#send([...this.#commandKeys(['t'.charCodeAt(0)]), letter]);
      return;
    }
    if (input.commandId === 'run') {
      this.#run = !this.#run;
      this.#publishContext(true);
      return;
    }
    const command = findCommand(input.commandId);
    if (!command) return;
    if (this.#run && command.id.startsWith('move-')) {
      this.#run = false;
      this.#send(['.'.charCodeAt(0), ...command.keys]);
      this.#publishContext(true);
      return;
    }
    this.#send(isMapCommand(command) ? this.#commandKeys(command.keys) : command.keys);
  }

  /**
   * A command typed at Sil's command prompt. With another keyset than the
   * original (the hjkl_movement or angband_keyset option), the key goes after
   * Sil's keymap bypass, so it means the underlying command the button names.
   */
  #commandKeys(keys: number[]): number[] {
    return this.#context === 'map' && (this.#state?.keyset ?? 0) !== 0 ? [KEYMAP_BYPASS, ...keys] : keys;
  }

  #send(keys: number[]): void {
    if (keys.length) this.#post({ type: 'keys', keys });
  }

  exitPrompt(): GameExitPrompt | null {
    if (this.#exited || !this.#state?.inDungeon || this.#context === 'title' || this.#context === 'load')
      return null;
    return {
      message:
        'Sil-Q saves when you take the stairs. Save and leave keeps everything up to now; leaving without saving goes back to your last save.',
      options: [
        { id: 'save', label: 'Save and leave', primary: true },
        { id: 'leave', label: 'Leave without saving', destructive: true },
      ],
    };
  }

  /**
   * Closes whatever is open, one Escape (or Space, at a -more-) at a time, until
   * Sil waits for a map command. Each key waits for Sil's answer to the last
   * one: at the map, one Escape too many opens the main menu.
   */
  async #toMap(): Promise<boolean> {
    for (let i = 0; i < 40; i++) {
      if (this.#state?.waiting && this.#state.command) return true;
      const before = this.#waits;
      this.#send([this.#context === 'more' ? 32 : 27]);
      await waitUntil(() => this.#waits !== before, 3000, 'Closing a menu').catch(() => {});
    }
    return false;
  }

  /** Save and leave: Sil's own save (Ctrl+S), from the map, then wait for "Saving game... done.". */
  async exitWith(optionId: string): Promise<void> {
    if (optionId !== 'save') return;
    if (!(await this.#toMap())) throw new Error('Sil-Q is not ready for a command.');
    const top = () => this.debug.rowText(0);
    this.#send(this.#commandKeys([19]));
    await waitUntil(
      () => {
        const line = top();
        if (/cannot save games during the tutorial/.test(line))
          throw new Error('Sil-Q does not save during the tutorial.');
        if (/Saving game\.\.\. failed/.test(line)) throw new Error('Sil-Q could not save.');
        return /Saving game\.\.\. done/.test(line);
      },
      15_000,
      'Saving',
    );
  }

  async persist(): Promise<void> {
    if (!this.#worker || this.#exited) return;
    const reply = await this.#request<'flushed'>((id) => ({ type: 'flush', id }), FLUSH_TIMEOUT_MS);
    if (reply.error) throw new Error(reply.error);
  }

  setVisible(visible: boolean): void {
    if (!visible)
      void this.persist().catch((error: unknown) => this.#host?.logger.warn('persist failed', error));
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#layout();
  }

  applySetting(): void {}

  async exportSaves(): Promise<SaveFile[]> {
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
        this.#terrain = message.terrain ?? null;
        this.#state = parseState(message.state);
        if (this.#state.waiting) this.#waits++;
        this.debug.state = this.#state;
        this.debug.inDungeon = this.#state.inDungeon;
        const player = playerCell(this.#state);
        if (player?.x !== this.#lastPlayer?.x || player?.y !== this.#lastPlayer?.y)
          this.#pan = { x: 0, y: 0 };
        this.#lastPlayer = player;
        this.#renderer?.setGrid(grid);
        this.#publishContext();
        this.#layout();
        break;
      }
      case 'palette': {
        const colors: string[] = [];
        for (let i = 0; i < 256; i++) {
          const [r, g, b] = [message.table[i * 4 + 1]!, message.table[i * 4 + 2]!, message.table[i * 4 + 3]!];
          colors.push(`rgb(${r},${g},${b})`);
        }
        this.#palette = colors;
        this.#renderer?.setPalette(colors);
        break;
      }
      case 'message': {
        // Sil's log has blank lines and a "====" rule between games; the
        // shell's log is per session, so they are left out.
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
        this.#saves = message.names;
        if (this.#context === 'load') this.#publishContext(true);
        break;
      case 'ready':
        break;
    }
  }

  #publishContext(force = false): void {
    const grid = this.#grid;
    const state = this.#state;
    if (!grid || !state) return;
    const context = detectContext(grid, state);
    clearTimeout(this.#busyTimer);
    if (context === 'busy' && !force) {
      this.#busyTimer = setTimeout(() => this.#emitContext('busy'), BUSY_DELAY_MS);
      return;
    }
    this.#emitContext(context);
  }

  #emitContext(context: SilContext): void {
    this.#context = context;
    this.debug.context = context;
    const state = this.#state;
    const grid = this.#grid;
    // Remember who died (the savefile now starts a new character), and who came back.
    const died = grid && context === 'death' ? tombstoneName(grid) : null;
    if (died && !this.#dead.has(died)) this.#setDead(died, true);
    if (context === 'map' && this.#opening) {
      if (this.#dead.has(this.#opening)) this.#setDead(this.#opening, false);
      this.#opening = null;
    }
    // Lettered choices: on title and creation screens anywhere, in menus within the list.
    const overlay =
      grid && state && (context === 'menu' || context === 'item') ? mapOverlay(grid, state) : null;
    let choices =
      grid && (context === 'title' || context === 'death' || context === 'menu' || context === 'item')
        ? screenChoices(grid, overlay ?? undefined)
        : [];
    // Creation menus keep earlier steps' choices on screen (the race beside the houses).
    const birth = grid && context === 'title' ? birthStep(grid) : null;
    if (birth === 'menu') choices = currentColumn(screenChoices(grid!, undefined, true));
    else if (birth) choices = [];
    const top = grid ? rowText(grid, 0) : '';
    const item = grid && context === 'item' ? itemPrompt(top) : null;
    // The song prompt names only letters: the songs' names are Sil's.
    const songs = context === 'song' ? songPrompt(top) : null;
    if (songs)
      choices = [
        ...songs.songs.map((key) => ({ key, label: SONG_NAMES[key.charCodeAt(0) - 97] ?? key })),
        { key: 's', label: 'Stop singing' },
        ...(songs.exchange ? [{ key: 'x', label: 'Exchange themes' }] : []),
      ];
    // Before the list is shown, an item prompt only names its letters.
    if (item) {
      const named = new Map(choices.map((choice) => [choice.key, choice.label]));
      choices = item.letters.map((key) => ({ key, label: named.get(key) ?? '' }));
    }
    const layout = controlsFor(
      context,
      { ...state, hp: state?.hp ?? 0, maxHp: state?.maxHp ?? 0, run: this.#run, prompt: top, birth },
      choices,
      item,
      this.#saves,
      this.#dead,
    );
    const signature = JSON.stringify([context, layout]);
    if (signature === this.#layoutSignature) return;
    this.#layoutSignature = signature;
    this.#host?.emit({ type: 'touch-layout', layout, context });
    this.#host?.emit({
      type: 'input-context',
      context: { textEntry: context === 'text' || context === 'title' || context === 'load', mode: context },
    });
  }

  #setDead(name: string, dead: boolean): void {
    if (dead) this.#dead.add(name);
    else this.#dead.delete(name);
    this.#host?.emit({ type: 'setting-changed', key: 'deadCharacters', value: [...this.#dead].join(',') });
  }

  /** MicroChasm's tile sheet (tiles.png), downloaded and verified when tiles are chosen. */
  async #loadTiles(): Promise<void> {
    try {
      const file = findFile(this.#runtimeFiles, 'tiles.png');
      this.#sheet = await verifiedImage(new URL(file.path, this.#runtimeBaseUrl).href, file);
    } catch (error) {
      this.#sheet = null;
      this.#host?.logger.warn('Could not load the tiles; showing text', error);
    }
  }

  /** One tile of the sheet (row, column), cut out once; `fill` paints the tiles' background first. */
  #tileImage(row: number, col: number, fill = false): CanvasImageSource | null {
    const sheet = this.#sheet;
    if (!sheet) return null;
    const key = `${row},${col},${fill ? 1 : 0}`;
    let image = this.#tileImages.get(key);
    if (!image) {
      const canvas = new OffscreenCanvas(TILE, TILE);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      if (fill) {
        ctx.fillStyle = TILE_BLANK;
        ctx.fillRect(0, 0, TILE, TILE);
      }
      ctx.drawImage(sheet, col * TILE, row * TILE, TILE, TILE, 0, 0, TILE, TILE);
      image = canvas;
      this.#tileImages.set(key, image);
    }
    return image;
  }

  /**
   * A cell the game drew as a tile (attr and char with the high bit set), as
   * main-x11.c's Term_pict_x11 draws it: the tile alone, or, over terrain,
   * the terrain, the glow icon (a glowing weapon), the tile and the alert
   * icon (a monster that has noticed you), each through the others'
   * transparent pixels.
   */
  #tileAt(code: number, x: number, y: number): readonly CanvasImageSource[] | null {
    const grid = this.#grid;
    const state = this.#state;
    if (!grid || !state?.graphics || !this.#sheet || code < 0x80) return null;
    const at = (y * grid.cols + x) * 2;
    const attr = grid.cells[at + 1]!;
    if (attr < 0x80) return null;
    const row = attr & 0x3f;
    const col = code & 0x3f;
    const tc = this.#terrain?.[at] ?? 0;
    const ta = this.#terrain?.[at + 1] ?? 0;
    const layered = ta >= 0x80 && tc >= 0x80 && ((ta & 0x3f) !== row || (tc & 0x3f) !== col);
    if (!layered) {
      const image = this.#tileImage(row, col, true);
      return image ? [image] : null;
    }
    const layers = [this.#tileImage(ta & 0x3f, tc & 0x3f, true)];
    if (attr & 0x40) layers.push(this.#tileImage(state.iconGlow.attr & 0x3f, state.iconGlow.char & 0x3f));
    layers.push(this.#tileImage(row, col));
    if (code & 0x40) layers.push(this.#tileImage(state.iconAlert.attr & 0x3f, state.iconAlert.char & 0x3f));
    return layers.filter((image): image is CanvasImageSource => !!image);
  }

  /** The map is drawn in square tile cells: in tiles mode, with tiles on screen (not a full-screen text page). */
  #tiled(): boolean {
    const grid = this.#grid;
    if (!grid || !this.#sheet || !this.#state?.graphics || !this.#state.inDungeon) return false;
    for (let i = 1; i < grid.cells.length; i += 2) if (grid.cells[i]! >= 0x80) return true;
    return false;
  }

  /** Text drawn over the map (a menu, a list), lifted into a sheet over the dimmed map. */
  #sheetOver(map: View, area: Rect, grid: Grid, dpr: number, views: View[]): void {
    const overlay = this.#state ? mapOverlay(grid, this.#state) : null;
    if (!overlay || this.#context === 'map') return;
    const margin = Math.round(8 * dpr);
    map.dim = 0.62;
    const left = Math.max(0, overlay.x - 1);
    const src = {
      x: left,
      y: overlay.y,
      width: Math.min(grid.cols, overlay.x + overlay.width + 1) - left,
      height: overlay.height,
    };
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

  /** Views for the current presentation and screen. */
  #layout(): void {
    const renderer = this.#renderer;
    const grid = this.#grid;
    if (!renderer || !grid) return;
    const { width, height } = renderer.size;
    const dpr = renderer.dpr;
    const whole: Rect = { x: 0, y: 0, width: grid.cols, height: grid.rows };
    const presentation = this.#presentation;
    // A page (the character sheet, abilities, smithing, options) hides the map
    // and the sidebar: it is shown whole, not cropped to the map.
    const page = !!this.#state?.page && this.#context !== 'map';
    const tiled = !page && this.#tiled();
    if (!presentation?.compact) {
      this.#setBand(null);
      if (!tiled) {
        renderer.setViews([fittedView('screen', whole, { x: 0, y: 0, width, height })]);
        return;
      }
      // Tiles: the message line, sidebar and status line as text; the map between them in square cells.
      const text = fitCell(whole, width, height);
      const side = COL_MAP * text.cellWidth;
      const map = fittedView(
        'map',
        mapRect(grid),
        { x: side, y: text.cellHeight, width: width - side, height: height - 2 * text.cellHeight },
        Infinity,
        {},
        1,
      );
      const views: View[] = [
        fittedView(
          'top',
          { x: 0, y: 0, width: grid.cols, height: 1 },
          { x: 0, y: 0, width, height: text.cellHeight },
        ),
        fittedView(
          'side',
          { x: 0, y: 1, width: COL_MAP, height: grid.rows - 2 },
          { x: 0, y: text.cellHeight, width: side, height: (grid.rows - 2) * text.cellHeight },
        ),
        map,
        fittedView(
          'bottom',
          { x: 0, y: grid.rows - 1, width: grid.cols, height: 1 },
          { x: 0, y: height - text.cellHeight, width, height: text.cellHeight },
        ),
      ];
      this.#sheetOver(map, { x: 0, y: 0, width, height }, grid, dpr, views);
      renderer.setViews(views);
      return;
    }
    const state = this.#state;
    const insets = presentation.insets;
    const bandHeight = this.#setBand(state?.inDungeon && !page ? state : null);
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
    // Full-screen text (title, character creation, the tombstone): the part
    // of the screen in use, fitted; its choices are also large buttons in the dock.
    if (!state?.inDungeon || this.#context === 'title' || page) {
      renderer.setViews([fittedView('screen', usedRect(grid), area)]);
      return;
    }
    const map = followView(
      'map',
      mapRect(grid),
      area,
      this.#mapCellCss * dpr,
      playerCell(state),
      this.#pan,
      tiled ? 1 : undefined,
    );
    const views: View[] = [map];
    this.#sheetOver(map, area, grid, dpr, views);
    renderer.setViews(views);
  }

  /** Phones: the status band (health, voice, depth and Sil's message line); returns its height in CSS px. */
  #setBand(state: SilState | null): number {
    const mount = this.#mount;
    if (!state || !mount) {
      this.#band?.remove();
      this.#band = null;
      return 0;
    }
    if (!this.#band) {
      const band = document.createElement('div');
      band.className = 'sil-band';
      band.style.cssText =
        'position:absolute;top:0;left:0;right:0;z-index:1;box-sizing:border-box;padding:6px 10px;display:grid;gap:4px;background:rgba(10,9,7,.94);border-bottom:1px solid rgba(236,227,207,.12);color:#ece3cf;font:13px/1.3 var(--font-body,system-ui,sans-serif);cursor:pointer';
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
    this.#band.style.paddingTop = toolsAbove ? 'max(50px, env(safe-area-inset-top))' : '';
    this.#band.style.paddingRight = toolsAbove ? '10px' : `${reserve + 10}px`;
    const message = this.#grid ? rowText(this.#grid, 0).trim() : '';
    const hpFraction = state.maxHp > 0 ? Math.max(0, Math.min(1, state.hp / state.maxHp)) : 1;
    const status = `${state.hp}/${state.maxHp} health · ${state.voice}/${state.maxVoice} voice · ${state.depth * 50} ft`;
    // Stealth mode, songs, hunger and conditions (Sil's sidebar and status line, hidden on phones).
    const tags = statusTags(state);
    const signature = `${status}|${message}|${tags.map((tag) => `${tag.tone}:${tag.text}`).join(',')}`;
    if (this.#band.dataset.signature !== signature) {
      this.#band.dataset.signature = signature;
      this.#band.replaceChildren();
      const top = document.createElement('div');
      top.style.cssText =
        'display:flex;align-items:center;gap:8px;font-weight:600;font-variant-numeric:tabular-nums';
      const bar = document.createElement('span');
      bar.style.cssText = `flex:none;width:64px;height:10px;border-radius:999px;background:linear-gradient(90deg,hsl(${Math.round(hpFraction * 110)} 62% 48%) ${hpFraction * 100}%,rgba(255,255,255,.1) 0)`;
      const text = document.createElement('span');
      text.textContent = status;
      top.append(bar, text);
      const line = document.createElement('div');
      line.style.cssText =
        'font:12px/16px ui-monospace,Menlo,Consolas,monospace;color:#babdb6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:16px';
      line.textContent = message;
      this.#band.append(top);
      if (tags.length) {
        const row = document.createElement('div');
        row.className = 'sil-band__status';
        row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px 10px;font-size:12px;font-weight:600';
        for (const tag of tags) {
          const chip = document.createElement('span');
          chip.textContent = tag.text;
          chip.style.color = TONE_COLORS[tag.tone];
          row.append(chip);
        }
        this.#band.append(row);
      }
      this.#band.append(line);
      const conditions = tags.length ? ` ${tags.map((tag) => tag.text).join(', ')}.` : '';
      this.#band.setAttribute('aria-label', `${status}.${conditions} ${message}. Open the message log`);
    }
    return this.#band.getBoundingClientRect().height;
  }

  /** A tap on a lettered row of a sheet chooses it ("a) ...", as Sil's lists show). */
  #tap(clientX: number, clientY: number): void {
    const renderer = this.#renderer;
    const grid = this.#grid;
    if (!renderer || !grid) return;
    const hit = renderer.hitTest(clientX, clientY);
    if (!hit) return;
    if (hit.kind === 'dismiss') {
      this.#send([27]);
      return;
    }
    const line = rowText(grid, hit.y);
    const choice = /([a-zA-Z])\)\s/.exec(line.slice(Math.max(0, hit.x - 40), hit.x + 2));
    const anywhere = /^\s*([a-zA-Z])\)\s/.exec(line.slice(COL_SAFE(hit.x, line)));
    const letter = choice?.[1] ?? anywhere?.[1];
    if (letter && (hit.view === 'sheet' || hit.view === 'screen')) this.#send([letter.charCodeAt(0)]);
  }

  /**
   * Long-press on the map looks at that cell: Sil's look command, 'p' (back to
   * the player, in free-cursor mode), then one step per cell to the one pressed.
   * The description shows in the targeting prompt, as when looking by keyboard.
   */
  #longPress(clientX: number, clientY: number): void {
    const hit = this.#renderer?.hitTest(clientX, clientY);
    const player = this.#state ? playerCell(this.#state) : null;
    if (hit?.kind !== 'cell' || hit.view !== 'map' || !player || this.#context !== 'map') return;
    const look = findCommand('look')!;
    this.#send([
      ...this.#commandKeys(look.keys),
      'p'.charCodeAt(0),
      ...stepsTo(hit.x - player.x, hit.y - player.y),
    ]);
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

const TONE_COLORS: Record<StatusTone, string> = {
  good: '#8ae234',
  info: '#8cc8ff',
  warn: '#fcaf3e',
  bad: '#ff6b5e',
};

/** Where to look for a row's "x) " label: from the start of the text block the tap is in. */
function COL_SAFE(x: number, line: string): number {
  let start = x;
  while (start > 0 && !(line[start - 1] === ' ' && line[start - 2] === ' ')) start--;
  return start;
}

export function createAdapter(): GameAdapter & { readonly debug: SilDebugState } {
  return new SilAdapter();
}

const module: GameModule = { createAdapter };
export default module;
