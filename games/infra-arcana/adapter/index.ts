// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Rogue Archive adapter for Infra Arcana.
 *
 * The game runs in a Web Worker without a window of its own (port/io.cpp):
 * each frame is the list of what it drew, and with it comes what it shows and
 * asks (port/ask.cpp). On a desktop the frame is painted as the game drew it.
 * On a phone the map fills the screen, the side panel and the messages are a
 * band over it (hud.ts), and the game's menus, questions and texts are the
 * site's dialogs (ask.ts).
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
  type Presentation,
  type RuntimeFile,
  type SaveFile,
} from '@rogue-archive/game-api';
import {
  attachGestures,
  fitCell,
  fittedView,
  followView,
  type Rect,
  type View,
} from '@rogue-archive/term-view';
import {
  askSheet,
  parseAsk,
  plain,
  stepEvents,
  type Ask,
  type Page,
  type Reaction,
  type Sheet,
  type Step,
} from './ask.ts';
import { Camera } from './camera.ts';
import { Frame } from './frame.ts';
import { History } from './history.ts';
import { Hud } from './hud.ts';
import {
  CHOOSE,
  COMMANDS,
  EVENT,
  SDLK,
  TOUCH_LAYOUT,
  cmdEvent,
  contextOf,
  controlsFor,
  directionId,
  findCommand,
  keyEvent,
  keyToEvent,
  markEvent,
  pickEvent,
  textToEvents,
  type EngineEvent,
  type IaContext,
} from './input.ts';
import { INFO, type FromWorker, type ToWorker } from './protocol.ts';
import { Renderer } from './renderer.ts';
import { TILE, loadTiles, type Tiles } from './tiles.ts';

export const GAME_ID = 'infra-arcana';

const REPLY_TIMEOUT_MS = 10_000;
/** A dialog and its buttons stay while the game works on an answer, up to this long. */
const BUSY_DELAY_MS = 350;
const NOTICE_MS = 10_000;
const DEFAULT_MAP_CELL_CSS = 22;
/** The shell's tools over the top of an upright phone (CSS px). */
const TOOLS_ROW_HEIGHT = 50;
/** The text screen on phones, where dialogs replace most of it. */
const COMPACT_SCREEN = { cols: 80, rows: 36 };
/** Upstream's characters are twice as high as they are wide. */
const TEXT_RATIO = 0.5;

/** Names to offer, of the game's time: any other can be typed. */
const NAMES = [
  'Ada Marsh',
  'Agnes Holt',
  'Arthur Crane',
  'Clara Whitlock',
  'Edmund Pryce',
  'Eliza Thorne',
  'Harold Finch',
  'Ivy Calloway',
  'Jonas Webb',
  'Mabel Ashby',
  'Silas Greer',
  'Walter Quill',
];

export interface InfraArcanaDebugState {
  context: IaContext | null;
  /** What the game shows and asks (ask.ts), as of its last wait. */
  ask: Ask | null;
  inGame: boolean;
  /** Grows each time the game stops to wait for the player. */
  waits: number;
  /** The level in progress is not being stored, and why. */
  problem: string | null;
  /** The map is drawn with tiles. */
  tiled: boolean;
  screenText(): string;
  rowText(y: number): string;
  /** The character the game draws on a square of the map. */
  squareAt(x: number, y: number): string;
  /** Where a map square is on the page, if it is shown. */
  squareToClient(x: number, y: number): { x: number; y: number } | null;
  /** Where a character of the text screen is on the page, if it is shown. */
  cellToClient(x: number, y: number): { x: number; y: number } | null;
}

function findFile(files: readonly RuntimeFile[], path: string): RuntimeFile {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`Runtime manifest is missing ${path}`);
  return file;
}

/** Commands that act on the map, and may be given ahead while the game animates. */
const isMapCommand = (event: EngineEvent): boolean => event[0] === EVENT.cmd;

class InfraArcanaAdapter implements GameAdapter {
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
  readonly commands = COMMANDS;
  readonly touchLayout = TOUCH_LAYOUT;
  readonly settings: readonly GameSettingDescriptor[] = [
    {
      key: 'display',
      label: 'Display',
      description:
        "Text draws the map with letters and signs. Tiles draws it with the game's own pictures, by Christopher Barrett (Oryx Design Lab) and others.",
      options: [
        { value: 'text', label: 'Text' },
        { value: 'tiles', label: 'Tiles' },
      ],
      default: 'text',
      appliesOn: 'immediately',
    },
    SHEET_SETTING,
  ];
  readonly resumeHint =
    'The game is kept as you play, wherever you are, and goes on from there next time. Infra Arcana’s own save, made on the stairs, is kept as well.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #renderer: Renderer | null = null;
  #hud: Hud | null = null;
  #mount: HTMLElement | null = null;
  readonly #cleanup: (() => void)[] = [];

  #frame: Frame | null = null;
  /** The last frame with the map in it: what stands behind a dialog. */
  #mapFrame: Frame | null = null;
  /** What the game said last, waiting or not. */
  #ask: Ask | null = null;
  #wait = -1;
  #inProgress = false;
  readonly #history = new History();
  /** Input still to be given, screen by screen. */
  #plan: Step[] = [];

  #menus: unknown = SHEET_SETTING.default;
  #display: unknown = 'text';
  /** Downloads the tiles, once they are wanted for the first time. */
  #loadTiles: (() => Promise<void>) | null = null;
  #tiles: Tiles | null = null;
  #presentation: Presentation | null = null;
  #sheet: Sheet | null = null;
  #sheetKey = '';
  #sheetNr = 0;
  #sheetSignature = '';
  #page: Page | null = null;
  /** Taps on spells show what they do. */
  #reading = false;
  readonly #names = [...NAMES].sort(() => Math.random() - 0.5).slice(0, 4);

  #context: IaContext | null = null;
  #layoutSignature = '';
  #busyTimer: ReturnType<typeof setTimeout> | undefined;
  #run = false;

  readonly #camera = new Camera();
  #mapCellCss = DEFAULT_MAP_CELL_CSS;
  #pan = { x: 0, y: 0 };
  /** The map square in the middle of a phone's screen; `marked`: where a marker went. */
  #focus: readonly [number, number] = [0, 0];
  #marked = false;
  #pageZoom = 1;
  #pagePan = { x: 0, y: 0 };
  #screenSize = '';

  #started = false;
  #over = false;
  #requestId = 0;
  readonly #pending = new Map<number, (message: FromWorker) => void>();
  #shutdownPromise: Promise<void> | null = null;

  readonly debug: InfraArcanaDebugState = {
    context: null,
    ask: null,
    inGame: false,
    waits: 0,
    problem: null,
    tiled: false,
    screenText: () => this.#frame?.textRows().join('\n') ?? '',
    rowText: (y) => this.#frame?.textRows()[y] ?? '',
    squareAt: (x, y) => this.#frame?.squareAt(x, y) ?? '',
    squareToClient: (x, y) => this.#renderer?.toClient('map', x, y) ?? null,
    cellToClient: (x, y) => this.#renderer?.toClient('screen', x, y) ?? null,
  };

  async initialize(host: GameHost, options: InitializeOptions): Promise<void> {
    this.#host = host;
    this.#mount = options.mount;
    const { runtime, runtimeBaseUrl, signal, settings } = options;
    this.#menus = settings[SHEET_SETTING.key];
    this.#display = settings.display;
    const stored = Number(settings.mapCellCss);
    if (Number.isFinite(stored) && stored > 0) this.#mapCellCss = stored;

    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'infra-arcana',
    });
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
        const text = event.message || 'The game worker failed to start.';
        if (this.#started) host.emit({ type: 'error', error: { kind: 'crash', message: text } });
        else reject(Object.assign(new Error(text), { kind: 'crash' }));
      };
    });
    signal.addEventListener('abort', () => void this.shutdown(), { once: true });
    const verified = (path: string) => {
      const file = findFile(runtime.files, path);
      return { url: new URL(file.path, runtimeBaseUrl).href, file };
    };
    this.#post({
      type: 'init',
      buildId: runtime.buildId,
      glue: verified('infra-arcana.mjs'),
      wasm: verified('infra-arcana.wasm'),
      data: verified('ia-data.data'),
    });
    await ready;
    if (signal.aborted) return;

    const renderer = new Renderer(options.mount);
    const { canvas } = renderer;
    canvas.classList.add('infra-arcana-canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Infra Arcana game screen');
    renderer.onResize = () => this.#layout();
    this.#renderer = renderer;
    this.#hud = new Hud(options.mount, () =>
      host.emit({ type: 'shell-command', command: SHELL_COMMAND.log }),
    );
    const contextMenu = (event: MouseEvent) => {
      event.preventDefault();
      // Chrome on Android sends this for a long press too, which is taken as one below.
      if ((event as PointerEvent).pointerType !== 'touch') this.#describe(event.clientX, event.clientY);
    };
    canvas.addEventListener('contextmenu', contextMenu);
    this.#cleanup.push(
      () => canvas.removeEventListener('contextmenu', contextMenu),
      attachGestures(canvas, {
        tap: (x, y, event) => {
          if (event.button !== 2) this.#tap(x, y);
        },
        longPress: (x, y) => this.#describe(x, y),
        pan: (dx, dy) => this.#panBy(dx, dy),
        pinch: (scale) => this.#zoomBy(scale),
      }),
    );
    this.#offerTiles(() => loadTiles(runtime.files, runtimeBaseUrl));
    if (this.#display === 'tiles') await this.#loadTiles?.();
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#sizeScreen();
    this.#post({ type: 'start' });
    this.#renderer?.canvas.focus({ preventScroll: true });
  }

  // -------------------------------------------------------------------------
  // Input

  sendInput(input: GameInput): void {
    switch (input.type) {
      case 'key':
        this.#key(input);
        break;
      case 'text':
        this.#send(textToEvents(input.text));
        break;
      case 'sheet': {
        // An answer to a dialog that is gone was meant for it.
        if (!this.#sheet || input.sheetId !== this.#sheet.sheet.id) return;
        const reaction = this.#sheet.answer(input.answer);
        if (reaction) this.#react(reaction);
        break;
      }
      case 'command':
        this.#command(input.commandId);
        break;
    }
  }

  #key(input: Extract<GameInput, { type: 'key' }>): void {
    const shown = this.#sheet;
    if (shown && this.#page) {
      // A page the dialog added: the game's list is not on show, so its keys mean nothing here.
      const action = shown.sheet.actions?.find((entry) => entry.key === input.key);
      const reaction = action && shown.answer({ type: 'action', id: action.id });
      if (reaction) this.#react(reaction);
      return;
    }
    const typing = this.#ask?.screen === 'name' || this.#ask?.screen === 'number';
    const event = keyToEvent(input, typing);
    if (!event) return;
    // While the game animates, Escape would wait and then open the game menu.
    if (event[1] === SDLK.ESCAPE && !this.#ask?.screen) return;
    this.#send([event], false);
  }

  #command(id: string): void {
    if (id.startsWith(CHOOSE)) {
      this.#send([keyEvent(id.slice(CHOOSE.length))]);
      return;
    }
    if (id === 'run') {
      this.#run = !this.#run;
      this.#publishControls();
      return;
    }
    if (id === 'next-target') {
      this.#nextTarget();
      return;
    }
    const isRunning = this.#run && id.startsWith('move-');
    const command = findCommand(isRunning ? id.replace('move-', 'run-') : id);
    if (!command) return;
    if (isRunning) {
      this.#run = false;
      this.#publishControls();
    }
    if (command.cmd) this.#send([cmdEvent(command.cmd)]);
    else if (command.keys[0]) this.#send([keyEvent(command.keys[0].key)]);
  }

  /**
   * Gives the game input. Commands and typed keys may be ahead of it; the
   * rest answers what is on the screen, and is dropped if that has changed.
   */
  #send(events: readonly EngineEvent[], answering = !events.every(isMapCommand)): void {
    this.#plan = [];
    this.#page = null;
    this.#reading = false;
    if (events.length === 0) return;
    this.#post({ type: 'events', events, ...(answering ? { wait: this.#wait } : {}) });
  }

  #react(reaction: Reaction): void {
    if ('page' in reaction) {
      const { page } = reaction;
      if (page && page.entry < 0) this.#reading = !this.#reading;
      this.#page = page && page.entry >= 0 ? page : null;
      this.#publishSheet();
      return;
    }
    const page = this.#page;
    this.#send([]);
    if (reaction.stay) this.#page = page;
    this.#plan = [...reaction.steps];
    this.#nextStep();
  }

  /** The next step of a plan, if the game waits where it belongs. */
  #nextStep(): boolean {
    const step = this.#plan.shift();
    const ask = this.#ask;
    if (!step || !ask?.screen) return false;
    const events = stepEvents(step, ask);
    if (!events) {
      this.#plan = [];
      return false;
    }
    this.#post({ type: 'events', events, wait: this.#wait });
    return true;
  }

  #nextTarget(): void {
    const { targets, mark } = this.#ask ?? {};
    if (!targets?.length) return;
    const at = targets.findIndex(([x, y]) => x === mark?.[0] && y === mark?.[1]);
    const [x, y] = targets[(at + 1) % targets.length]!;
    this.#send([markEvent(x, y)]);
  }

  #squareUnder(clientX: number, clientY: number): { x: number; y: number } | null {
    const hit = this.#renderer?.hitTest(clientX, clientY);
    return hit?.kind === 'cell' && hit.view === 'map' ? hit : null;
  }

  #tap(clientX: number, clientY: number): void {
    const ask = this.#ask;
    if (!ask?.screen) return;
    if (ask.query === 'more' || ask.query === 'key') {
      this.#command('continue');
      return;
    }
    const square = this.#squareUnder(clientX, clientY);
    if (!square) {
      this.#tapText(clientX, clientY);
      return;
    }
    const [dx, dy] = ask.at ? [square.x - ask.at[0], square.y - ask.at[1]] : [0, 0];
    const direction = directionId(dx, dy);
    if (ask.query === 'dir') {
      if (direction) this.#command(`move-${direction}`);
      else if (ask.center) this.#command('wait');
      return;
    }
    if (ask.query) return;
    if (ask.screen === 'marker') {
      if (ask.mark?.[0] !== square.x || ask.mark[1] !== square.y) {
        this.#send([markEvent(square.x, square.y)]);
      } else if (ask.kind !== 'look') {
        this.#command('confirm');
      } else {
        this.#command(ask.creature ? 'describe' : 'cancel');
      }
      return;
    }
    if (ask.screen !== 'map') return;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 1) this.#look(square, false);
    else if (direction) this.#command(`move-${direction}`);
    else if (ask.item) this.#command('get');
  }

  /** The game's own look command, with its marker on a square; `whole`: with the full description. */
  #look(square: { x: number; y: number }, whole: boolean): void {
    if (this.#ask?.query) return;
    const mark = markEvent(square.x, square.y);
    const steps: Step[] =
      this.#ask?.screen === 'marker'
        ? [{ events: [mark], on: 'marker' }]
        : [
            { events: [cmdEvent('look')], on: 'map' },
            { events: [mark], on: 'marker', kind: 'look' },
          ];
    if (whole) steps.push({ events: [keyEvent('v')], on: 'marker', kind: 'look' });
    this.#react({ steps });
  }

  #describe(clientX: number, clientY: number): void {
    const square = this.#squareUnder(clientX, clientY);
    if (square && (this.#ask?.screen === 'map' || this.#ask?.screen === 'marker')) this.#look(square, true);
  }

  /** A click on one of the game's own lists chooses the entry it is on. */
  #tapText(clientX: number, clientY: number): void {
    const ask = this.#ask;
    const hit = this.#renderer?.hitTest(clientX, clientY);
    if (!ask || hit?.kind !== 'cell' || hit.view !== 'screen') return;
    if (ask.screen === 'minimap' || ask.screen === 'note' || ask.screen === 'page') {
      this.#command('continue');
      return;
    }
    const row = this.debug.rowText(hit.y);
    if (ask.screen === 'main') {
      const key = /\((\w)\)/.exec(row)?.[1];
      if (key) this.#send([keyEvent(key.toLowerCase())]);
      return;
    }
    const index = (ask.items ?? []).findIndex(({ key, label, slot }) => {
      const name = label ?? slot;
      return !!key && !!name && row.includes(name.slice(0, 16));
    });
    if (index >= 0) this.#send([pickEvent(index)]);
  }

  // -------------------------------------------------------------------------
  // Leaving and saving

  exitPrompt(): GameExitPrompt | null {
    if (this.#over || !this.#inProgress) return null;
    return {
      message: this.debug.problem
        ? `This browser does not store the game (${this.debug.problem}). Leaving now loses what happened since it last did.`
        : 'The game goes on from exactly here next time.',
      saved: !this.debug.problem,
      options: [{ id: 'save', label: 'Save and leave', primary: true }],
    };
  }

  async exitWith(): Promise<void> {
    await this.persist();
  }

  async persist(): Promise<void> {
    if (!this.#worker || this.#over || !this.#started) return;
    const reply = await this.#request<'flushed'>((id) => ({ type: 'flush', id }));
    if (reply.error) throw new Error(reply.error);
  }

  async exportSaves(): Promise<SaveFile[]> {
    const reply = await this.#request<'exported'>((id) => ({ type: 'export', id }));
    if (reply.error) throw new Error(reply.error);
    return reply.files;
  }

  async importSaves(files: SaveFile[]): Promise<void> {
    const reply = await this.#request<'imported'>((id) => ({ type: 'import', id, files }));
    if (reply.error) throw new Error(reply.error);
  }

  replacesOnImport(): boolean {
    return true;
  }

  setVisible(visible: boolean): void {
    this.#post({ type: 'visible', visible });
  }

  shutdown(): Promise<void> {
    this.#shutdownPromise ??= this.#shutdown();
    return this.#shutdownPromise;
  }

  async #shutdown(): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    await this.persist().catch((error: unknown) =>
      this.#host?.logger.warn('Could not store the game before it stopped', error),
    );
    worker.terminate();
    this.#worker = null;
    for (const cleanup of this.#cleanup.splice(0)) cleanup();
    clearTimeout(this.#busyTimer);
    this.#hud?.destroy();
    this.#hud = null;
    this.#renderer?.destroy();
    this.#renderer = null;
    for (const resolve of this.#pending.values())
      resolve({ type: 'flushed', id: -1, error: 'The game was stopped.' });
    this.#pending.clear();
  }

  #post(message: ToWorker): void {
    this.#worker?.postMessage(message);
  }

  #request<T extends 'flushed' | 'exported' | 'imported'>(
    build: (id: number) => ToWorker,
  ): Promise<Extract<FromWorker, { type: T }>> {
    const id = ++this.#requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('The game did not respond in time.'));
      }, REPLY_TIMEOUT_MS);
      this.#pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message as Extract<FromWorker, { type: T }>);
      });
      this.#post(build(id));
    });
  }

  // -------------------------------------------------------------------------
  // What the game shows

  #onWorkerMessage(message: FromWorker): void {
    const host = this.#host;
    switch (message.type) {
      case 'frame':
        this.#onFrame(message);
        break;
      case 'storage':
        this.debug.problem = message.problem;
        this.#hud?.notice(
          message.problem &&
            `This browser does not store the game: ${message.problem} Free some space before you leave.`,
        );
        host?.emit({
          type: 'save-state',
          state: message.problem
            ? { state: 'error', message: message.problem }
            : { state: 'saved', at: Date.now() },
        });
        break;
      case 'notice':
        this.#notice(message.text);
        break;
      case 'status':
        host?.emit({ type: 'status', status: message.status });
        break;
      case 'error':
        this.#over = true;
        if (this.#started) host?.emit({ type: 'error', error: message.error });
        break;
      case 'exit':
        this.#over = true;
        host?.emit({ type: 'exit', reason: 'user' });
        break;
      case 'log':
        if (message.level === 'info') host?.logger.debug(message.text);
        else host?.logger.warn(message.text);
        break;
      case 'flushed':
      case 'exported':
      case 'imported': {
        const resolve = this.#pending.get(message.id);
        this.#pending.delete(message.id);
        resolve?.(message);
        break;
      }
      case 'ready':
        break;
    }
  }

  #notice(text: string): void {
    this.#hud?.notice(text);
    setTimeout(() => {
      if (!this.debug.problem) this.#hud?.notice(null);
    }, NOTICE_MS);
  }

  #onFrame(message: Extract<FromWorker, { type: 'frame' }>): void {
    const frame = new Frame(message.ops, message.info);
    this.#frame = frame;
    if (frame.hasMap) this.#mapFrame = frame;
    const ask = parseAsk(message.ask);
    if (!ask) {
      // The same screen in other colours.
      this.#layout();
      return;
    }
    const isNew = message.wait !== this.#wait;
    this.#ask = ask;
    this.#wait = message.wait;
    if (ask.screen) {
      this.#inProgress = message.inGame;
      this.debug.ask = ask;
      this.debug.inGame = this.#inProgress;
      this.debug.waits = message.wait;
      if (ask.history) {
        const update = this.#history.update(ask.history.first, ask.history.lines);
        if (update.reset || update.entries.length) this.#host?.emit({ type: 'message-log', ...update });
      }
      if (ask.screen === 'main') this.#mapFrame = null;
    }
    this.#lookAt(ask);
    // The dialogs in between are not shown.
    if (ask.screen && isNew && this.#plan.length && this.#nextStep()) return;
    this.#publish();
  }

  /**
   * The square in the middle of a phone's map: the character, or a marker that
   * leaves the picture. One that is in it moves nothing: a second tap on the
   * same place must find the same square.
   */
  #lookAt(ask: Ask): void {
    const square = ask.mark ?? ask.at;
    if (!square || (ask.mark && this.#isShown(ask.mark))) return;
    if (square[0] === this.#focus[0] && square[1] === this.#focus[1] && !this.#marked) return;
    this.#focus = square;
    this.#pan = { x: 0, y: 0 };
    this.#marked = !!ask.mark;
  }

  /** Whether a map square is in the picture, and not at its edge. */
  #isShown([x, y]: readonly [number, number]): boolean {
    const view = this.#renderer?.views.find(({ name }) => name === 'map');
    if (!view) return false;
    const left = view.originX + (x - 1) * view.cellWidth;
    const top = view.originY + (y - 1) * view.cellHeight;
    return (
      left >= view.x &&
      top >= view.y &&
      left + 3 * view.cellWidth <= view.x + view.width &&
      top + 3 * view.cellHeight <= view.y + view.height
    );
  }

  /** Dialogs, buttons and pictures for what the game said last. */
  #publish(): void {
    const isBusy = !this.#ask?.screen;
    if (isBusy) {
      this.#busyTimer ??= setTimeout(() => {
        this.#showSheet(null);
        this.#publishControls();
        this.#layout();
      }, BUSY_DELAY_MS);
      this.#layout();
      return;
    }
    clearTimeout(this.#busyTimer);
    this.#busyTimer = undefined;
    this.#publishSheet();
    this.#publishControls();
    this.#layout();
  }

  #wantsSheets(): boolean {
    return wantsSheets(this.#menus, this.#presentation?.compact ?? false);
  }

  #publishSheet(): void {
    const ask = this.#ask;
    if (!ask?.screen) return;
    if (this.#page && this.#page.screen !== ask.screen) this.#page = null;
    const sheet = this.#wantsSheets()
      ? askSheet(ask, { page: this.#page, reading: this.#reading, names: this.#names })
      : null;
    if (sheet) {
      // The same dialog as long as the game stays on the same screen.
      const key = JSON.stringify([
        ask.screen,
        ask.kind,
        ask.title,
        ask.available,
        ask.query && this.#wait,
        (ask.screen === 'note' || ask.screen === 'menu') && ask.text?.map(plain),
        this.#page,
        this.#reading,
      ]);
      if (key !== this.#sheetKey || !this.#sheet) this.#sheetNr++;
      this.#sheetKey = key;
      sheet.sheet.id = `ia-${this.#sheetNr}`;
    }
    this.#showSheet(sheet);
  }

  #showSheet(sheet: Sheet | null): void {
    this.#sheet = sheet;
    const shown: GameSheet | null = sheet?.sheet ?? null;
    const signature = shown ? JSON.stringify(shown) : '';
    if (signature === this.#sheetSignature) return;
    this.#sheetSignature = signature;
    this.#host?.emit({ type: 'sheet', sheet: shown });
  }

  #publishControls(): void {
    const ask = this.#ask;
    const context = contextOf(ask);
    if (context !== this.#context) {
      this.#pageZoom = 1;
      this.#pagePan = { x: 0, y: 0 };
      if (context !== 'map' && context !== 'busy') this.#run = false;
    }
    this.#context = context;
    this.debug.context = context;
    // The buttons stay: they change when the game says what it wants next.
    if (context === 'busy') return;
    const layout = controlsFor(context, ask, { run: this.#run });
    const signature = JSON.stringify([context, layout]);
    if (signature === this.#layoutSignature) return;
    this.#layoutSignature = signature;
    this.#host?.emit({ type: 'touch-layout', layout, context });
    this.#host?.emit({ type: 'input-context', context: { textEntry: context === 'text', mode: context } });
  }

  // -------------------------------------------------------------------------
  // Pictures

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    if (this.#ask) this.#publish();
    this.#layout();
  }

  applySetting(key: string, value: string | number): void {
    if (key === 'display') {
      this.#display = value;
      if (value === 'tiles') void this.#loadTiles?.();
    } else if (key === SHEET_SETTING.key) {
      this.#menus = value;
      if (this.#ask) this.#publish();
    }
    this.#layout();
  }

  /** Tiles are downloaded when they are first chosen; until then, and if that fails, there is text. */
  #offerTiles(load: () => Promise<Tiles>): void {
    let loading: Promise<void> | null = null;
    this.#loadTiles = () =>
      (loading ??= load().then(
        (tiles) => {
          this.#tiles = tiles;
          this.#layout();
        },
        (error: unknown) => {
          loading = null;
          this.#host?.logger.warn('Could not load the tiles', error);
          this.#notice('The tiles could not be downloaded, so the map is shown as text.');
        },
      ));
  }

  /** The size of the map's squares: tiles only in whole multiples of their own, to stay sharp. */
  #squareSize(wanted: number): number {
    return this.#renderer?.tiles ? TILE * Math.max(1, Math.round(wanted / TILE)) : wanted;
  }

  /** How many characters the game's screen gets: as many as fit at a comfortable size. */
  #sizeScreen(): void {
    const mount = this.#mount;
    if (!mount) return;
    let { cols, rows } = COMPACT_SCREEN;
    if (!this.#presentation?.compact) {
      const { clientWidth: width, clientHeight: height } = mount;
      if (width < 50 || height < 50) return;
      const cell = Math.min(28, Math.max(18, height / 40), width / 80 / TEXT_RATIO);
      cols = Math.floor(width / (cell * TEXT_RATIO));
      rows = Math.floor(height / cell);
    }
    const size = `${cols} ${rows}`;
    if (size === this.#screenSize) return;
    this.#screenSize = size;
    this.#post({ type: 'screen', cols, rows });
  }

  #layout(): void {
    if (this.#started) this.#sizeScreen();
    const renderer = this.#renderer;
    const frame = this.#frame;
    if (!renderer || !frame) return;
    renderer.tiles = this.#display === 'tiles' ? this.#tiles : null;
    this.debug.tiled = !!renderer.tiles;
    const { width, height } = renderer.size;
    if (!this.#presentation?.compact) {
      this.#hud?.update(null, false, 0);
      this.#hud?.legend(null, false, 0);
      renderer.show(frame, this.#desktopViews(frame, { x: 0, y: 0, width, height }));
      return;
    }
    const { insets, topRightReserve = 0 } = this.#presentation;
    const dpr = renderer.dpr;
    const ask = this.#ask;
    const isPortrait = height > width;
    const isOnMap =
      !!ask?.playing &&
      !!this.#mapFrame &&
      (!ask.screen || ask.screen === 'map' || ask.screen === 'marker' || !!this.#sheet);
    const minimap = ask?.screen === 'minimap' ? frame.minimap() : null;
    const band =
      (this.#hud?.update(isOnMap ? ask : null, isPortrait, topRightReserve) ?? 0) +
      (this.#hud?.legend(minimap?.legend ?? null, isPortrait, topRightReserve) ?? 0);
    // Without the band, the shell's tools are over the top of the picture.
    const top = band || (topRightReserve > 0 && isPortrait ? TOOLS_ROW_HEIGHT : 0);
    const area: Rect = {
      x: Math.round(insets.left * dpr),
      y: Math.round(top * dpr),
      width: Math.max(1, width - Math.round((insets.left + insets.right) * dpr)),
      height: Math.max(1, height - Math.round((top + insets.bottom) * dpr)),
    };
    if (!isOnMap) {
      renderer.show(frame, [this.#pageView(minimap?.area ?? frame.used(), area)]);
      return;
    }
    const [mapWidth, mapHeight] = ask.map ?? [1, 1];
    const [x, y] = this.#focus;
    renderer.show(this.#mapFrame!, [
      followView(
        'map',
        { x: 0, y: 0, width: mapWidth, height: mapHeight },
        area,
        this.#squareSize(this.#mapCellCss * dpr),
        { x, y },
        this.#pan,
        // The game counts distances in squares, whichever way they go.
        1,
      ),
    ]);
  }

  /** The whole text screen, with the map in the panel the game keeps for it. */
  #desktopViews(frame: Frame, box: Rect): View[] {
    const whole: Rect = { x: 0, y: 0, width: frame.cols, height: frame.rows };
    const screen = fittedView('screen', whole, box, Infinity, {}, TEXT_RATIO);
    const ask = this.#ask;
    if (!frame.hasMap || !ask?.map) return [screen];
    const x = screen.originX + frame.info[INFO.mapX]! * screen.cellWidth;
    const y = screen.originY + frame.info[INFO.mapY]! * screen.cellHeight;
    const panelWidth = frame.info[INFO.mapWidth]! * screen.cellWidth;
    const panelHeight = frame.info[INFO.mapHeight]! * screen.cellHeight;
    // Characters are as large as the text's, tiles are square.
    const cellHeight = this.#squareSize(screen.cellHeight);
    const cellWidth = this.#renderer?.tiles ? cellHeight : screen.cellWidth;
    const panel = { width: Math.floor(panelWidth / cellWidth), height: Math.floor(panelHeight / cellHeight) };
    const [width, height] = ask.map;
    const focus = ask.mark ?? ask.at ?? [0, 0];
    const origin = this.#camera.show(panel, { width, height }, focus, !!ask.centre || !!ask.mark);
    return [
      screen,
      {
        name: 'map',
        src: { x: 0, y: 0, width, height },
        x,
        y,
        width: panelWidth,
        height: panelHeight,
        cellWidth,
        cellHeight,
        originX: x - origin.x * cellWidth,
        originY: y - origin.y * cellHeight,
      },
    ];
  }

  /** A screen the game draws itself, on a phone: whole, or larger after a pinch. */
  #pageView(used: Rect, area: Rect): View {
    if (this.#pageZoom <= 1.01) return fittedView('screen', used, area, Infinity, {}, TEXT_RATIO);
    const fit = fitCell(used, area.width, area.height, Infinity, TEXT_RATIO);
    return followView('screen', used, area, fit.cellHeight * this.#pageZoom, null, this.#pagePan, TEXT_RATIO);
  }

  #panBy(dx: number, dy: number): void {
    if (!this.#presentation?.compact) return;
    if (this.#renderer?.views[0]?.name === 'screen') {
      if (this.#pageZoom <= 1.01) return;
      this.#pagePan = { x: this.#pagePan.x + dx, y: this.#pagePan.y + dy };
    } else {
      this.#pan = { x: this.#pan.x + dx, y: this.#pan.y + dy };
    }
    this.#layout();
  }

  #zoomBy(scale: number): void {
    if (!this.#presentation?.compact) return;
    if (this.#renderer?.views[0]?.name === 'screen') {
      this.#pageZoom = Math.max(1, Math.min(4, this.#pageZoom * scale));
      if (this.#pageZoom <= 1.01) this.#pagePan = { x: 0, y: 0 };
    } else {
      this.#mapCellCss = Math.max(12, Math.min(48, this.#mapCellCss * scale));
      this.#host?.emit({ type: 'setting-changed', key: 'mapCellCss', value: Math.round(this.#mapCellCss) });
    }
    this.#layout();
  }
}

export function createAdapter(): GameAdapter & { readonly debug: InfraArcanaDebugState } {
  return new InfraArcanaAdapter();
}

const gameModule: GameModule = { createAdapter };
export default gameModule;
