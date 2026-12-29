// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Rogue Archive adapter for NLarn.
 *
 * On a desktop the game's own screen of 90 by 28 characters, with its windows,
 * keys and mouse. On a phone the map around the character (view.ts), a band
 * with how the character is and what the game says (band.ts), a dock for the
 * moment (dock.ts), and the game's lists, questions, texts and buildings as
 * dialogs (sheets.ts). All of it comes from the data the game sends with every
 * wait (ask.ts); nothing is read off the screen. The game's files are kept in
 * the browser by the worker.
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
import { relativeTime, StartScreen } from '@rogue-archive/start-screen';
import { attachGestures } from '@rogue-archive/term-view';
import type { Ask, Kind } from './ask.ts';
import { Band, promptOf } from './band.ts';
import { dockFor, foes } from './dock.ts';
import { NAME, SAVE_SUFFIX } from './files.ts';
import {
  BUTTON,
  COMMANDS,
  directionKey,
  directionOf,
  eventOf,
  eventsOf,
  mouse,
  OWN,
  run,
  towards,
  typed,
  type Direction,
  type Plan,
  type Step,
} from './input.ts';
import {
  EVENT,
  type Download,
  type Event,
  type FromWorker,
  type SavedGame,
  type ToWorker,
} from './protocol.ts';
import { pageView, replyTo, viewOf, type Page, type Reply, type View } from './sheets.ts';
import { advance, distance, nearest, PLACES, travelTo } from './things.ts';
import { MapView, type Look } from './view.ts';

export const GAME_ID = 'nlarn';
const REPLY_MS = 15_000;
/** An answered dialog stays this long for the next one, so that nothing flickers. */
const LONG_MS = 250;
/** The character whose game the browser closed: it goes on by itself. */
const PLAYING = 'nlarn:playing';
/** Where there is no map: the dialogs have their own buttons. */
const NO_LAYOUT: TouchControlLayout = { actions: [], palette: [] };

/** What the game asks on its map; for everything else it opens a window. */
const ON_MAP = new Set<Kind>(['command', 'run', 'direction', 'position']);
/** Dialogs that are the same one while they change: lists one does things in, and settings. */
const stays = (id: string): boolean =>
  id === 'pickup' || id.startsWith('list:') || id.startsWith('menu:settings');

export interface NLarnDebugState {
  /** `map` for the player's turn; otherwise what the dock is for, or the kind of the question (ask.ts). */
  context: string | null;
  prompt: string | null;
  ask: Ask | null;
  sheet: GameSheet | null;
  saves: SavedGame[];
  /** How often the game waited for something new. */
  waits: number;
  inGame: boolean;
  /** Everything the game said, oldest first. */
  messages: string[];
  /** When the game's files were last stored, and why they are not. */
  storedAt: number;
  /** The last wait whose game is stored. */
  kept: number;
  problem: string | null;
  /** For tests: the dice of the next new character. */
  seed: number | null;
  /** The moment in a few words, for tests that look whether anything changed. */
  text(): string;
  screenText(): string;
  rowText(y: number): string;
  /** What is known of the level, a line for each row, without windows. */
  mapText(): string;
  /** A square of the map on the page, if it is shown. */
  squareToClient(x: number, y: number): { x: number; y: number } | null;
}

/** Some browsers refuse it in private windows. */
function remember(name: string | null): void {
  try {
    if (name === null) localStorage.removeItem(PLAYING);
    else localStorage.setItem(PLAYING, name);
  } catch {
    // The start screen offers the game instead.
  }
}

function remembered(): string | null {
  try {
    return localStorage.getItem(PLAYING);
  } catch {
    return null;
  }
}

class NLarnAdapter implements GameAdapter {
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
  readonly touchLayout = NO_LAYOUT;
  readonly settings = [SHEET_SETTING];
  readonly nativeSaveExtensions = [SAVE_SUFFIX];
  readonly resumeHint =
    'The game is kept as you play and goes on where it was next time. Save (Ctrl+S) ends the session as in the original; the character is then on the start screen.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #view: MapView | null = null;
  #band: Band | null = null;
  #start: StartScreen | null = null;
  #presentation: Presentation | null = null;
  #started = false;
  #menus: unknown = SHEET_SETTING.default;
  /** The character who plays; empty on the start screen. */
  #name = '';
  /** The controls as the shell last got them. */
  #layout = '';
  /** The most the page's buttons covered at this size, so that the map stays where it is. */
  #below = { size: '', height: 0 };
  /** What the game will be told as soon as it asks. */
  #steps: Step[] = [];
  /** What the dock's buttons for this moment do. */
  #plans: Record<string, Plan> = {};
  /** Run was chosen; the direction is still to come. */
  #latch = false;
  /** Where the character is travelling to, until they are there or the player goes another way. */
  #trip: { map: number; to: readonly [number, number] } | null = null;
  /** Where the player was in a building last; at first they come out of their home. */
  #been = '';
  /** A page of the adapter's own is open (sheets.ts); the game does not know of it. */
  #page: Page | null = null;
  /** The dialog that is open, and what its answers do. */
  #open: View | null = null;
  #sheets = 0;
  /** The kind of the dialog that is open. */
  #shown = '';
  /** The wait that has its answer; the game has not gone on yet. */
  #answered = 0;
  /** Entries of the message log so far. */
  #logged = 0;
  #release: () => void = () => {};
  #stopped: Promise<void> | null = null;
  #lastId = 0;
  readonly #replies = new Map<number, (message: Extract<FromWorker, { type: 'done' }>) => void>();

  readonly debug: NLarnDebugState = {
    context: null,
    prompt: null,
    ask: null,
    sheet: null,
    saves: [],
    waits: 0,
    inGame: false,
    messages: [],
    storedAt: 0,
    kept: 0,
    problem: null,
    seed: null,
    text: () => {
      const { ask } = this.debug;
      const { hp, mp, experience } = ask?.status ?? {};
      return JSON.stringify([ask?.ask, ask?.scene, hp, mp, experience, this.debug.messages.length]);
    },
    screenText: () => this.#view?.screenText() ?? '',
    rowText: (y) => this.#view?.rowText(y) ?? '',
    mapText: () => this.#view?.mapText() ?? '',
    squareToClient: (x, y) => this.#view?.squareToClient(x, y) ?? null,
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
    /** The name the player has set for all characters in the game's own settings. */
    let settled: string | undefined;
    await new Promise<void>((resolve, reject) => {
      worker.onmessage = ({ data: message }: MessageEvent<FromWorker>) => {
        if (message.type === 'ready') {
          this.debug.saves = message.saves;
          settled = message.name;
          resolve();
        } else if (message.type === 'error' && !this.#started)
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
        glue: download('nlarn.mjs'),
        wasm: download('nlarn.wasm'),
        data: download('nlarn-data.data'),
      });
    });
    if (signal.aborted) return;
    this.#view = new MapView(mount);
    this.#band = new Band(
      mount,
      () => this.#command(OWN.character),
      (command) => host.emit({ type: 'shell-command', command }),
    );
    this.#start = new StartScreen(mount, {
      title: 'NLarn',
      subtitle: 'Caverns, a volcano and a cure to find · 0.8.1',
      hint: 'Your game is kept when you leave, and goes on where it was. Death is final, as in the original.',
      onNew: (name) => this.#launch(name, false),
      onContinue: (name) => this.#launch(name, true),
      namePattern: NAME,
      ...(settled === undefined ? {} : { defaultName: settled }),
    });
    this.#present();
    this.#release = this.#listen(this.#view);
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    // The browser closed the page in the middle of a game. Once: one that crashes is not opened again by itself.
    const name = remembered();
    remember(null);
    if (name !== null && this.debug.saves.some((save) => save.name === name)) this.#launch(name, true);
    else this.#showStart();
  }

  #showStart(notice?: string): void {
    this.#name = '';
    this.debug.context = 'start';
    this.debug.prompt = null;
    this.#start?.show(
      this.debug.saves.map(({ name, about, modifiedAt }) => ({
        name,
        detail: [about, relativeTime(modifiedAt)].filter(Boolean).join(', '),
      })),
      notice,
    );
    this.#publish(NO_LAYOUT, true);
    this.#present();
  }

  #launch(name: string, restore: boolean): void {
    this.#start?.hide();
    this.#name = name;
    this.#clearPlans();
    this.#trip = null;
    this.#been = '';
    this.#band?.forget();
    this.#view?.clear();
    this.#answered = 0;
    this.debug.context = 'starting';
    this.debug.messages = [];
    this.#publish(NO_LAYOUT, false);
    const { seed } = this.debug;
    this.#post({ type: 'start', name, restore, ...(seed === null || restore ? {} : { seed }) });
    this.#view?.canvas.focus({ preventScroll: true });
  }

  sendInput(input: GameInput): void {
    if (this.#name === '') return;
    switch (input.type) {
      case 'key':
        this.#key(input);
        break;
      case 'text':
        this.#clearPlans();
        this.#send(typed(input.text));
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
    this.#page = null;
    this.#show();
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#show();
  }

  setVisible(visible: boolean): void {
    this.#post({ type: 'visible', visible });
  }

  exitPrompt(): GameExitPrompt | null {
    if (!this.debug.inGame) return null;
    const { problem } = this.debug;
    return {
      message:
        problem === null
          ? 'Your game is kept as it is. You can go on with it at any time.'
          : `Your game cannot be stored: ${problem}`,
      options: [{ id: 'leave', label: 'Leave', primary: true }],
      saved: problem === null,
    };
  }

  async exitWith(): Promise<void> {
    await this.#flush(true);
  }

  async persist(): Promise<void> {
    await this.#flush(false);
  }

  /** `leave`: a question the game is in the middle of is given up for it. */
  async #flush(leave: boolean): Promise<void> {
    if (this.#started && this.#worker) await this.#request((id) => ({ type: 'flush', id, leave }));
  }

  async exportSaves(): Promise<SaveFile[]> {
    return (await this.#request((id) => ({ type: 'export', id }))).files ?? [];
  }

  async importSaves(files: SaveFile[]): Promise<void> {
    await this.#request((id) => ({ type: 'import', id, files }));
  }

  /** A character gets a free name; the settings, the hall of fame and memorials are one file each. */
  replacesOnImport(path: string): boolean {
    return !path.endsWith(SAVE_SUFFIX);
  }

  /** Once: whoever starts the game may stop it as well as the shell. */
  shutdown(): Promise<void> {
    if (this.#worker) this.#stopped ??= this.#stop(this.#worker);
    return this.#stopped ?? Promise.resolve();
  }

  async #stop(worker: Worker): Promise<void> {
    await this.#flush(true).catch((error: unknown) =>
      this.#host?.logger.warn('The game was not stored before it stopped', error),
    );
    // Whoever left chooses on the start screen; what the browser closed goes on.
    remember(null);
    this.#worker = null;
    worker.terminate();
    this.#release();
    this.#start?.destroy();
    this.#band?.destroy();
    this.#view?.destroy();
    this.#start = this.#band = this.#view = null;
  }

  // -------------------------------------------------------------------------
  // What the player does

  get #compact(): boolean {
    return this.#presentation?.compact ?? false;
  }

  get #dialogs(): boolean {
    return wantsSheets(this.#menus, this.#compact);
  }

  /** Fingers, and a mouse with two buttons and a wheel. */
  #listen({ canvas }: MapView): () => void {
    const release = attachGestures(canvas, {
      tap: (x, y, event) => this.#click(x, y, event.button === 2 ? BUTTON.right : BUTTON.left),
      longPress: (x, y) => this.#click(x, y, BUTTON.right),
      pan: (dx, dy) => this.#view?.pan(dx, dy),
      pinch: (factor) => this.#view?.pinch(factor),
    });
    const menu = (event: MouseEvent) => event.preventDefault();
    const wheel = (event: WheelEvent) => {
      const square = this.#view?.clientToSquare(event.clientX, event.clientY);
      if (!square || event.deltaY === 0 || this.#look === 'map') return;
      event.preventDefault();
      this.#send([mouse(...square, event.deltaY < 0 ? BUTTON.wheelUp : BUTTON.wheelDown)]);
    };
    canvas.addEventListener('contextmenu', menu);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      release();
      canvas.removeEventListener('contextmenu', menu);
      canvas.removeEventListener('wheel', wheel);
    };
  }

  #key(input: Extract<GameInput, { type: 'key' }>): void {
    // The adapter's own page: the shell has closed it if it was Escape.
    if (this.#page && this.#open) return;
    const { ask } = this.debug;
    const events = eventsOf(input, ask?.ask.kind === 'command');
    if (!events) return;
    this.#clearPlans();
    if (input.key === 'Enter' && ask?.ask.kind === 'position' && ask.ask.travel) this.#travels(ask.ask.at);
    // As typed: a fast player is ahead of the game.
    this.#send(events);
  }

  /**
   * On the map the game's own mouse: the left button steps, attacks, fires and
   * travels, the right one opens the menu of the square. (A tap and a long
   * press.) On the character the left one opens the menu, too.
   */
  #click(x: number, y: number, button: number): void {
    const { ask } = this.debug;
    const square = this.#view?.clientToSquare(x, y);
    if (!ask || !square) return;
    const { scene } = ask;
    const { kind } = ask.ask;
    this.#page = null;
    if (this.#look !== 'map' || !scene) {
      this.#clearPlans();
      if (kind === 'command' && button === BUTTON.left) this.#travels(square);
      return this.#answerWith([mouse(...square, button)]);
    }
    const direction = towards(scene.at, square);
    if (kind === 'position') {
      const { at, travel, text } = ask.ask as Extract<Ask['ask'], { kind: 'position' }>;
      // Looking around goes on; everything else is done there.
      if (/examine/.test(text)) {
        if (String(at) !== String(square)) this.#answerWith([mouse(...square, BUTTON.left)]);
        return;
      }
      if (travel) this.#travels(square);
      return this.#answerWith([[EVENT.aim, ...square]]);
    }
    if (kind === 'direction' || kind === 'run' || (kind === 'command' && this.#latch)) {
      if (direction !== 5) this.#move(direction);
      return;
    }
    if (kind !== 'command') return;
    this.#clearPlans();
    if (button === BUTTON.right || direction === 5) return this.#answerWith([mouse(...square, BUTTON.right)]);
    this.#travels(square);
    this.#answerWith([mouse(...square, BUTTON.left)]);
  }

  /** A journey may be broken off; then the dock offers to go on with it. */
  #travels(to: readonly [number, number]): void {
    const { scene, status } = this.debug.ask ?? {};
    if (!scene || !status || distance(scene.at, { x: to[0], y: to[1] }) <= 1) return;
    this.#trip = { map: status.map, to };
  }

  #move(direction: Direction): void {
    const { ask } = this.debug;
    if (!ask) return;
    const latched = this.#latch && ask.ask.kind === 'command' && direction !== 5;
    this.#clearPlans();
    // The player has another way in mind.
    if (ask.ask.kind === 'command' && ask.scene && foes(ask.scene).length === 0) this.#trip = null;
    if (latched) this.#run(run(direction));
    else if (direction === 5 && ask.ask.kind === 'command') this.#answerWith([eventOf('stay')!]);
    else this.#answerWith([directionKey(direction)]);
  }

  #command(id: string): void {
    const { ask } = this.debug;
    if (!ask) return;
    const { kind } = ask.ask;
    const [, reply] = /^reply:(.*)$/s.exec(id) ?? [];
    if (reply !== undefined) {
      const chosen = this.#open?.replies[reply];
      if (chosen) this.#do(chosen);
      return;
    }
    const [, key] = /^key:(.)$/su.exec(id) ?? [];
    if (key !== undefined) return this.#answerWith(typed(key));
    const direction = directionOf(id);
    if (direction !== null) return this.#move(direction);
    const planned = this.#plans[id];
    const latched = this.#latch;
    this.#clearPlans();
    if (id === 'escape' && latched && kind === 'command') return this.#show();
    if (planned) return this.#run(planned);
    if (kind === 'command' && this.#own(id, ask)) return;
    if (id === 'enter' && ask.ask.kind === 'position' && ask.ask.travel) this.#travels(ask.ask.at);
    const event = eventOf(id);
    if (event) this.#answerWith([event]);
  }

  /** The page's own commands. */
  #own(id: string, { scene }: Ask): boolean {
    if (!scene) return false;
    switch (id) {
      case OWN.run:
        this.#latch = true;
        this.#show();
        return true;
      case OWN.attack: {
        const [foe] = foes(scene);
        if (foe && distance(scene.at, foe) <= 1)
          this.#answerWith([directionKey(towards(scene.at, [foe.x, foe.y]))]);
        return true;
      }
      case OWN.toDown:
      case OWN.toUp: {
        const down = id === OWN.toDown;
        const to = nearest(scene, down ? PLACES.down : PLACES.up);
        if (to) this.#run(travelTo(to));
        else this.#say(`You know no ${down ? 'way down from here' : 'other way up from here'} yet.`);
        return true;
      }
      case OWN.here:
        this.#answerWith([mouse(...scene.at, BUTTON.right)]);
        return true;
      case OWN.places:
        return this.#turn({ kind: 'places' });
      case OWN.character:
        return this.#turn({ kind: 'character' });
      case OWN.scores:
        this.#answerWith([[EVENT.scores]]);
        return true;
      default:
        return false;
    }
  }

  /** Opens a page of the adapter's own. */
  #turn(page: Page | null): true {
    this.#page = page;
    this.#show();
    return true;
  }

  #say(text: string): void {
    this.#band?.say(text);
    this.#host?.emit({
      type: 'message-log',
      reset: false,
      entries: [{ id: ++this.#logged, runs: [{ text }] }],
    });
    this.#present();
  }

  #answer(sheetId: string, answer: Extract<GameInput, { type: 'sheet' }>['answer']): void {
    const { ask, sheet } = this.debug;
    // The game may take a while over an answer (a rest): it wants only one.
    if (!ask || !sheet || !this.#open || sheet.id !== sheetId || this.#answered === ask.wait) return;
    const reply = replyTo(this.#open, answer);
    if (reply) return this.#do(reply);
    // No number, or nothing: the same question once more.
    this.#setSheet({ ...sheet, id: `${GAME_ID}-${++this.#sheets}` });
  }

  #do(reply: Reply): void {
    this.#clearPlans();
    if ('page' in reply) return void this.#turn(reply.page);
    const { ask } = this.debug;
    this.#page = null;
    if (ask) {
      this.#answered = ask.wait;
      if (ask.scene) setTimeout(() => this.#clearTheWay(ask.wait), LONG_MS);
    }
    if ('plan' in reply) this.#run(reply.plan);
    else this.#answerWith(reply.events);
  }

  /** What the game does for longer happens on the map, not behind the question. */
  #clearTheWay(wait: number): void {
    if (this.debug.ask?.wait !== wait || !this.debug.sheet) return;
    this.debug.context = 'busy';
    this.#open = null;
    this.#setSheet(null);
  }

  /** Something else than what was going on. */
  #clearPlans(): void {
    this.#steps = [];
    this.#latch = false;
  }

  #run({ events, then, to }: Plan): void {
    this.#steps = [...then];
    if (to) this.#travels(to);
    this.#answerWith(events);
  }

  /** For the question at hand, and no other. */
  #answerWith(events: readonly Event[]): void {
    const { ask } = this.debug;
    if (ask) this.#send(events, ask.wait);
  }

  // -------------------------------------------------------------------------
  // The worker

  /** Without `wait`: as typed, for whatever is asked next. */
  #send(events: readonly Event[], wait?: number): void {
    if (events.length > 0) this.#post({ type: 'events', events, ...(wait === undefined ? {} : { wait }) });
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
      case 'screen':
        this.#view?.setScreen(message);
        break;
      case 'map':
        this.#view?.setMap(message);
        break;
      case 'ask':
        this.#onAsk(JSON.parse(message.json) as Ask);
        break;
      case 'stored':
        this.debug.storedAt = message.at;
        this.debug.kept = message.wait;
        // The name in the browser's memory: this game is one that works.
        if (this.debug.inGame && remembered() !== this.#name) remember(this.#name);
        host.emit({ type: 'save-state', state: { state: 'saved', at: message.at } });
        break;
      case 'storage':
        this.debug.problem = message.problem;
        this.#band?.warn(message.problem);
        if (message.problem !== null)
          host.emit({ type: 'save-state', state: { state: 'error', message: message.problem } });
        break;
      case 'saves':
        this.debug.saves = message.saves;
        if (this.#started && this.#name === '') this.#showStart();
        break;
      case 'exit':
        this.#ended(message.saved, message.saves);
        break;
      case 'done':
        this.#replies.get(message.id)?.(message);
        break;
      case 'log':
        host.logger[message.level](message.text);
        break;
      case 'ready':
        break;
    }
  }

  /** The game is saved, or over. */
  #ended(saved: boolean, saves: SavedGame[]): void {
    const name = this.#name;
    const { debug } = this;
    remember(null);
    this.#clearPlans();
    this.#page = this.#open = null;
    const played = debug.waits > 0 && debug.ask?.status != null;
    Object.assign(debug, { saves, ask: null, inGame: false });
    this.#setSheet(null);
    this.#view?.clear();
    this.#showStart(saved ? `${name} is saved.` : played ? `${name}’s story is over.` : undefined);
  }

  #onAsk(ask: Ask): void {
    const host = this.#host!;
    const { debug } = this;
    const { kind } = ask.ask;
    Object.assign(debug, { ask, inGame: ask.status !== null && !ask.dead });
    debug.waits++;
    if (ask.dead) remember(null);
    debug.messages.push(...ask.messages);
    if (ask.messages.length > 0)
      host.emit({
        type: 'message-log',
        reset: false,
        entries: ask.messages.map((text) => ({ id: ++this.#logged, runs: [{ text }] })),
      });
    this.#band?.hear(ask);
    const { scene, status } = ask;
    if (kind === 'command' && this.#trip && scene && status)
      if (status.map !== this.#trip.map || String(scene.at) === String(this.#trip.to)) this.#trip = null;
    if (scene && ('about' in ask.ask || this.#been === '')) this.#been = String(scene.at);
    const known = advance(this.#steps, ask);
    if (known) return this.#answerWith(known);
    this.#steps = [];
    this.#show();
  }

  /** The controls and dialogs for what the game waits for. */
  #show(): void {
    const { debug } = this;
    const { ask } = debug;
    if (!ask || this.#name === '') return this.#present();
    const page = this.#page && pageView(this.#page, ask);
    if (!page) this.#page = null;
    const asked = viewOf(ask);
    const view = page ?? (this.#dialogs ? asked : null);
    const { context, layout, plans } = dockFor(
      ask,
      {
        latch: this.#latch,
        tripping: this.#trip !== null,
        been: this.#been === String(ask.scene?.at),
      },
      asked,
    );
    this.#plans = plans;
    // Buttons of the dock answer as the dialog would.
    this.#open = view ?? asked;
    debug.context = page ? page.id : view ? ask.ask.kind : context;
    debug.prompt = view ? view.sheet.title : promptOf(ask, this.#latch);
    if (view) {
      const same = debug.sheet !== null && this.#shown === view.id && stays(view.id);
      if (!same) this.#sheets++;
      this.#shown = view.id;
      this.#setSheet({ ...view.sheet, id: `${GAME_ID}-${this.#sheets}` });
    } else this.#setSheet(null);
    // Behind a dialog the controls stay as they were, if they are the map's.
    const { kind } = ask.ask;
    if (!view) this.#publish(layout, kind === 'text' || kind === 'count');
    else if (!ask.scene) this.#publish(NO_LAYOUT, false);
    this.#present();
  }

  #setSheet(sheet: GameSheet | null): void {
    if (!sheet && !this.debug.sheet) return;
    this.debug.sheet = sheet;
    this.#host?.emit({ type: 'sheet', sheet });
  }

  #publish(layout: TouchControlLayout, textEntry: boolean): void {
    const host = this.#host!;
    const context = this.debug.context ?? 'starting';
    const text = JSON.stringify([context, layout]);
    if (text !== this.#layout) {
      this.#layout = text;
      host.emit({ type: 'touch-layout', context, layout });
    }
    host.emit({ type: 'input-context', context: { textEntry, mode: context } });
  }

  /** What the canvas shows: on a phone the map, or the window the game has open. */
  get #look(): Look {
    const { ask } = this.debug;
    if (!this.#compact || !ask || this.#name === '') return 'screen';
    return this.#dialogs || ON_MAP.has(ask.ask.kind) ? 'map' : 'window';
  }

  /** What the canvas, the band and the page's own controls leave of each other. */
  #present(): void {
    const { debug } = this;
    const presentation = this.#presentation ?? {
      compact: false,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    };
    const { insets } = presentation;
    const ask = this.#name === '' ? null : debug.ask;
    const look = this.#look;
    const map = look === 'map' && ask?.scene != null;
    const band = this.#band?.show(map ? ask : null, this.#latch, presentation) ?? 0;
    const size = `${window.innerWidth} ${window.innerHeight}`;
    if (this.#below.size !== size) this.#below = { size, height: 0 };
    if (debug.context === 'map') this.#below.height = Math.max(this.#below.height, insets.bottom);
    const below = map ? Math.max(insets.bottom, this.#below.height) : insets.bottom;
    this.#view?.show(
      ask,
      look,
      this.#compact ? { ...insets, top: Math.max(insets.top, band), bottom: below } : insets,
    );
  }
}

export function createAdapter(): GameAdapter & { readonly debug: NLarnDebugState } {
  return new NLarnAdapter();
}

const gameModule: GameModule = { createAdapter };
export default gameModule;
