// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Rogue Archive adapter for Umoria.
 *
 * On a desktop the game's own screen of 80 by 24 characters. On a phone the
 * level around the character (view.ts), a band with how the character is and
 * what the game says (band.ts), a dock for the moment (dock.ts), and the
 * game's lists, questions, texts and shops as dialogs (sheets.ts). All of it
 * comes from the data the game sends with every wait (ask.ts); nothing is read
 * off the screen. The game's files are kept in the browser by the worker.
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
  type GameSettingDescriptor,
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
import { distance, dockFor, foes } from './dock.ts';
import { MEMORY_FILE, NAME, SAVE_SUFFIX, SCORES_FILE } from './files.ts';
import {
  code,
  commandsFor,
  directed,
  directionKey,
  directionOf,
  ESCAPE,
  keyCode,
  keyDirection,
  keyOf,
  OWN,
  plan,
  repeated,
  RETURN,
  SPACE,
  textCodes,
  towards,
  type Direction,
  type Plan,
  type Step,
} from './input.ts';
import { advance } from './items.ts';
import type { Download, FromWorker, SavedGame, ToWorker } from './protocol.ts';
import { pageView, replyTo, viewOf, type Page, type Reply, type View } from './sheets.ts';
import { firstStep, nearest, symbolAt } from './travel.ts';
import { MapView } from './view.ts';

export const GAME_ID = 'umoria';
const REPLY_MS = 15_000;
/** An answered dialog stays this long for the next one, so that nothing flickers. */
const LONG_MS = 250;
/** Between the steps of a walk: it can be seen, and stopped. */
const STEP_MS = 45;
/** The character whose game the browser closed: it goes on by itself. */
const PLAYING = 'umoria:playing';
/** Where there is no map: the dialogs have their own buttons. */
const NO_LAYOUT: TouchControlLayout = { actions: [], palette: [] };

const MORE_SETTING = {
  key: 'more',
  label: 'More (-more-)',
  description:
    'The original stops after a full line of messages until you press Space. Without that, all messages of a turn are shown together.',
  options: [
    { value: 'auto', label: 'Go on by itself on phones' },
    { value: 'pass', label: 'Go on by itself' },
    { value: 'wait', label: 'Wait, as the original' },
  ],
  default: 'auto',
  appliesOn: 'immediately',
} as const satisfies GameSettingDescriptor;

const COLOR_SETTING = {
  key: 'colours',
  label: 'Colours',
  description: 'The original has one colour. Creatures, stairs, doors and things can have their own.',
  options: [
    { value: 'auto', label: 'By kind on phones' },
    { value: 'always', label: 'By kind' },
    { value: 'never', label: 'One, as the original' },
  ],
  default: 'auto',
  appliesOn: 'immediately',
} as const satisfies GameSettingDescriptor;

/** What the game shows on its map; for everything else it draws a screen of its own, or a list. */
const ON_MAP = new Set<Kind>(['command', 'more', 'look', 'direction', 'notice', 'map', 'count']);
/** Dialogs that are the same one while they change. */
const STAYS = new Set(['options', 'roll', 'bag', 'store']);

/** A walk of many steps to one square. */
interface Walk {
  to: readonly [number, number];
  /** The moment before the last step, to see whether anything has happened. */
  hp: number;
  at: string;
  symbol: number;
  seen: number;
}

export interface UmoriaDebugState {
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
  walking: boolean;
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
  /** What is known of the level, a line for each row. */
  levelText(): string;
  /** A square of the level on the page, if it is shown. */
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

class UmoriaAdapter implements GameAdapter {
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
  readonly touchLayout = NO_LAYOUT;
  readonly settings = [SHEET_SETTING, MORE_SETTING, COLOR_SETTING];
  readonly nativeSaveExtensions = [SAVE_SUFFIX];
  readonly resumeHint =
    'The game is kept as you play and goes on where it was next time. Save (Ctrl+X) ends the session as in the original; the character is then on the start screen.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #view: MapView | null = null;
  #band: Band | null = null;
  #start: StartScreen | null = null;
  #presentation: Presentation | null = null;
  #started = false;
  #menus: unknown = SHEET_SETTING.default;
  #more: unknown = MORE_SETTING.default;
  #colors: unknown = COLOR_SETTING.default;
  /** The character who plays; empty on the start screen. */
  #name = '';
  /** The game was opened to go on with it. */
  #continuing = false;
  /** The controls as the shell last got them. */
  #layout = '';
  /** The most the page's buttons covered at this size, so that the map stays where it is. */
  #below = { size: '', height: 0 };
  /** What the game will be told as soon as it asks. */
  #steps: Step[] = [];
  /** What the dock's buttons for this moment do. */
  #plans: Record<string, Plan> = {};
  /** Run or Tunnel was chosen; the direction is still to come. */
  #latch: string | null = null;
  /** A page of the adapter's own is open (sheets.ts); the game does not know of it. */
  #page: Page | null = null;
  /** The dialog that is open, and what its answers do. */
  #open: View | null = null;
  #sheets = 0;
  /** The wait that has its answer; the game has not gone on yet. */
  #answered = 0;
  /** What the last answer was about. */
  #subject: string | null = null;
  /** The list of scores was asked for. */
  #scores = false;
  #walk: Walk | null = null;
  #stepping: ReturnType<typeof setTimeout> | undefined;
  /** The game's last screen was not its map. */
  #covered = false;
  /** Entries of the message log so far. */
  #logged = 0;
  #release: () => void = () => {};
  #stopped: Promise<void> | null = null;
  #lastId = 0;
  readonly #replies = new Map<number, (message: Extract<FromWorker, { type: 'done' }>) => void>();

  readonly debug: UmoriaDebugState = {
    context: null,
    prompt: null,
    ask: null,
    sheet: null,
    saves: [],
    waits: 0,
    inGame: false,
    messages: [],
    walking: false,
    storedAt: 0,
    kept: 0,
    problem: null,
    seed: null,
    text: () => {
      const { ask } = this.debug;
      const { hp, mana, exp } = ask?.status ?? {};
      return JSON.stringify([ask?.ask, ask?.scene, hp, mana, exp, this.debug.messages.length]);
    },
    screenText: () => this.#view?.screenText() ?? '',
    rowText: (y) => this.#view?.rowText(y) ?? '',
    levelText: () => {
      const { characters, width, height } = this.#view?.level ?? {
        characters: new Uint8Array(),
        width: 0,
        height: 0,
      };
      return Array.from({ length: height }, (_, y) =>
        String.fromCharCode(...characters.slice(y * width, (y + 1) * width)).replaceAll('\0', ' '),
      ).join('\n');
    },
    squareToClient: (x, y) => this.#view?.squareToClient(x, y) ?? null,
  };

  async initialize(
    host: GameHost,
    { mount, runtime, runtimeBaseUrl, settings, signal }: InitializeOptions,
  ): Promise<void> {
    this.#host = host;
    this.#menus = settings[SHEET_SETTING.key] ?? SHEET_SETTING.default;
    this.#more = settings[MORE_SETTING.key] ?? MORE_SETTING.default;
    this.#colors = settings[COLOR_SETTING.key] ?? COLOR_SETTING.default;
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
        if (message.type === 'ready') {
          this.debug.saves = message.saves;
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
        glue: download('umoria.mjs'),
        wasm: download('umoria.wasm'),
        data: download('umoria-data.data'),
      });
    });
    if (signal.aborted) return;
    this.#view = new MapView(mount);
    this.#band = new Band(
      mount,
      () => this.#command('character'),
      (command) => host.emit({ type: 'shell-command', command }),
    );
    this.#start = new StartScreen(mount, {
      title: 'Umoria',
      subtitle: 'The Dungeons of Moria · 5.7.15',
      hint: 'Your game is kept when you leave, and goes on where it was. Death is final, as in the original.',
      onNew: (name) => this.#launch(name, false),
      onContinue: (name) => this.#launch(name, true),
      namePattern: NAME,
    });
    this.#present();
    this.#release = attachGestures(this.#view.canvas, {
      tap: (x, y) => this.#tap(x, y),
      longPress: (x, y) => this.#lookAt(x, y),
      pan: (dx, dy) => this.#view?.pan(dx, dy),
      pinch: (factor) => this.#view?.pinch(factor),
    });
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
    this.#continuing = restore;
    this.#clearPlans();
    this.#band?.forget();
    this.#answered = 0;
    this.#covered = false;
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
        this.#send(textCodes(input.text));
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
    if (key === SHEET_SETTING.key) this.#menus = value;
    else if (key === MORE_SETTING.key) this.#more = value;
    else if (key === COLOR_SETTING.key) this.#colors = value;
    else return;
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

  /** A character gets a free name; the scores and what was learnt about monsters are one file each. */
  replacesOnImport(path: string): boolean {
    return path === SCORES_FILE || path === MEMORY_FILE;
  }

  /** Once: whoever starts the game may stop it as well as the shell. */
  shutdown(): Promise<void> {
    if (this.#worker) this.#stopped ??= this.#stop(this.#worker);
    return this.#stopped ?? Promise.resolve();
  }

  async #stop(worker: Worker): Promise<void> {
    clearTimeout(this.#stepping);
    await this.persist().catch((error: unknown) =>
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

  /** With the keys of the set the player has chosen. */
  get commands() {
    return commandsFor(this.#roguelike);
  }

  get #roguelike(): boolean {
    return this.debug.ask?.status?.roguelike ?? false;
  }

  #key(input: Extract<GameInput, { type: 'key' }>): void {
    const { ask } = this.debug;
    // The adapter's own page: the shell has closed it if it was Escape.
    if (this.#page && this.#open) return;
    this.#clearPlans();
    const kind = ask?.ask.kind;
    const direction =
      kind === 'command' || kind === 'direction' || (ask?.ask.kind === 'count' && ask.ask.command)
        ? keyDirection(input)
        : null;
    if (direction !== null) {
      const { shift, ctrl } = input.modifiers;
      const id = kind === 'direction' ? null : ctrl ? OWN.tunnel : shift ? OWN.run : null;
      if (id && direction !== 5) this.#run(directed(id, direction, this.#roguelike));
      else this.#send([directionKey(direction, this.#roguelike)]);
      return;
    }
    const key = keyCode(input);
    // As typed: a fast player is ahead of the game.
    if (key !== null) this.#send([key]);
  }

  /**
   * On the map: beside the character a step, which is also an attack, and what
   * one does with a door, a trap or rubble; farther away a walk there.
   */
  #tap(x: number, y: number): void {
    const { ask } = this.debug;
    if (!ask) return;
    const { kind } = ask.ask;
    if (this.#walk) return this.#stopWalk();
    if (kind === 'more' || kind === 'look' || kind === 'notice' || kind === 'map')
      return this.#command('space');
    const { scene } = ask;
    const square = this.#view?.clientToSquare(x, y);
    if (!square || !scene) return;
    const direction = towards(scene.at, square);
    if (kind === 'direction' || (kind === 'command' && this.#latch !== null)) {
      if (direction !== 5) this.#move(direction);
      return;
    }
    if (kind !== 'command') return;
    this.#clearPlans();
    if (direction === 5) this.#answerKeys([keyOf('stay', this.#roguelike)!]);
    else if (distance(scene.at, { x: square[0], y: square[1] }) > 1) this.#walkTo(square);
    else this.#step(direction, square);
  }

  /** One step, or what has to be done first. */
  #step(direction: Direction, [x, y]: readonly [number, number]): void {
    const level = this.#view?.level;
    const symbol = level ? String.fromCharCode(symbolAt(level, x, y)) : '';
    const roguelike = this.#roguelike;
    const first = { '+': 'open', '^': 'disarm', ':': OWN.tunnel }[symbol];
    if (first)
      this.#run(repeated(first === OWN.tunnel ? 99 : 20, directed(first, direction, roguelike), roguelike));
    else this.#answerKeys([directionKey(direction, roguelike)]);
  }

  /** A long press looks that way. */
  #lookAt(x: number, y: number): void {
    const { ask } = this.debug;
    const square = this.#view?.clientToSquare(x, y);
    if (ask?.ask.kind !== 'command' || !square || !ask.scene) return;
    const direction = towards(ask.scene.at, square);
    this.#clearPlans();
    if (direction === 5) this.#command('look');
    else this.#run(directed('look', direction, this.#roguelike));
  }

  #move(direction: Direction): void {
    const { ask } = this.debug;
    if (!ask) return;
    const latch = this.#latch;
    this.#clearPlans();
    if (latch !== null && ask.ask.kind === 'command' && direction !== 5)
      this.#run(directed(latch, direction, this.#roguelike));
    else this.#answerKeys([directionKey(direction, this.#roguelike)]);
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
    const direction = directionOf(id);
    if (direction !== null) return this.#move(direction);
    // What the game says in between does not change what comes next.
    if (id === 'space' && kind === 'more') return this.#answerKeys([SPACE]);
    const planned = this.#plans[id];
    const latched = this.#latch !== null;
    const walked = this.#walk !== null;
    this.#clearPlans();
    if (id === 'escape' && (latched || walked) && kind === 'command') return this.#show();
    if (planned) return this.#run(planned);
    if (kind === 'command' && this.#own(id, ask)) return;
    // An empty list is not shown by the game.
    this.#scores = id === 'scores' && kind === 'command';
    const key = keyOf(id, this.#roguelike);
    if (key !== null) this.#answerKeys([key]);
  }

  /** The page's own commands, and those it has a better list for than the game. */
  #own(id: string, { scene, status }: Ask): boolean {
    if (!scene || !status) return false;
    const level = this.#view?.level;
    switch (id) {
      case OWN.run:
      case OWN.tunnel:
        this.#latch = id;
        this.#show();
        return true;
      case OWN.attack: {
        const [foe] = foes(scene);
        if (foe && distance(scene.at, foe) <= 1)
          this.#answerKeys([directionKey(towards(scene.at, [foe.x, foe.y]), this.#roguelike)]);
        return true;
      }
      case OWN.toDown:
      case OWN.toUp: {
        const to = level && nearest(level, scene.at, id === OWN.toDown ? '>' : '<');
        if (to) this.#walkTo(to);
        else this.#say(`You know no way ${id === OWN.toDown ? 'down' : 'up'} on this level yet.`);
        return true;
      }
      case OWN.toShop:
        if (status.depth > 0) this.#say('The shops are in the town.');
        else this.#turn({ kind: 'shops' });
        return true;
      case 'messages':
        // The first time the game repeats the last one, the second time it lists them.
        this.#run(
          plan(keyOf(id, this.#roguelike)!, { on: ['command'], keys: [keyOf(id, this.#roguelike)!] }),
        );
        return true;
      case 'inventory':
        return this.#dialogs && this.#turn({ kind: 'bag' });
      case 'character':
        return this.#dialogs && this.#turn({ kind: 'character' });
      case 'cast':
      case 'pray': {
        // Without any the game says why.
        const casts = status.casts === (id === 'cast' ? 'spells' : 'prayers');
        const some = scene.books.some(({ spells }) => spells.length > 0);
        return this.#dialogs && casts && some && this.#turn({ kind: 'spells' });
      }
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
    if ('walk' in reply) {
      this.#page = null;
      const { scene } = this.debug.ask ?? {};
      const level = this.#view?.level;
      const to = scene && level && nearest(level, scene.at, reply.walk);
      if (to) this.#walkTo(to);
      // On its doorstep already.
      else this.#answerKeys([keyOf('stay', this.#roguelike)!]);
      this.#show();
      return;
    }
    const { ask } = this.debug;
    this.#page = null;
    if (ask) {
      this.#answered = ask.wait;
      if (ask.scene) setTimeout(() => this.#clearTheWay(ask.wait), LONG_MS);
    }
    if ('plan' in reply) this.#run(reply.plan);
    else this.#answerKeys(reply.keys);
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
    this.#latch = null;
    this.#endWalk();
  }

  #run({ keys, then }: Plan): void {
    this.#steps = [...then];
    this.#answerKeys(keys);
  }

  /** For the question at hand, and no other. */
  #answerKeys(keys: readonly number[]): void {
    const { ask } = this.debug;
    if (!ask) return;
    if (ask.ask.kind === 'item') {
      const list = ask.ask.list === 'worn' ? ask.scene?.worn : ask.scene?.pack;
      this.#subject = list?.[keys[0]! - 97]?.text ?? this.#subject;
    }
    this.#send(keys, ask.wait);
  }

  // -------------------------------------------------------------------------
  // Walking

  #walkTo(to: readonly [number, number]): void {
    const { ask } = this.debug;
    const level = this.#view?.level;
    const { scene, status } = ask ?? {};
    if (!ask || !level || !scene || !status) return;
    if (firstStep(level, scene.at, to, scene.monsters) === null) return this.#say('You know no way there.');
    this.#walk = { to, hp: status.hp, at: '', symbol: 0, seen: scene.monsters.length };
    this.debug.walking = true;
    this.#nextStep(ask);
  }

  #stopWalk(): void {
    this.#endWalk();
    this.#show();
  }

  #endWalk(): void {
    clearTimeout(this.#stepping);
    this.#walk = null;
    this.debug.walking = false;
  }

  /** The player's turn, on the way: one step more, unless something has happened. */
  #goOn(ask: Ask): boolean {
    const walk = this.#walk;
    if (!walk) return false;
    const { scene, status, messages } = ask;
    if (ask.ask.kind !== 'command' || !scene || !status) {
      this.#endWalk();
      return false;
    }
    const level = this.#view?.level;
    const near = scene.monsters.some((creature) => distance(scene.at, creature) <= 1);
    // In the town people come and go, and most of them only look.
    const company = status.depth === 0 ? near : scene.monsters.length > walk.seen || near;
    const [x, y] = walk.to;
    const stuck = walk.at === String(scene.at) && (!level || walk.symbol === symbolAt(level, x, y));
    const there = x === scene.at[0] && y === scene.at[1];
    if (messages.length > 0 || status.hp < walk.hp || company || stuck || there) {
      this.#endWalk();
      return false;
    }
    walk.hp = status.hp;
    walk.seen = scene.monsters.length;
    // The map is drawn, and a tap can stop it.
    this.#stepping = setTimeout(() => this.#nextStep(ask), STEP_MS);
    return true;
  }

  #nextStep({ scene, wait }: Ask): void {
    const walk = this.#walk;
    const level = this.#view?.level;
    if (!walk || !level || !scene || this.debug.ask?.wait !== wait) return;
    const direction = firstStep(level, scene.at, walk.to, scene.monsters);
    if (direction === null) return this.#stopWalk();
    walk.at = String(scene.at);
    walk.symbol = symbolAt(level, ...walk.to);
    const [x, y] = scene.at;
    const next: [number, number] = [x + ((direction - 1) % 3) - 1, y + 1 - Math.floor((direction - 1) / 3)];
    const last = next[0] === walk.to[0] && next[1] === walk.to[1];
    // A trap on the only way is walked over, not taken apart; the player saw it.
    if (symbolAt(level, ...next) === code('^') && !last)
      this.#answerKeys([directionKey(direction, this.#roguelike)]);
    else {
      // Opening a door leaves the character where it was.
      if (symbolAt(level, ...next) === code('+')) walk.at = '';
      this.#step(direction, next);
    }
  }

  // -------------------------------------------------------------------------
  // The worker

  /** Without `wait`: as typed, for whatever is asked next. */
  #send(keys: readonly number[], wait?: number): void {
    if (keys.length > 0) this.#post({ type: 'keys', keys, ...(wait === undefined ? {} : { wait }) });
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
      case 'level':
        this.#view?.setLevel(message);
        break;
      case 'ask':
        this.#onAsk(JSON.parse(message.json) as Ask);
        break;
      case 'stored':
        this.debug.storedAt = message.at;
        this.debug.kept = message.wait;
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
    const played = debug.ask?.status != null || debug.inGame;
    Object.assign(debug, { saves, ask: null, inGame: false });
    this.#setSheet(null);
    this.#showStart(
      saved
        ? `${name} is saved.`
        : played
          ? `${name}’s story is over. What was learnt about monsters helps the next character.`
          : undefined,
    );
  }

  #onAsk(ask: Ask): void {
    const host = this.#host!;
    const { debug } = this;
    const { kind } = ask.ask;
    Object.assign(debug, { ask, inGame: ask.status !== null });
    debug.waits++;
    // The name in the browser's memory: this game is one that works.
    if (ask.kept && remembered() !== this.#name) remember(this.#name);
    if (ask.dead) remember(null);
    // The last message once more, which the player asked for (Ctrl+P), is no new one.
    ask.messages = ask.messages.filter((text) => text !== '>' && text !== `>${debug.messages.at(-1)}`);
    const said = [...(ask.history ?? []), ...ask.messages];
    debug.messages.push(...ask.messages);
    if (ask.history || said.length > 0) {
      if (ask.history) this.#logged = 0;
      host.emit({
        type: 'message-log',
        reset: ask.history !== undefined,
        entries: said.map((text) => ({ id: ++this.#logged, runs: [{ text }] })),
      });
    }
    this.#band?.hear(ask);
    if (kind !== 'more' && kind !== 'yesno') this.#covered = !ON_MAP.has(kind);
    if (kind !== 'yesno' && kind !== 'more') this.#subject = kind === 'command' ? null : this.#subject;

    if (this.#scores && kind === 'command') this.#say('Nobody is in the list of scores yet.');
    this.#scores = false;
    const known = this.#knownAnswer(ask);
    if (known) return this.#answerKeys(known);
    if (this.#goOn(ask)) {
      // Only the map changes.
      this.#present();
      return;
    }
    this.#show();
  }

  /** What was going to be answered anyway: commands of several keys, and what only a terminal needs. */
  #knownAnswer(ask: Ask): readonly number[] | null {
    const question = ask.ask;
    switch (question.kind) {
      case 'more':
        if (ask.dead || question.lines) return null;
        return this.#continuing || this.#more === 'pass' || (this.#more !== 'wait' && this.#compact)
          ? [SPACE]
          : null;
      case 'text':
        // The start screen asked for it.
        if (question.about === 'name' && ask.status === null) return [...textCodes(this.#name), RETURN];
        break;
      case 'splash':
        if ((this.#dialogs || this.#continuing) && ask.status === null) return [SPACE];
        break;
      case 'character':
        // The game shows it to who comes back; a page that was closed goes on where it was.
        if (this.#continuing) return [ESCAPE];
        break;
      case 'command':
        this.#continuing = false;
        break;
      default:
    }
    const keys = advance(this.#steps, ask);
    if (keys === null) this.#steps = [];
    return keys;
  }

  /** The controls and dialogs for what the game waits for. */
  #show(): void {
    const { debug } = this;
    const { ask } = debug;
    if (!ask || this.#name === '') return this.#present();
    const level = this.#view?.level ?? null;
    const known = (symbol: string) =>
      Boolean(
        level && ask.scene && (nearest(level, ask.scene.at, symbol) || ask.scene.here?.text.includes(symbol)),
      );
    const page = this.#page && pageView(this.#page, ask, known);
    if (!page) this.#page = null;
    const asked = viewOf(ask, { subject: this.#subject, covered: this.#covered });
    const view = page ?? (this.#dialogs ? asked : null);
    const { context, layout, plans } = dockFor(ask, level, this.#latch, page ? null : asked);
    this.#plans = plans;
    // Buttons of the dock answer as the dialog would.
    this.#open = view ?? asked;
    debug.context = page ? page.id : view ? ask.ask.kind : context;
    debug.prompt = view ? view.sheet.title : promptOf(ask, this.#latch);
    if (view) {
      const before = debug.sheet;
      const same = before !== null && this.#shown === view.id && STAYS.has(view.id);
      if (!same) this.#sheets++;
      this.#shown = view.id;
      this.#setSheet({ ...view.sheet, id: `${GAME_ID}-${this.#sheets}` });
    } else this.#setSheet(null);
    // Behind a dialog the controls stay as they were, if they are the map's.
    const { kind } = ask.ask;
    if (!view) this.#publish(layout, kind === 'text' || kind === 'haggle' || kind === 'symbol');
    else if (!ask.scene) this.#publish(NO_LAYOUT, false);
    this.#present();
  }

  /** The kind of the dialog that is open. */
  #shown = '';

  #setSheet(sheet: GameSheet | null): void {
    if (!sheet && !this.debug.sheet) return;
    this.debug.sheet = sheet;
    this.#host?.emit({ type: 'sheet', sheet });
  }

  #publish(layout: TouchControlLayout, textEntry: boolean): void {
    const host = this.#host!;
    const context = this.debug.context ?? 'starting';
    const text = JSON.stringify([context, layout, this.#roguelike]);
    if (text !== this.#layout) {
      this.#layout = text;
      host.emit({ type: 'touch-layout', context, layout });
    }
    host.emit({ type: 'input-context', context: { textEntry, mode: context } });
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
    const kind = ask?.ask.kind;
    // A list or a page of the game's own is over the map.
    const covered = !this.#dialogs && this.#covered;
    const level = this.#compact && ask?.scene != null && !covered;
    const band = this.#band?.show(level ? ask : null, this.#latch, presentation) ?? 0;
    const size = `${window.innerWidth} ${window.innerHeight}`;
    if (this.#below.size !== size) this.#below = { size, height: 0 };
    if (debug.context === 'map') this.#below.height = Math.max(this.#below.height, insets.bottom);
    const below = level ? Math.max(insets.bottom, this.#below.height) : insets.bottom;
    this.#view?.show(
      ask,
      {
        level,
        whole: kind === 'map',
        colors: this.#colors === 'always' || (this.#colors !== 'never' && this.#compact),
      },
      this.#compact ? { ...insets, top: Math.max(insets.top, band), bottom: below } : insets,
    );
  }
}

export function createAdapter(): GameAdapter & { readonly debug: UmoriaDebugState } {
  return new UmoriaAdapter();
}

const gameModule: GameModule = { createAdapter };
export default gameModule;
