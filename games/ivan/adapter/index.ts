// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Rogue Archive adapter for IVAN.
 *
 * On a desktop the engine's own window, whole. On a phone the map alone, cut
 * from it and followed (screen.ts), a band with how the character is and what
 * the game says (band.ts), a dock for the moment (dock.ts), and the game's
 * menus, lists, questions and texts as dialogs (sheets.ts). All of it comes from
 * the data the game sends with every wait (ask.ts); nothing is read off the
 * picture. The game's files are kept in the browser by the worker.
 */
import {
  GAME_API_VERSION,
  SHEET_SETTING,
  wantsSheets,
  type GameAdapter,
  type GameExitPrompt,
  type GameHost,
  type GameInput,
  type GameModule,
  type GameSheet,
  type InitializeOptions,
  type Presentation,
  type SaveFile,
  type TouchControlLayout,
} from '@rogue-archive/game-api';
import { attachGestures } from '@rogue-archive/term-view';
import type { Ask, Question } from './ask.ts';
import { Band, promptOf } from './band.ts';
import { dockFor } from './dock.ts';
import {
  clickEvent,
  commandEvents,
  COMMANDS,
  keyEvent,
  keyToEvent,
  markEvent,
  OWN,
  pickEvent,
  stepTo,
  textToEvents,
  type EngineEvent,
} from './input.ts';
import type { Download, FromWorker, Saved, ToWorker } from './protocol.ts';
import { Screen } from './screen.ts';
import { characterSheet, eventsFor, isMainMenu, sheetFor, TITLES } from './sheets.ts';

export const GAME_ID = 'ivan';
const REPLY_MS = 15_000;
/** How long the start waits for the shell to say how the game is shown. */
const PRESENTATION_MS = 1000;
/** An answered dialog stays this long for the next one, so that nothing flickers. */
const LONG_MS = 250;
/**
 * On a phone the game believes in a window of 64 by 64 squares: most levels
 * whole, so that the page follows and drags the map without the game's help.
 * Its default, 42 by 26, is lower than an upright phone shows, and the map
 * would jump whenever the game scrolls it.
 */
const PHONE_WINDOW = { width: 1152, height: 1200 };
/** Set while a kept game is being opened: one that crashes is not opened by itself again. */
const OPENING = 'ivan:opening';
/** Where there is no map: the dialogs have their own buttons. */
const TITLE_LAYOUT: TouchControlLayout = { actions: [], palette: [] };

/** What the game draws over its map, or instead of one. */
const COVERS = new Set<Question['kind']>([
  'menu',
  'list',
  'text',
  'number',
  'range',
  'page',
  'alert',
  'help',
]);

/** An answer that is known before the game asks. */
interface Next {
  on: readonly Question['kind'][];
  event(ask: Ask): EngineEvent | null;
}

export interface IvanDebugState {
  /** `map` for the player's turn; otherwise what the dock is for, or the kind of a dialog's question (ask.ts). */
  context: string | null;
  prompt: string | null;
  ask: Ask | null;
  sheet: GameSheet | null;
  saved: Saved;
  /** How often the game waited for something new. */
  waits: number;
  inGame: boolean;
  /** Everything the game said, oldest first. */
  messages: string[];
  /** When the game's files were last stored, and why they are not. */
  storedAt: number;
  /** The last wait whose game is stored: once it is that of `ask`, nothing can be lost. */
  kept: number;
  problem: string | null;
  /** The moment in a few words, for tests that look whether anything changed. */
  text(): string;
  /** A square of the level on the page, if it is shown. */
  squareToClient(x: number, y: number): { x: number; y: number } | null;
}

/** Some browsers refuse it in private windows. */
function remember(value: string | null): string | null {
  try {
    const before = localStorage.getItem(OPENING);
    if (value === null) localStorage.removeItem(OPENING);
    else localStorage.setItem(OPENING, value);
    return before;
  } catch {
    return null;
  }
}

class IvanAdapter implements GameAdapter {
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
  readonly touchLayout = TITLE_LAYOUT;
  readonly settings = [SHEET_SETTING];
  readonly resumeHint =
    'The game is kept as you play and goes on where it was next time. Save (S) ends the session as in the original; the game is then under Continue game.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #screen: Screen | null = null;
  #presentation: Presentation | null = null;
  #started = false;
  #opening: ReturnType<typeof setTimeout> | undefined;
  #menus: unknown = SHEET_SETTING.default;
  #band: Band | null = null;
  /** The controls as the shell last got them. */
  #layout = '';
  /** The most the page's buttons covered at this size, so that the map stays where it is. */
  #below = { size: '', height: 0 };
  /** The character's page is open: it is the adapter's own, the game does not know of it. */
  #selfOpen = false;
  /** What the game will be told as soon as it asks. */
  #next: Next[] = [];
  /** The dialog that has its answer; the game has not gone on yet. */
  #answered: string | null = null;
  /** The kept game that is being opened by itself. */
  #opens: string | null = null;
  #triedToOpen = false;
  #release: () => void = () => {};
  #stopped: Promise<void> | null = null;
  #lastId = 0;
  readonly #replies = new Map<number, (message: Extract<FromWorker, { type: 'done' }>) => void>();

  readonly debug: IvanDebugState = {
    context: null,
    prompt: null,
    ask: null,
    sheet: null,
    saved: { games: 0, kept: null },
    waits: 0,
    inGame: false,
    messages: [],
    storedAt: 0,
    kept: 0,
    problem: null,
    text: () => {
      const { ask } = this.debug;
      return JSON.stringify([
        ask?.ask,
        ask?.view?.player,
        ask?.view?.cursor,
        ask?.status?.turn,
        this.debug.messages.length,
      ]);
    },
    squareToClient: (x, y) => this.#screen?.squareToClient(x, y) ?? null,
  };

  async initialize(
    host: GameHost,
    { mount, runtime, runtimeBaseUrl, settings, signal }: InitializeOptions,
  ): Promise<void> {
    this.#host = host;
    this.#menus = settings[SHEET_SETTING.key] ?? SHEET_SETTING.default;
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: GAME_ID });
    this.#worker = worker;
    signal.addEventListener('abort', () => void this.shutdown(), { once: true });
    const download = (path: string): Download => {
      const file = runtime.files.find((entry) => entry.path === path);
      if (!file) throw new Error(`${path} is missing from the runtime manifest.`);
      return { url: new URL(path, runtimeBaseUrl).href, file };
    };
    await new Promise<void>((resolve, reject) => {
      worker.onmessage = ({ data: message }: MessageEvent<FromWorker>) => {
        if (message.type === 'ready') resolve();
        else if (message.type === 'error' && !this.#started)
          reject(Object.assign(new Error(message.error.message), message.error));
        else this.#receive(message);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        const message = event.message || 'The game’s worker could not start.';
        if (this.#started) host.emit({ type: 'error', error: { kind: 'crash', message } });
        else reject(Object.assign(new Error(message), { kind: 'crash' }));
      };
      this.#post({
        type: 'init',
        glue: download('ivan.mjs'),
        wasm: download('ivan.wasm'),
        data: download('ivan-data.data'),
      });
    });
    if (signal.aborted) return;
    this.#screen = new Screen(mount, () => this.#post({ type: 'current' }));
    this.#band = new Band(
      mount,
      () => this.#openSelf(),
      (command) => host.emit({ type: 'shell-command', command }),
    );
    this.#present();
    this.#release = attachGestures(this.#screen.canvas, {
      tap: (x, y) => this.#tap(x, y),
      longPress: (x, y) => this.#lookAt(x, y),
      pan: (dx, dy) => this.#close && this.#screen?.pan(dx, dy),
      pinch: (factor) => this.#close && this.#screen?.pinch(factor),
    });
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    // The shell says a moment later how the game is shown, and the size of the
    // game's window has to be known before it opens.
    if (this.#presentation) this.#open();
    else this.#opening = setTimeout(() => this.#open(), PRESENTATION_MS);
    this.#screen?.canvas.focus({ preventScroll: true });
  }

  #open(): void {
    clearTimeout(this.#opening);
    this.#opening = undefined;
    const size = this.#presentation?.compact ? PHONE_WINDOW : { width: 0, height: 0 };
    this.#post({ type: 'start', ...size });
  }

  sendInput(input: GameInput): void {
    // Something else than the answer that was on its way.
    this.#next = [];
    switch (input.type) {
      case 'key':
        if (this.#selfOpen && input.key === 'Escape') this.#closeSelf();
        else this.#post1(keyToEvent(input, this.debug.ask?.ask.kind === 'text'));
        break;
      case 'text':
        this.#send(textToEvents(input.text));
        break;
      case 'command':
        this.#command(input.commandId);
        break;
      case 'sheet':
        this.#answer(input.sheetId, input.answer);
        break;
      case 'game-specific':
        break;
    }
  }

  applySetting(key: string, value: string | number): void {
    if (key !== SHEET_SETTING.key) return;
    this.#menus = value;
    this.#present();
    this.#show();
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#present();
    if (this.#opening !== undefined) this.#open();
    this.#show();
  }

  setVisible(visible: boolean): void {
    this.#post({ type: 'visible', visible });
  }

  exitPrompt(): GameExitPrompt | null {
    if (!this.debug.inGame) return null;
    return {
      message:
        this.debug.problem === null
          ? 'Your game is kept as it is, and goes on here next time.'
          : `Your game cannot be stored: ${this.debug.problem}`,
      options: [{ id: 'leave', label: 'Leave', primary: true }],
      saved: this.debug.problem === null,
    };
  }

  async exitWith(): Promise<void> {
    await this.persist();
  }

  async persist(): Promise<void> {
    if (this.#started && this.#worker) await this.#request((id) => ({ type: 'flush', id }));
  }

  async exportSaves(): Promise<SaveFile[]> {
    return (await this.#request((id) => ({ type: 'export', id }))).files ?? [];
  }

  async importSaves(files: SaveFile[]): Promise<void> {
    await this.#request((id) => ({ type: 'import', id, files }));
  }

  /** Once: whoever starts the game may stop it as well as the shell. */
  shutdown(): Promise<void> {
    if (this.#worker) this.#stopped ??= this.#stop(this.#worker);
    return this.#stopped ?? Promise.resolve();
  }

  async #stop(worker: Worker): Promise<void> {
    clearTimeout(this.#opening);
    await this.persist().catch((error: unknown) =>
      this.#host?.logger.warn('The game was not stored before it stopped', error),
    );
    this.#worker = null;
    worker.terminate();
    this.#release();
    this.#band?.destroy();
    this.#band = null;
    this.#screen?.destroy();
    this.#screen = null;
  }

  // -------------------------------------------------------------------------

  /** A phone shows the map close by, with the band and the dock around it. */
  get #close(): boolean {
    return this.#presentation?.compact ?? false;
  }

  get #dialogs(): boolean {
    return wantsSheets(this.#menus, this.#close);
  }

  /** What the screen, the band and the page's own controls leave of each other. */
  #present(): void {
    const { debug } = this;
    const presentation = this.#presentation ?? {
      compact: false,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    };
    const { insets } = presentation;
    const covered = !this.#dialogs && debug.ask !== null && COVERS.has(debug.ask.ask.kind);
    const band = this.#close ? (this.#band?.show(covered ? null : debug.ask, presentation) ?? 0) : 0;
    if (!this.#close) this.#band?.show(null, presentation);
    const size = `${window.innerWidth} ${window.innerHeight}`;
    if (this.#below.size !== size) this.#below = { size, height: 0 };
    if (debug.context === 'map') this.#below.height = Math.max(this.#below.height, insets.bottom);
    const below = covered ? insets.bottom : Math.max(insets.bottom, this.#below.height);
    this.#screen?.present(
      { close: this.#close, dialogs: this.#dialogs },
      { ...insets, top: Math.max(insets.top, band), bottom: below },
    );
  }

  /**
   * Beside the character: a step, which is also an attack or opens a door. Farther
   * away: the game's own way there. While a place is asked: the cursor, and there
   * a second time the answer.
   */
  #tap(x: number, y: number): void {
    const { ask } = this.debug;
    if (!ask) return;
    const { kind } = ask.ask;
    if (kind === 'any') return this.#command('space');
    const square = this.#screen?.clientToSquare(x, y);
    if (!square || !ask.view) return;
    this.#next = [];
    if (kind === 'command') {
      // On the world map the game knows no way: one step towards it.
      const { player, wilderness } = ask.view;
      this.#send([wilderness ? stepTo(player, square) : clickEvent(ask.wait, ...square)]);
    } else if (kind === 'direction') this.#send([clickEvent(ask.wait, ...square)]);
    else if (ask.ask.kind === 'position') {
      const again = String(ask.view.cursor) === String(square);
      if (!again) this.#send([markEvent(ask.wait, ...square)]);
      else if (!ask.ask.look) this.#send([clickEvent(ask.wait, ...square)]);
      else this.#command(this.#someoneAt(square) ? 'who' : 'items');
    }
  }

  #someoneAt([x, y]: [number, number]): boolean {
    return this.debug.ask?.scene?.foes.some(({ at }) => at[0] === x && at[1] === y) ?? false;
  }

  /** A long press looks, wherever the game takes a command. */
  #lookAt(x: number, y: number): void {
    const { ask } = this.debug;
    const square = this.#screen?.clientToSquare(x, y);
    if (!ask || !square) return;
    if (ask.ask.kind === 'position') this.#send([markEvent(ask.wait, ...square)]);
    if (ask.ask.kind !== 'command') return;
    this.#command('look');
    this.#next = [{ on: ['position'], event: ({ wait }) => markEvent(wait, ...square) }];
  }

  #command(id: string): void {
    const { ask } = this.debug;
    if (id === OWN.character) return this.#openSelf();
    if (this.#selfOpen) this.#closeSelf();
    if (id === OWN.attack) {
      const [foe] = ask?.scene?.foes ?? [];
      if (foe && ask?.view && ask.ask.kind === 'command') this.#send([stepTo(ask.view.player, foe.at)]);
      return;
    }
    // A key of the question at hand, from the dock.
    const [, code] = /^key:(\d+)$/.exec(id) ?? [];
    if (code !== undefined) return this.#send([keyEvent(Number(code))]);
    const events = commandEvents(id);
    if (!events) return;
    this.#send([events.event]);
    this.#next = events.then.map(({ on, code: key }) => ({ on, event: () => keyEvent(key) }));
  }

  #answer(sheetId: string, answer: Extract<GameInput, { type: 'sheet' }>['answer']): void {
    const { ask, sheet } = this.debug;
    if (this.#selfOpen && sheetId === 'character') {
      this.#closeSelf();
      if (answer.type === 'action') this.#command(answer.id.replace(/^command:/, ''));
      return;
    }
    // The game may take a while over an answer (an earthquake): it wants only one.
    if (!ask || !sheet || sheet.id !== sheetId || this.#answered === sheetId) return;
    const events = eventsFor(ask, answer);
    if (events) {
      this.#answered = sheetId;
      if (ask.view) setTimeout(() => this.#clearTheWay(sheetId), LONG_MS);
      return this.#send(events);
    }
    // Too short, or no number: the same question once more.
    this.#setSheet({ ...sheet, id: `${sheetId}'`, subtitle: sheet.input?.label ?? '' });
  }

  /** What the game does for longer happens on the map, not behind the question. */
  #clearTheWay(sheetId: string): void {
    if (this.debug.sheet?.id !== sheetId) return;
    this.debug.context = 'busy';
    this.#setSheet(null);
  }

  /** The character's page: all the game's panel shows (sheets.ts). */
  #openSelf(): void {
    const { status, scene, ask } = this.debug.ask ?? {};
    if (!status || ask?.kind !== 'command') return;
    this.#selfOpen = true;
    this.#setSheet(characterSheet(status, scene ?? null));
  }

  #closeSelf(): void {
    this.#selfOpen = false;
    this.#setSheet(null);
  }

  #setSheet(sheet: GameSheet | null): void {
    if (!sheet && !this.debug.sheet) return;
    this.debug.sheet = sheet;
    this.#host?.emit({ type: 'sheet', sheet });
  }

  #post1(event: EngineEvent | null): void {
    if (event) this.#send([event]);
  }

  #send(events: readonly EngineEvent[]): void {
    if (events.length > 0) this.#post({ type: 'events', events });
  }

  #post(message: ToWorker): void {
    this.#worker?.postMessage(message);
  }

  #request(message: (id: number) => ToWorker): Promise<Extract<FromWorker, { type: 'done' }>> {
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#replies.delete(id);
        reject(new Error('The game did not answer in time.'));
      }, REPLY_MS);
      this.#replies.set(id, (reply) => {
        clearTimeout(timer);
        this.#replies.delete(id);
        if (reply.error === undefined) resolve(reply);
        else reject(new Error(reply.error));
      });
      this.#post(message(id));
    });
  }

  #receive(message: FromWorker): void {
    const host = this.#host!;
    switch (message.type) {
      case 'status':
        host.emit({ type: 'status', status: message.status });
        break;
      case 'error':
        host.emit({ type: 'error', error: message.error });
        break;
      case 'frame':
        this.#screen?.update(message.width, message.height, message.rects, message.pixels, message.shows);
        break;
      case 'ask':
        this.#onAsk(JSON.parse(message.json) as Ask, message.saved);
        break;
      case 'stored':
        this.debug.storedAt = message.at;
        host.emit({ type: 'save-state', state: { state: 'saved', at: message.at } });
        break;
      case 'kept':
        this.debug.kept = message.wait;
        break;
      case 'storage':
        this.debug.problem = message.problem;
        this.#band?.warn(message.problem);
        if (message.problem !== null)
          host.emit({ type: 'save-state', state: { state: 'error', message: message.problem } });
        break;
      case 'done':
        this.#replies.get(message.id)?.(message);
        break;
      case 'exit':
        host.emit({ type: 'exit', reason: 'user' });
        break;
      case 'log':
        host.logger[message.level](message.text);
        break;
      case 'ready':
        break;
    }
  }

  #onAsk(ask: Ask, saved: Saved): void {
    const host = this.#host!;
    const { debug } = this;
    const newGame = ask.status !== null && !debug.inGame;
    Object.assign(debug, { ask, saved, inGame: ask.status !== null });
    debug.waits++;
    debug.messages.push(...ask.messages.map(({ text }) => text));
    if (debug.inGame) {
      this.#opens = null;
      remember(null);
    }
    if (newGame || ask.messages.length > 0)
      host.emit({
        type: 'message-log',
        reset: newGame,
        entries: ask.messages.map(({ n, times, text }) => ({
          id: n,
          runs: [{ text: times > 1 ? `${text} (x${times})` : text }],
        })),
      });
    this.#band?.hear(ask);

    const known = this.#knownAnswer(ask);
    if (known) {
      this.#send([known]);
      return;
    }
    this.#screen?.look(ask, COVERS.has(ask.ask.kind));
    this.#show();
  }

  /** What was going to be answered anyway: the way to a kept game, and commands of several keys. */
  #knownAnswer(ask: Ask): EngineEvent | null {
    if (isMainMenu(ask.ask) && !this.#triedToOpen) {
      this.#triedToOpen = true;
      const { kept } = this.debug.saved;
      // The page was closed in the middle of this game, and it did not crash when it was opened.
      if (kept !== null && remember(kept) !== kept) {
        this.#opens = kept;
        return pickEvent(ask.wait, ask.ask.items.indexOf('Continue Game'));
      }
      remember(null);
    }
    if (this.#opens !== null && ask.ask.kind === 'list' && ask.ask.title[0]?.text === TITLES.saves) {
      const name = this.#opens;
      this.#opens = null;
      const entry = ask.ask.entries.find(({ text }) => text.includes(name));
      if (entry?.pick !== undefined) return pickEvent(ask.wait, entry.pick);
    }
    const next = this.#next.shift();
    if (next?.on.includes(ask.ask.kind)) return next.event(ask);
    this.#next = [];
    return null;
  }

  /** The controls and dialogs for what the game waits for. */
  #show(): void {
    const { debug } = this;
    const { ask } = debug;
    if (!ask) return;
    this.#selfOpen &&= ask.ask.kind === 'command' && debug.sheet?.id === 'character' && this.#dialogs;
    const sheet = this.#dialogs ? sheetFor(ask, debug.saved) : null;
    const { context, layout } = dockFor(ask);
    debug.context = sheet ? ask.ask.kind : context;
    debug.prompt = sheet ? sheet.title : promptOf(ask);
    if (!this.#selfOpen) this.#setSheet(sheet);

    const host = this.#host!;
    // Behind a dialog the controls stay as they were, if they are the map's.
    const shown = sheet ? (ask.view ? null : TITLE_LAYOUT) : layout;
    const text = JSON.stringify([debug.context, shown]);
    if (shown && text !== this.#layout) {
      this.#layout = text;
      host.emit({ type: 'touch-layout', context: debug.context, layout: shown });
    }
    const { kind } = ask.ask;
    host.emit({
      type: 'input-context',
      context: {
        textEntry: !sheet && (kind === 'text' || kind === 'number' || kind === 'range'),
        mode: debug.context,
      },
    });
    this.#present();
  }
}

export function createAdapter(): GameAdapter & { readonly debug: IvanDebugState } {
  return new IvanAdapter();
}

const gameModule: GameModule = { createAdapter };
export default gameModule;
