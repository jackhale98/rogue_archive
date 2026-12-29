// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Rogue Archive adapter for IVAN.
 *
 * First version: the engine's picture on a canvas (on a phone the part of it
 * around the character), keys, a plain set of touch buttons, and the game's
 * files kept in the browser. What the game asks arrives as data with every
 * wait (ask.ts); the native dialogs that are to be made of it are described in
 * docs/games/ivan-feasibility.md.
 */
import {
  GAME_API_VERSION,
  SHELL_COMMAND,
  type GameAdapter,
  type GameExitPrompt,
  type GameHost,
  type GameInput,
  type GameModule,
  type InitializeOptions,
  type Presentation,
  type SaveFile,
  type TouchControlLayout,
} from '@rogue-archive/game-api';
import { attachGestures } from '@rogue-archive/term-view';
import type { Ask } from './ask.ts';
import {
  COMMANDS,
  PALETTE,
  clickEvent,
  commandEvent,
  keyToEvent,
  markEvent,
  textToEvents,
  type EngineEvent,
} from './input.ts';
import type { Download, FromWorker, ToWorker } from './protocol.ts';
import { Screen } from './screen.ts';

export const GAME_ID = 'ivan';
const REPLY_MS = 15_000;
/** How long the start waits for the shell to say how the game is shown. */
const PRESENTATION_MS = 1000;
/** On a phone the window holds 64 by 64 squares: most levels whole. */
const PHONE_WINDOW = { width: 1152, height: 1200 };

const PAD: TouchControlLayout['directionPad'] = {
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  center: 'wait',
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
};
const MORE = { command: SHELL_COMMAND.palette, label: 'More' };
const TYPE = { command: SHELL_COMMAND.keyboard, label: 'Type' };
const MAP_ACTIONS = ['pick-up', 'descend', 'go', 'inventory', 'equipment', 'look', 'chat', MORE];
const ASK_ACTIONS = ['enter', 'escape', 'space', 'yes', 'no', TYPE];

export interface IvanDebugState {
  /** What the game waits for (ask.ts), and everything that came with it. */
  context: Ask['ask']['kind'] | null;
  ask: Ask | null;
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
  /** A square of the level on the page, if it is shown. */
  squareToClient(x: number, y: number): { x: number; y: number } | null;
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
  readonly touchLayout: TouchControlLayout = { directionPad: PAD, actions: MAP_ACTIONS, palette: PALETTE };
  readonly resumeHint =
    'The game is kept as you play: next time, choose Continue Game. Save and leave (S) ends the session as in the original.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #screen: Screen | null = null;
  #presentation: Presentation | null = null;
  #started = false;
  #opening: ReturnType<typeof setTimeout> | undefined;
  #context = '';
  #release: () => void = () => {};
  #lastId = 0;
  readonly #replies = new Map<number, (message: Extract<FromWorker, { type: 'done' }>) => void>();

  readonly debug: IvanDebugState = {
    context: null,
    ask: null,
    waits: 0,
    inGame: false,
    messages: [],
    storedAt: 0,
    kept: 0,
    problem: null,
    squareToClient: (x, y) => this.#screen?.squareToClient(x, y) ?? null,
  };

  async initialize(
    host: GameHost,
    { mount, runtime, runtimeBaseUrl, signal }: InitializeOptions,
  ): Promise<void> {
    this.#host = host;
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
    this.#screen.present(this.#presentation);
    this.#release = attachGestures(this.#screen.canvas, { tap: (x, y) => this.#tap(x, y) });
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
    let events: readonly (EngineEvent | null)[] = [];
    if (input.type === 'key') events = [keyToEvent(input, this.debug.context === 'text')];
    else if (input.type === 'text') events = textToEvents(input.text);
    else if (input.type === 'command') events = [commandEvent(input.commandId)];
    const known = events.filter((event) => event !== null);
    if (known.length > 0) this.#post({ type: 'events', events: known });
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#screen?.present(presentation);
    if (this.#opening !== undefined) this.#open();
  }

  setVisible(visible: boolean): void {
    this.#post({ type: 'visible', visible });
  }

  exitPrompt(): GameExitPrompt | null {
    if (!this.debug.inGame) return null;
    return {
      message:
        this.debug.problem === null
          ? 'Your game is kept as it is. Next time, choose Continue Game.'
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

  async shutdown(): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    clearTimeout(this.#opening);
    await this.persist().catch((error: unknown) =>
      this.#host?.logger.warn('The game was not stored before it stopped', error),
    );
    this.#worker = null;
    worker.terminate();
    this.#release();
    this.#screen?.destroy();
    this.#screen = null;
  }

  // -------------------------------------------------------------------------

  /** Beside the character: a step. Farther away: the game's own way there. Looking: look there. */
  #tap(x: number, y: number): void {
    const { ask } = this.debug;
    const kind = ask?.ask.kind;
    if (!ask || (kind !== 'command' && kind !== 'direction' && kind !== 'position')) return;
    const square = this.#screen?.clientToSquare(x, y);
    if (!square) return;
    const event = kind === 'position' ? markEvent : clickEvent;
    this.#post({ type: 'events', events: [event(ask.wait, ...square)] });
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
        this.#screen?.update(message.width, message.height, message.rects, message.pixels);
        break;
      case 'ask':
        this.#onAsk(JSON.parse(message.json) as Ask);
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

  #onAsk(ask: Ask): void {
    const host = this.#host!;
    const { debug } = this;
    const newGame = ask.status !== null && !debug.inGame;
    debug.ask = ask;
    debug.context = ask.ask.kind;
    debug.waits++;
    debug.inGame = ask.status !== null;
    debug.messages.push(...ask.messages.map(({ text }) => text));
    this.#screen?.look(ask);
    if (newGame || ask.messages.length > 0)
      host.emit({
        type: 'message-log',
        reset: newGame,
        entries: ask.messages.map(({ n, times, text }) => ({
          id: n,
          runs: [{ text: times > 1 ? `${text} (x${times})` : text }],
        })),
      });
    const context = ask.ask.kind;
    if (context === this.#context) return;
    this.#context = context;
    host.emit({
      type: 'input-context',
      context: { textEntry: context === 'text' || context === 'number', mode: context },
    });
    const onMap = context === 'command' || context === 'direction' || context === 'position';
    host.emit({
      type: 'touch-layout',
      context,
      layout: {
        directionPad: PAD,
        actions: context === 'command' ? MAP_ACTIONS : ASK_ACTIONS,
        palette: onMap ? PALETTE : [],
      },
    });
  }
}

export function createAdapter(): GameAdapter & { readonly debug: IvanDebugState } {
  return new IvanAdapter();
}

const gameModule: GameModule = { createAdapter };
export default gameModule;
