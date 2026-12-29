// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * Rogue Archive adapter for Cataclysm: Dark Days Ahead.
 *
 * Upstream's own web build (make NATIVE=emscripten) runs on the page: SDL 2
 * draws into a canvas with WebGL, and the browser suspends the game's blocking
 * loop while it waits (JSPI, JavaScript Promise Integration). The adapter
 * downloads and verifies the runtime and the game data, gives the game a
 * canvas, feeds it keys (synthetic key events on a private element SDL
 * listens to, so the shell decides what reaches the game), and reads what the
 * port reports: the state of the game (port/rogue-archive-web.cpp) and what it
 * asks the player for (port/rogue-archive-ui.cpp). From the latter come the
 * sheets that show the game's menus and questions on a phone (ui.ts), and
 * the buttons there (input.ts). view.ts places the canvas on a phone's screen,
 * hud.ts shows what is then off it.
 *
 * Saves: upstream's web build mounts the game's user directory
 * (/home/web_user/.cataclysm-dda: config, worlds, saves) on IndexedDB itself
 * and writes it back after the game writes files. When the page is hidden the
 * game saves, as upstream's Android build does in the background, and the
 * adapter stores the files at once: a phone may close a hidden page. A game
 * continues from where it was last saved.
 */
import {
  GAME_API_VERSION,
  type GameAdapter,
  type GameExitPrompt,
  type GameHost,
  type GameInput,
  type GameModule,
  type GameSettingDescriptor,
  type InitializeOptions,
  type LogEntry,
  type Presentation,
  type RuntimeFile,
  type SaveFile,
  type GameSheet,
  type GameSheetAnswer,
  SHEET_SETTING,
  wantsSheets,
} from '@rogue-archive/game-api';
import { FileStore } from './file-store.ts';
import { HeldAnswers } from './held-answers.ts';
import { Hud } from './hud.ts';
import {
  ALSO,
  CDDA_COMMANDS,
  CDDA_TOUCH_LAYOUT,
  controlsFor,
  findCommand,
  strokeFor,
  strokeForInput,
  type CddaContext,
  type KeyStroke,
} from './input.ts';
import { detectContext, parseState, TimePassing, type CddaState } from './state.ts';
import {
  ALL_COMMANDS,
  CHOOSE,
  commandsSheet,
  DO,
  engineAnswer,
  IGNORE_REPORT,
  parseUi,
  reportSheet,
  runsOf,
  sheetFor,
  TAB,
  statusSheet,
  tabSheet,
  stripTags,
  type CddaUi,
} from './ui.ts';
import {
  aimingText,
  besideTheMap,
  canvasSize,
  DESCRIBED,
  describedText,
  directionPrompt,
  legendColumns,
  legendText,
  mapCanvasSize,
  place,
  shownFor,
  type Area,
  type Shown,
  type Sidebar,
} from './view.ts';
import { attachGestures } from '@rogue-archive/term-view';

export { stripTags };

const GAME_ID = 'cataclysm-dda';
/** Upstream's user directory on the web (USE_HOME_DIR; main.cpp mount_idbfs). */
const HOME = '/home/web_user/.cataclysm-dda';
/** SDL listens for keys on this element only (SDL_EMSCRIPTEN_KEYBOARD_ELEMENT). */
const KEY_ELEMENT_ID = 'ra-cdda-keys';
const POLL_MS = 200;
const LOG_LINES = 200;
/** Messages shown over the map on a phone. */
const HUD_MESSAGES = 3;
/** At most one look at the game this often while it waits again and again. */
const LOOK_MS = 40;
/** The game counts as busy after this long without waiting for the player. */
const BUSY_MS = 700;
const OWN_SHEET = 'cdda:own';
/** The game's zoom (its tileset_zoom) at first, and the smallest worth having on a phone. */
const USUAL_TILES = 16;
/** The overmap's tiles are half as large as the map's, and names of places are written on it. */
const OVERMAP_ZOOM = 1.5;
const SMALLEST_TILES = 8;
/** Fingers this much closer or further apart change it by one step. */
const GAME_ZOOM_AT = 1.4;
const PINCH_ENDS_MS = 300;
/** Sent as key presses rather than answers: the game opens the list of keys from the key itself. */
const PRESSED: Readonly<Record<string, KeyStroke>> = { HELP_KEYBINDINGS: strokeFor('?')! };
/** Height of the shell's tools over the game on a phone, with their margins (CSS px). */
const TOOLS = 52;
/**
 * Letters no taller than this, with their spacing, get the button that makes
 * them larger (CSS px). A phone on its side has larger ones already, and no
 * place for the button that is not over the game's.
 */
const SMALL_TEXT = 12;

interface CddaModule {
  /** Runs main(); resolves only when the game exits. */
  callMain(args: string[]): Promise<unknown>;
  FS: {
    readdir(path: string): string[];
    stat(path: string): { mode: number; mtime: Date | number };
    isFile(mode: number): boolean;
    isDir(mode: number): boolean;
    readFile(path: string): Uint8Array;
    writeFile(path: string, data: Uint8Array): void;
    mkdirTree(path: string): void;
    syncfs(populate: boolean, callback: (err: unknown) => void): void;
  };
  ENV: Record<string, string>;
  UTF8ToString(ptr: number): string;
  _ra_state(): number;
  _ra_map_alone(alone: number): void;
  _ra_heap_used(): number;
  _ra_screen_text(): number;
  _ra_messages(count: number): number;
  _ra_message_count(): number;
  _ra_stop(): void;
  _ra_ui(): number;
  _ra_hud(): number;
  _ra_sidebar(): number;
  _ra_save(): number;
  _ra_saving(): number;
  _ra_answer_choice(screen: number, index: number): number;
  _ra_answer_count(screen: number, index: number, count: number): number;
  ccall(name: string, returns: string, types: string[], args: unknown[]): unknown;
  // port/library-page.js
  /** Ends the game's sleep between two looks for input. */
  raWake(): void;
  /** No sleep at all, while the page is being hidden. */
  raHurry?: boolean;
  /** Removes SDL's listeners from the window and document. */
  raRelease(): void;
  /** Takes SDL's resize listener off the window. */
  raResizer(): ((event: Event) => void) | null;
}

type ModuleFactory = (options: Record<string, unknown>) => Promise<CddaModule>;

export interface CddaDebugState {
  context: CddaContext | null;
  /** The keybinding context the game waits in (keybindings.json category), or "". */
  inputContext: string;
  inGame: boolean;
  mainMenu: boolean;
  waiting: boolean;
  player: CddaState['player'] | null;
  state: CddaState | null;
  /** What the game asks the player for (ui.ts). */
  ui: CddaUi | null;
  /** The part of the screen a phone shows. */
  shown: Shown;
  /** The screen as text (curses windows, with ImGui windows' text over them). */
  screenText(): string;
  rowText(y: number): string;
  /** Page coordinates of the centre of a terminal cell. */
  cellToClient(x: number, y: number): { x: number; y: number };
  messages(): string[];
  files(): string[];
  /** Bytes the game has allocated in it now. */
  heapBytes(): number;
  /** The module's linear memory in bytes (it never shrinks: its high-water mark). */
  memoryBytes(): number;
}

function findFile(files: readonly RuntimeFile[], path: string): RuntimeFile {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`Runtime manifest is missing ${path}`);
  return file;
}

async function fetchVerified(
  url: string,
  file: RuntimeFile,
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw Object.assign(new Error(`Could not download ${file.path}.`), { kind: 'network' });
  }
  if (!response.ok || !response.body)
    throw Object.assign(new Error(`Could not download ${file.path} (HTTP ${response.status}).`), {
      kind: 'network',
    });
  const bytes = new Uint8Array(file.size);
  const reader = response.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.length > bytes.length)
      throw Object.assign(new Error(`${file.path} is larger than expected.`), { kind: 'integrity' });
    bytes.set(value, loaded);
    loaded += value.length;
    onProgress(loaded);
  }
  if (loaded !== file.size)
    throw Object.assign(new Error(`${file.path} is incomplete.`), { kind: 'integrity' });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== file.sha256)
    throw Object.assign(new Error(`${file.path} failed its integrity check.`), { kind: 'integrity' });
  return bytes;
}

/**
 * Inflates the gzipped data package straight into one buffer of its final
 * size (the gzip trailer's ISIZE), without the copies Blob and
 * Response.arrayBuffer make (the input, a list of chunks, then the result).
 */
async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
    bytes.byteLength - 4,
    true,
  );
  const out = new Uint8Array(size);
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const reader = input.pipeThrough(new DecompressionStream('gzip')).getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > size)
      throw Object.assign(new Error('The game data is larger than expected.'), { kind: 'integrity' });
    out.set(value, at);
    at += value.length;
  }
  if (at !== size) throw Object.assign(new Error('The game data is incomplete.'), { kind: 'integrity' });
  return out.buffer;
}

/**
 * Records the listeners the glue adds to window and document while it loads,
 * so leaving the game can remove them (SDL's own: raRelease).
 */
class ListenerTracker {
  readonly #added: {
    target: EventTarget;
    type: string;
    listener: EventListenerOrEventListenerObject;
    options?: boolean | AddEventListenerOptions;
  }[] = [];
  readonly #restore: (() => void)[] = [];

  start(): void {
    for (const target of [window, document] as EventTarget[]) {
      const original = target.addEventListener;
      const added = this.#added;
      target.addEventListener = function (
        this: EventTarget,
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) {
        if (listener) added.push({ target: this, type, listener, options });
        original.call(this, type, listener, options);
      };
      this.#restore.push(() => {
        target.addEventListener = original;
      });
    }
  }

  stop(): void {
    for (const restore of this.#restore.splice(0)) restore();
  }

  removeAll(): void {
    this.stop();
    for (const { target, type, listener, options } of this.#added.splice(0))
      target.removeEventListener(type, listener, options);
  }
}

/** The window's resize event, for SDL's listener: it takes only an event whose target is the window. */
export function resizeEvent(): Event {
  const event = new Event('resize');
  Object.defineProperty(event, 'target', { value: window });
  return event;
}

/** Globals upstream's web build sets on window (main.cpp, do_turn.cpp, game.cpp). */
interface UpstreamWindow {
  setFsNeedsSync?: () => void;
  game_unsaved?: boolean;
}

class CataclysmAdapter implements GameAdapter {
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
  readonly commands = CDDA_COMMANDS;
  readonly touchLayout = CDDA_TOUCH_LAYOUT;
  readonly settings: GameSettingDescriptor[] = [
    {
      key: 'display',
      label: 'Display',
      description:
        "Tiles draws the world with Cataclysm's own tileset. Text is the classic character screen, which needs much less memory: try it if the game closes on a phone. Sets the game's Use tiles options each time it starts.",
      options: [
        { value: 'tiles', label: 'Tiles' },
        { value: 'text', label: 'Text (less memory)' },
      ],
      default: 'tiles',
      appliesOn: 'next-launch',
      lowMemory: 'text',
    },
    SHEET_SETTING,
  ];
  #display = 'tiles';
  #menus: string | number = SHEET_SETTING.default ?? 'auto';
  readonly resumeHint =
    'A game continues from its last save. Cataclysm saves now and then as you play, when you leave with Save and leave, and when you switch to another app or tab. Worlds, characters and options stay in this browser.';
  readonly debug: CddaDebugState;

  #host: GameHost | null = null;
  #module: CddaModule | null = null;
  /** The module's linear memory (the module exports it). */
  #memory: WebAssembly.Memory | null = null;
  #root: HTMLDivElement | null = null;
  #canvas: HTMLCanvasElement | null = null;
  /** SDL listens for keys here (not on the page): the shell decides what reaches the game. */
  readonly #keyTarget = document.createElement('div');
  readonly #listeners = new ListenerTracker();
  #sdlResize: ((event: Event) => void) | null = null;
  #hud: Hud | null = null;
  #gestures: HTMLDivElement | null = null;
  #detachGestures: (() => void) | null = null;
  /** The canvas's own size and where it is on the page. */
  #size: { width: number; height: number } | undefined;
  /** The canvas is the map's own (view.ts mapCanvasSize). */
  #mapCanvas = false;
  #shown: Shown = 'all';
  #zoom = 1;
  #pan = { x: 0, y: 0 };
  /** When two fingers last moved. */
  #pinched = 0;
  /** The scale without the fingers' zoom. */
  #fit = 1;
  /**
   * The least the controls have taken of the page's foot, by the page's size:
   * the map does not jump when what the game suggests adds a row of buttons.
   */
  #foot = { page: '', height: 0 };
  /** Which of the game's maps is on show, and the fingers' zoom of each while it is not. */
  #map: 'map' | 'overmap' = 'map';
  readonly #mapZoom = { map: 1, overmap: OVERMAP_ZOOM };
  /** The game's own zoom of its tiles: pixels it draws half a tile at (its tileset_zoom). */
  readonly #gameZoom = { map: USUAL_TILES, overmap: USUAL_TILES };
  /** A phone: the player asked for the sidebar. */
  #sidebar = false;
  /** Where the player was: a view dragged away comes back with a step. */
  #playerAt = '';
  #wheel = 0;
  #ui: CddaUi | null = null;
  #uiJson = '';
  #sheetJson = 'null';
  /** A sheet stands for the screen the game waits in. */
  #sheetUp = false;
  /** The page's own sheet: the commands of this screen, or a tab of the main menu (its number). */
  #own: 'commands' | 'status' | number | null = null;
  /** The game's report of an error, while it is up. */
  #report: GameSheet | null = null;
  #looked = 0;
  #look: ReturnType<typeof setTimeout> | undefined;
  readonly #passing = new TimePassing();
  /** Since when the game has not waited for the player. */
  #busySince = 0;
  #saved: (() => void) | null = null;
  /** Answers given while the game redraws, until it waits again. */
  readonly #answers = new HeldAnswers(() => {
    const mod = this.#module;
    return !mod || this.#stopped || this.#aborted ? '' : mod.UTF8ToString(mod._ra_ui());
  });
  #presentation: Presentation = { compact: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
  #resizeObserver: ResizeObserver | null = null;
  #resizeFrame = 0;
  /** The canvas size SDL was last told about. */
  #sizeSent = '';
  /** SDL measures its canvas as it makes the window: scaled only after that. */
  #started = false;
  #poll: ReturnType<typeof setInterval> | undefined;
  #context: CddaContext | null = null;
  #layoutSignature = '';
  #messageCount = -1;
  #stopped = false;
  #aborted = false;

  constructor() {
    this.debug = {
      context: null,
      inputContext: '',
      inGame: false,
      mainMenu: false,
      waiting: false,
      player: null,
      state: null,
      ui: null,
      shown: 'all',
      screenText: () => this.#screenText(),
      rowText: (y: number) => this.#screenText().split('\n')[y] ?? '',
      cellToClient: (x: number, y: number) => this.#cellToClient(x, y),
      messages: () => this.#readLog().map((entry) => entry.runs.map((run) => run.text).join('')),
      files: () => this.#listFiles().map((file) => file.path),
      heapBytes: () => this.#module?._ra_heap_used() ?? 0,
      memoryBytes: () => this.#memory?.buffer.byteLength ?? 0,
    };
  }

  async initialize(host: GameHost, options: InitializeOptions): Promise<void> {
    this.#host = host;
    const { runtime, runtimeBaseUrl, signal } = options;
    // Before downloading 54 MB: without JSPI the module cannot even start.
    if (typeof WebAssembly === 'undefined' || !('Suspending' in WebAssembly))
      throw Object.assign(
        new Error(
          'Cataclysm needs a newer browser: Safari 27 (iOS 27, iPadOS 27 or macOS), Chrome or Edge 137, or Firefox 153.',
        ),
        { kind: 'unsupported', action: 'Update your browser or your device, then try again.' },
      );
    this.#display = options.settings.display === 'text' ? 'text' : 'tiles';
    this.#menus = String(options.settings[SHEET_SETTING.key] ?? SHEET_SETTING.default ?? 'auto');
    signal.addEventListener('abort', () => void this.shutdown(), { once: true });

    const files = [
      findFile(runtime.files, 'cataclysm-tiles.mjs'),
      findFile(runtime.files, 'cataclysm-tiles.wasm'),
      findFile(runtime.files, 'cataclysm-data.data.gzip'),
    ];
    const total = files.reduce((sum, file) => sum + file.size, 0);
    const loaded = files.map(() => 0);
    const progress = () =>
      host.emit({
        type: 'status',
        status: {
          stage: 'downloading',
          detail: 'Downloading Cataclysm: DDA and its data',
          progress: { loaded: loaded.reduce((a, b) => a + b, 0), total },
        },
      });
    // Each download is let go as soon as it has been used (BUILDING.md,
    // memory): the compressed data once inflated, the glue once imported, the
    // module's bytes once the engine has them, the inflated package once the
    // file system has it.
    // (The compressed data and the glue's text are this function's locals and
    // go with it; `held` gives up the rest as the module takes it.)
    const download = async () => {
      const [glue, wasm, packed] = await Promise.all(
        files.map((file, i) =>
          fetchVerified(new URL(file.path, runtimeBaseUrl).href, file, signal, (n) => {
            loaded[i] = n;
            progress();
          }),
        ),
      );
      if (signal.aborted) return null;
      host.emit({ type: 'status', status: { stage: 'initializing', detail: 'Unpacking the game data' } });
      const data = await gunzip(packed!);
      const glueUrl = URL.createObjectURL(new Blob([glue!], { type: 'text/javascript' }));
      try {
        const factory = ((await import(/* @vite-ignore */ glueUrl)) as { default: ModuleFactory }).default;
        return { factory, wasm: wasm as Uint8Array<ArrayBuffer> | null, data: data as ArrayBuffer | null };
      } finally {
        URL.revokeObjectURL(glueUrl);
      }
    };
    const held = await download();
    if (!held || signal.aborted) return;
    const { factory } = held;

    this.#buildDom(options.mount);
    this.#layout();

    // The game says here that it wrote a file; upstream's main.cpp puts its own there.
    Object.defineProperty(window, 'setFsNeedsSync', {
      configurable: true,
      get: () => () => this.#store.changed(),
      set: () => {},
    });
    window.addEventListener('beforeunload', this.#onBeforeUnload);
    window.addEventListener('keydown', this.#onKeyDown, true);

    const started = performance.now();
    const elapsed = () => Math.round((performance.now() - started) / 1000);
    let failed!: (error: unknown) => void;
    const failure = new Promise<never>((_, reject) => {
      failed = reject;
    });
    this.#listeners.start();
    try {
      this.#module = await Promise.race([
        factory({
          canvas: this.#canvas,
          // The module is compiled here rather than from Module.wasmBinary,
          // which the glue would keep for the page's lifetime (78 MB). The
          // engine copies the bytes when compilation starts.
          instantiateWasm: (
            imports: WebAssembly.Imports,
            receive: (instance: WebAssembly.Instance) => void,
          ) => {
            const bytes = held.wasm!;
            held.wasm = null;
            WebAssembly.instantiate(bytes, imports).then(({ instance }) => {
              this.#memory =
                Object.values(instance.exports).find(
                  (value): value is WebAssembly.Memory => value instanceof WebAssembly.Memory,
                ) ?? null;
              receive(instance);
            }, failed);
            return {};
          },
          locateFile: (path: string) => path,
          // The verified package (the file packager's loader asks for it
          // instead of fetching, once); its LZ4 file system keeps it.
          getPreloadedPackage: () => {
            const inflated = held.data;
            held.data = null;
            return inflated;
          },
          print: (text: string) => host.logger.debug(text),
          printErr: (text: string) => host.logger.debug(text),
          raWaiting: () => this.#waiting(),
          onAbort: (what: unknown) => {
            if (this.#stopped) return;
            const error = Object.assign(new Error(`Cataclysm stopped unexpectedly: ${String(what)}`), {
              kind: /memory/i.test(String(what)) ? 'out-of-memory' : 'crash',
            });
            this.#aborted = true;
            failed(error);
            this.#fatal(error);
          },
          preRun: [
            (mod: CddaModule) => {
              // SDL reads its hints from the environment: keys only from our element.
              mod.ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT = `#${KEY_ELEMENT_ID}`;
              mod.ENV.LANG = 'en_US.UTF-8';
              // The Display setting (port/rogue-archive-web.cpp applies it to the game's options).
              mod.ENV.RA_DISPLAY = this.#display;
            },
          ],
        }),
        failure,
      ]);
    } finally {
      this.#listeners.stop();
    }
    if (signal.aborted) return;
    // main() runs for the whole session: it suspends while it waits for input
    // and never returns, so nothing waits for it here except a failure.
    this.#module.callMain([]).catch((error: unknown) => {
      if (this.#stopped) return;
      const fatal = Object.assign(new Error(`Cataclysm stopped unexpectedly: ${String(error)}`), {
        kind: /memory/i.test(String(error)) ? 'out-of-memory' : 'crash',
      });
      this.#aborted = true;
      failed(fatal);
      this.#fatal(fatal);
    });
    // The game loads its data before showing the main menu (tens of seconds).
    const ticker = setInterval(
      () =>
        host.emit({
          type: 'status',
          status: { stage: 'initializing', detail: `Loading the game data (${elapsed()} s)` },
        }),
      1000,
    );
    this.#scheduleResize();
    this.#poll = setInterval(() => this.#update(), POLL_MS);
    try {
      await Promise.race([
        new Promise<void>((resolve) => {
          const check = setInterval(() => {
            if (this.#stopped || this.debug.waiting) {
              clearInterval(check);
              resolve();
            }
          }, POLL_MS);
        }),
        failure,
      ]);
    } finally {
      clearInterval(ticker);
    }
    if (signal.aborted || this.#stopped) return;
    host.logger.info(`Cataclysm: DDA ready after ${elapsed()} s`);
    // From here on the page alone tells SDL about its canvas's size.
    this.#sdlResize = this.#module.raResizer();
    this.#started = true;
    this.#scheduleResize();
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  async start(): Promise<void> {
    this.#host?.emit({ type: 'status', status: { stage: 'running' } });
    this.#canvas?.focus({ preventScroll: true });
  }

  #buildDom(mount: HTMLElement): void {
    const root = document.createElement('div');
    root.className = 'cdda-root';
    root.style.cssText =
      'position:absolute;inset:0;overflow:hidden;background:#000;touch-action:none;user-select:none;-webkit-user-select:none';
    // SDL sets the canvas's size from its CSS size when it is told of a
    // resize; the page decides the CSS size, and on a phone scales it.
    const style = document.createElement('style');
    style.textContent =
      '.cdda-root>canvas.cdda-canvas{position:absolute;display:block;outline:none;left:0;top:0;' +
      'transform-origin:0 0;width:var(--cdda-width,100%)!important;height:var(--cdda-height,100%)!important;' +
      'image-rendering:pixelated}' +
      '.cdda-gestures{position:absolute;inset:0;touch-action:none}.cdda-gestures[hidden]{display:none}' +
      `#${KEY_ELEMENT_ID}{position:absolute;width:0;height:0;overflow:hidden}`;
    const canvas = document.createElement('canvas');
    canvas.id = 'canvas';
    canvas.className = 'cdda-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Cataclysm: Dark Days Ahead game screen');
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.#keyTarget.id = KEY_ELEMENT_ID;
    // Fingers: over the canvas, so SDL does not see them as well.
    const gestures = document.createElement('div');
    gestures.className = 'cdda-gestures';
    gestures.hidden = true;
    this.#detachGestures = attachGestures(gestures, {
      tap: (x, y) => this.#click(x, y, 0),
      longPress: (x, y) => this.#click(x, y, 2),
      pan: (dx, dy) => this.#drag(dx, dy),
      pinch: (scale) => this.#pinch(scale),
    });
    const hud = new Hud({
      toggle: () => {
        if (wantsSheets(this.#menus, this.#presentation.compact)) {
          this.#own = 'status';
          this.#showSheet();
          return;
        }
        this.#sidebar = !this.#sidebar;
        this.#resetView();
        this.#update();
      },
      enlarge: () => {
        const larger = this.#zoom <= 1;
        // Letters as large as the game draws them (8 by 16 px), as the page's own.
        this.#zoom = larger ? Math.max(1.2, 1 / this.#fit) : 1;
        // From the start of the screen's lines.
        this.#pan = larger ? { x: Infinity, y: Infinity } : { x: 0, y: 0 };
        this.#place();
      },
    });
    root.append(style, hud.style, canvas, gestures, hud.status, hud.larger, hud.messages, this.#keyTarget);
    mount.append(root);
    this.#root = root;
    this.#canvas = canvas;
    this.#gestures = gestures;
    this.#hud = hud;
    this.#resizeObserver = new ResizeObserver(() => this.#scheduleResize());
    this.#resizeObserver.observe(root);
  }

  /** The part of the page the shell leaves free; what is to be read also starts below the shell's tools. */
  #area(shown: Shown): Area {
    const root = this.#root!;
    const { insets, compact, topRightReserve } = this.#presentation;
    const { right, bottom, left } = compact ? insets : { right: 0, bottom: 0, left: 0 };
    const top = (compact ? insets.top : 0) + (compact && topRightReserve && shown !== 'map' ? TOOLS : 0);
    return {
      x: left,
      y: top,
      width: Math.max(1, root.clientWidth - left - right),
      height: Math.max(1, root.clientHeight - top - bottom),
    };
  }

  /** The same for the map to be in the middle of, whatever rows of buttons come and go. */
  #mapArea(): Area {
    const { clientWidth, clientHeight } = this.#root!;
    const area = this.#area('map');
    const page = `${clientWidth}x${clientHeight}`;
    const foot = clientHeight - area.y - area.height;
    // (None at all: a sheet is up, and the map behind it stays.)
    if (this.#foot.page !== page) this.#foot = { page, height: foot };
    else if (foot && (!this.#foot.height || foot < this.#foot.height)) this.#foot.height = foot;
    return { ...area, height: area.height + foot - this.#foot.height };
  }

  /** The columns beside the map: the sidebar, or the overmap's legend. */
  #beside(): Sidebar | null {
    const { state } = this.debug;
    if (!state?.cellW) return null;
    if (this.#map === 'overmap') return { left: 0, right: legendColumns(state.termX), cell: state.cellW };
    const [left, right] = state.sidebar ?? [0, 0];
    return left + right > 0 ? { left, right, cell: state.cellW } : null;
  }

  /** Sizes the canvas for that area: the map's own on a phone, or at least the game's smallest terminal. */
  #layout(): void {
    const root = this.#root;
    if (!root) return;
    const { state } = this.debug;
    this.#mapCanvas =
      this.#started &&
      this.#presentation.compact &&
      this.#display === 'tiles' &&
      this.#shown !== 'all' &&
      !!state?.sidebar &&
      !!state.cellW;
    if (this.#mapCanvas) {
      const [left, right] = state!.sidebar!;
      this.#size = mapCanvasSize(
        this.#mapArea(),
        root.clientHeight,
        { left, right, cell: state!.cellW },
        window.devicePixelRatio || 1,
        this.#size,
      );
    } else this.#size = canvasSize(this.#area('all'), this.#size);
    root.style.setProperty('--cdda-width', `${this.#size.width}px`);
    root.style.setProperty('--cdda-height', `${this.#size.height}px`);
    if (this.#gestures) this.#gestures.hidden = !this.#presentation.compact;
    this.#place();
  }

  /** Puts it on the page: the map, the sidebar or all of it, as the fingers left it. */
  #place(): void {
    const canvas = this.#canvas;
    const size = this.#size;
    if (!canvas || !size || !this.#root) return;
    const shown = this.#started ? this.#shown : 'all';
    const area = this.#area(shown);
    const dpr = window.devicePixelRatio || 1;
    const at = place(shown === 'map' ? this.#mapArea() : area, size, shown, this.#beside(), {
      zoom: this.#zoom,
      pan: this.#pan,
      dpr,
      tiles: this.#mapCanvas,
    });
    this.#pan = at.pan;
    this.#fit = at.fit;
    canvas.style.transform = this.#started
      ? `translate(${at.x}px, ${at.y}px) scale(${at.scale})`
      : `translate(${area.x}px, ${area.y}px)`;
    // Letters drawn one and a half dots wide are easier to read blended than with some strokes doubled.
    const dots = at.scale * dpr;
    canvas.style.imageRendering = dots < 2 && dots % 1 > 0.01 ? 'auto' : '';
    const { top, right, bottom, left } = at.cut;
    canvas.style.clipPath =
      this.#started && (top || right || bottom || left)
        ? `inset(${top}px ${right}px ${bottom}px ${left}px)`
        : '';
    const { compact, topRightReserve = 0 } = this.#presentation;
    if (this.#hud && compact) {
      const { status, messages, larger } = this.#hud;
      status.style.left = messages.style.left = larger.style.left = `${area.x + 8}px`;
      // Beside the shell's tools.
      status.style.top = larger.style.top = `${this.#area('map').y + 8}px`;
      this.#hud.setLarger(this.#zoom > 1);
      status.style.maxWidth = `${Math.max(140, area.width - topRightReserve - 24)}px`;
      messages.style.width = `${area.width - 16}px`;
      messages.style.bottom = `${this.#root.clientHeight - area.y - area.height + 4}px`;
    }
  }

  #resetView(): void {
    this.#zoom = this.#mapCanvas && this.#shown === 'map' ? this.#mapZoom[this.#map] : 1;
    this.#pan = { x: 0, y: 0 };
    this.#wheel = 0;
  }

  /**
   * Two fingers: the picture larger, about its middle, and on the map in
   * tiles past the smallest size the game's own zoom, which shows more of
   * the world (never past its ends: there it starts again from the other).
   */
  #pinch(factor: number): void {
    const tiles = this.#mapCanvas && this.#shown === 'map';
    const level = this.#gameZoom[this.#map];
    // What is left of a step not taken counts for these two fingers only.
    const now = performance.now();
    if (now - this.#pinched > PINCH_ENDS_MS) this.#zoom = Math.max(1, this.#zoom);
    this.#pinched = now;
    let zoom = Math.min(4, Math.max(tiles && level > SMALLEST_TILES ? 0.5 : 1, this.#zoom * factor));
    if (tiles) {
      const step =
        zoom < 1 / GAME_ZOOM_AT && level > SMALLEST_TILES
          ? 'zoom_out'
          : zoom > GAME_ZOOM_AT && level < USUAL_TILES
            ? 'zoom_in'
            : null;
      if (step && this.#act(step)) zoom = 1;
    }
    const ratio = Math.max(1, zoom) / Math.max(1, this.#zoom);
    this.#pan = { x: this.#pan.x * ratio, y: this.#pan.y * ratio };
    this.#zoom = zoom;
    this.#place();
  }

  /** The game took its zoom in or out: levels double and halve, and go round. */
  #zoomed(action: string): void {
    const level = this.#gameZoom[this.#map];
    if (action === 'zoom_in') this.#gameZoom[this.#map] = level >= 64 ? 4 : level * 2;
    else if (action === 'zoom_out') this.#gameZoom[this.#map] = level <= 4 ? 64 : level / 2;
  }

  /** A finger drags the canvas; where all of it is in view, it scrolls the game's list. */
  #drag(dx: number, dy: number): void {
    const dpr = window.devicePixelRatio || 1;
    const before = this.#pan.y;
    this.#pan = { x: this.#pan.x + dx / dpr, y: this.#pan.y + dy / dpr };
    this.#place();
    if (this.#shown !== 'all' || this.#pan.y !== before) return;
    this.#wheel += dy / dpr;
    const canvas = this.#canvas;
    for (; canvas && Math.abs(this.#wheel) >= 24; this.#wheel -= Math.sign(this.#wheel) * 24)
      canvas.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -Math.sign(this.#wheel) * 100, cancelable: true }),
      );
    this.#module?.raWake();
  }

  /** A click at a point of the page: tapping (left) and pressing long (right). */
  #click(clientX: number, clientY: number, button: 0 | 2): void {
    const canvas = this.#canvas;
    if (!canvas || !this.#module || this.#stopped) return;
    this.#passing.acted();
    const fire = (type: string, buttons: number) =>
      // SDL listens for the button's release on the document.
      canvas.dispatchEvent(
        new MouseEvent(type, { clientX, clientY, button, buttons, bubbles: true, cancelable: true }),
      );
    fire('mousemove', 0);
    // Looking around ends with a click: a finger only moves the cursor (OK is a button).
    if (button || this.debug.inputContext !== 'LOOK') {
      fire('mousedown', button ? 2 : 1);
      fire('mouseup', 0);
    }
    this.#module.raWake();
  }

  #scheduleResize(): void {
    cancelAnimationFrame(this.#resizeFrame);
    this.#resizeFrame = requestAnimationFrame(() => this.#resize());
  }

  #resize(): void {
    this.#layout();
    // SDL resizes the game's window (and terminal) when it is told: only
    // when the size changed, since SDL also sets the canvas's size then,
    // which clears it even when unchanged, and the game redraws only when
    // its window size changes. It measures the canvas, so unscaled.
    const canvas = this.#canvas;
    const size = this.#size;
    if (!this.#module || this.#stopped || !this.#started || !canvas || !size) return;
    const sent = `${size.width}x${size.height}`;
    // The game keeps what it draws over the map off it where that is all the page shows.
    const map = this.#area('map');
    const alone = this.#presentation.compact && (this.#display === 'tiles' || map.width < size.width);
    this.#module._ra_map_alone(Number(alone));
    if (sent === this.#sizeSent) return;
    this.#sizeSent = sent;
    const transform = canvas.style.transform;
    canvas.style.transform = 'none';
    this.#sdlResize?.(resizeEvent());
    canvas.style.transform = transform;
    this.#module.raWake();
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#scheduleResize();
    this.#update();
    // What the game already asks may be a dialog now, or no longer.
    this.#showSheet();
  }

  applySetting(key: string, value: string | number): void {
    if (key !== SHEET_SETTING.key) return;
    this.#menus = value;
    this.#update();
    this.#showSheet();
  }

  // -- Input ---------------------------------------------------------------

  sendInput(input: GameInput): void {
    if (!this.#module || this.#stopped) return;
    this.#passing.acted();
    if (input.type === 'key') {
      const stroke = strokeForInput(input);
      if (stroke) this.#press(stroke);
      this.#module.raWake();
      return;
    }
    if (input.type === 'sheet') {
      this.#answer(input.sheetId, input.answer);
      return;
    }
    if (input.type === 'text') {
      for (const char of input.text) {
        const stroke = strokeFor(char === '\n' ? 'Enter' : char);
        if (stroke) this.#press(stroke);
      }
      this.#module.raWake();
      return;
    }
    if (input.type !== 'command') return;
    if (input.commandId === ALL_COMMANDS) {
      this.#own = 'commands';
      this.#showSheet();
      return;
    }
    if (input.commandId.startsWith(TAB)) {
      this.#own = Number(input.commandId.slice(TAB.length));
      this.#showSheet();
      return;
    }
    if (input.commandId.startsWith(CHOOSE)) {
      this.#choose(Number(input.commandId.slice(CHOOSE.length)));
      return;
    }
    if (input.commandId.startsWith(DO)) {
      this.#answerAction(input.commandId.slice(DO.length));
      return;
    }
    const command = findCommand(input.commandId);
    if (!command) return;
    // By the action's name where the game waits for it: the player may have
    // changed its key. Otherwise its usual key, which a screen may take too.
    const names = ALSO[command.id] ?? (command.id.startsWith('ra:') ? [] : [command.action]);
    if (names.some((action) => this.#act(action))) return;
    for (const stroke of command.keys) this.#press(stroke);
    this.#module.raWake();
  }

  /** Has the game take one of its actions, now or as soon as it has redrawn the screen. */
  #answerAction(action: string): void {
    this.#answers.give(this.#ui, () => this.#act(action));
  }

  /** Has the game take one of its actions, as if its key were pressed. False: not now. */
  #act(action: string): boolean {
    const mod = this.#module;
    if (!mod || this.#stopped || this.#aborted) return false;
    // By their keys, where the game takes nothing else (see PRESSED).
    const pressed = PRESSED[action];
    if (pressed && this.debug.waiting) {
      this.#press(pressed);
      mod.raWake();
      return true;
    }
    const taken = !!mod.ccall('ra_answer_action', 'number', ['string'], [action]);
    if (!taken) return false;
    this.#zoomed(action);
    mod.raWake();
    return true;
  }

  /** Has the game take an entry of the screen it shows. */
  #choose(index: number): void {
    const screen = this.#ui?.screen;
    if (screen) this.#give((mod) => mod._ra_answer_choice(screen.id, index));
  }

  /** Has the game take an answer, now or as soon as it has redrawn the screen. */
  #give(call: (mod: CddaModule) => unknown): void {
    this.#answers.give(this.#ui, () => {
      const mod = this.#module;
      if (!mod || !call(mod)) return false;
      mod.raWake();
      return true;
    });
  }

  #answer(sheetId: string, answer: GameSheetAnswer): void {
    const mod = this.#module;
    if (!mod || this.#stopped || this.#aborted) return;
    if (sheetId === OWN_SHEET) {
      this.#own = null;
      if (answer.type === 'item') {
        if (answer.id.startsWith(CHOOSE)) this.#choose(Number(answer.id.slice(CHOOSE.length)));
        else this.#answerAction(answer.id);
      } else if (answer.type === 'action') this.#answerAction(answer.id);
      this.#showSheet();
      return;
    }
    if (sheetId === this.#report?.id) {
      const ignore = answer.type === 'action' && answer.id === IGNORE_REPORT;
      this.sendInput({ type: 'command', commandId: ignore ? IGNORE_REPORT : 'ra:continue' });
      return;
    }
    // Meant for a sheet the game has closed since.
    if (sheetId !== `cdda:${this.#ui?.screen?.id}`) return;
    if (answer.type === 'action' && answer.id === ALL_COMMANDS) {
      this.#own = 'commands';
      this.#showSheet();
      return;
    }
    const call = engineAnswer(this.#ui, answer);
    if (!call) return;
    switch (call.call) {
      case 'action':
        this.#answerAction(call.action);
        return;
      case 'choice':
        this.#choose(call.index);
        return;
      case 'count':
        this.#give((mod) => mod._ra_answer_count(call.screen, call.index, call.count));
        return;
      case 'text':
        this.#give((mod) =>
          mod.ccall('ra_answer_text', 'number', ['number', 'string'], [call.screen, call.text]),
        );
    }
  }

  /** One key press as a browser would send it: keydown, keypress (characters), keyup. */
  #press(stroke: KeyStroke): void {
    const fire = (type: string, keyCode: number, key: string, code: string, charCode = 0) => {
      const event = new KeyboardEvent(type, {
        key,
        code,
        // SDL listens on the element itself; a bubbling event would reach
        // the shell's own key handler on the page and come back here.
        bubbles: false,
        cancelable: true,
        shiftKey: !!stroke.shift,
        ctrlKey: !!stroke.ctrl,
      });
      // keyCode and charCode are read-only on KeyboardEvent, but SDL reads them.
      Object.defineProperty(event, 'keyCode', { value: keyCode });
      Object.defineProperty(event, 'which', { value: keyCode || charCode });
      Object.defineProperty(event, 'charCode', { value: charCode });
      this.#keyTarget.dispatchEvent(event);
    };
    if (stroke.ctrl) fire('keydown', 17, 'Control', 'ControlLeft');
    if (stroke.shift) fire('keydown', 16, 'Shift', 'ShiftLeft');
    if (stroke.keyCode) fire('keydown', stroke.keyCode, stroke.key, stroke.code);
    if (stroke.charCode) fire('keypress', 0, stroke.key, stroke.code, stroke.charCode);
    if (stroke.keyCode) fire('keyup', stroke.keyCode, stroke.key, stroke.code);
    if (stroke.shift) fire('keyup', 16, 'Shift', 'ShiftLeft');
    if (stroke.ctrl) fire('keyup', 17, 'Control', 'ControlLeft');
  }

  // -- State, controls and messages ------------------------------------------

  #readState(): CddaState | null {
    const mod = this.#module;
    if (!mod || this.#stopped || this.#aborted) return null;
    return parseState(mod.UTF8ToString(mod._ra_state()));
  }

  /** The game waits for the player again (called on its own stack: look later). */
  #waiting(): void {
    if (this.#saved && !this.#module?._ra_saving()) {
      if (this.#module) this.#module.raHurry = false;
      this.#saved();
    }
    this.#answers.deliver();
    if (this.#look !== undefined) return;
    const since = performance.now() - this.#looked;
    this.#look = setTimeout(
      () => {
        this.#look = undefined;
        this.#update();
      },
      Math.max(0, LOOK_MS - since),
    );
  }

  #update(): void {
    const state = this.#readState();
    if (!state) return;
    this.#looked = performance.now();
    this.debug.state = state;
    this.debug.inputContext = state.context;
    this.debug.inGame = state.inGame;
    this.debug.mainMenu = state.mainMenu;
    this.debug.waiting = state.waiting;
    this.debug.player = state.player ?? null;
    const mod = this.#module!;
    let context = detectContext(state);
    // The main menu shows before the save is stored: a page left then would lose the game.
    if (context === 'title' && this.#store.holding) context = 'loading';
    const alone = this.#passing.look(state.turn, performance.now());
    if (context === 'busy' || context === 'loading') {
      // Between two waits: what was there stays, unless it takes long.
      this.#busySince ||= performance.now();
      const long = performance.now() - this.#busySince >= BUSY_MS || (alone && context === 'busy');
      if (this.#context && !long) context = this.#context;
    } else {
      this.#busySince = 0;
      if (alone && context === 'map') context = 'busy';
    }
    const settled = state.waiting && !state.rawWait;
    if (settled || context === 'busy' || context === 'loading') {
      const json = settled ? mod.UTF8ToString(mod._ra_ui()) : '';
      if (json !== this.#uiJson || this.#report) {
        this.#uiJson = json;
        this.#report = null;
        this.#ui = this.debug.ui = parseUi(json);
        this.#own = null;
        this.#showSheet();
      } else if (this.#own === 'status') this.#showSheet();
    } else if (state.rawWait) {
      const report = state.report === undefined ? null : reportSheet(state.report, state.waits);
      if (this.#ui || report?.id !== this.#report?.id) {
        this.#uiJson = '';
        this.#ui = this.debug.ui = null;
        this.#own = null;
        this.#report = report;
        this.#showSheet();
      }
    }
    this.#updateView(state, context);
    if (context !== this.#context) {
      this.#context = context;
      this.debug.context = context;
      this.#host?.emit({
        type: 'input-context',
        context: { textEntry: context === 'text', mode: context },
      });
    }
    const layout = controlsFor(
      context,
      state.context,
      this.#ui,
      state.report !== undefined,
      state.wait?.stops,
    );
    const signature = `${context}|${state.context}|${JSON.stringify([layout.actions, layout.directionPad])}`;
    if (signature !== this.#layoutSignature) {
      this.#layoutSignature = signature;
      this.#host?.emit({ type: 'touch-layout', layout, context });
    }
    this.#updateLog();
  }

  /** On a phone: what is on the screen for this context, and the status over the map. */
  #updateView(state: CddaState, context: CddaContext): void {
    const { compact } = this.#presentation;
    const hud = this.#hud;
    if (!hud) return;
    let shown = this.#shown;
    // A sheet of the game's shows all there is to see: what is behind it stays.
    let map = this.#map;
    if (state.waiting && !this.#sheetUp) {
      shown = state.rawWait ? 'all' : shownFor(state.inGame, state.context);
      if (shown === 'map') map = state.context === 'OVERMAP' ? 'overmap' : 'map';
    }
    if (shown === 'map' && this.#sidebar) shown = 'status';
    const place = `${state.player?.absX},${state.player?.absY}`;
    if (shown !== this.#shown || map !== this.#map) {
      if (shown === 'all') this.#sidebar = false;
      if (this.#shown === 'map') this.#mapZoom[this.#map] = Math.max(1, this.#zoom);
      this.#shown = this.debug.shown = shown;
      this.#map = map;
      // (Its symbols are too bright to read over.)
      this.#root?.classList.toggle('cdda-overmap', shown !== 'all' && map === 'overmap');
      this.#resize();
      this.#resetView();
    } else if (shown === 'map' && place !== this.#playerAt) this.#pan = { x: 0, y: 0 };
    this.#playerAt = place;
    this.#place();
    const small = !!this.#size && this.#area(shown).width < this.#size.width;
    hud.larger.hidden = !(
      compact &&
      small &&
      this.#fit * state.cellH <= SMALL_TEXT &&
      shown === 'all' &&
      !this.#sheetUp &&
      (context === 'menu' || context === 'text' || context === 'key')
    );
    // The status and the messages: only where the game's own are off the screen.
    if (!compact || shown === 'all' || !small) {
      hud.hide();
      return;
    }
    const mod = this.#module!;
    // The game's own note while time passes: it draws it under the shell's tools.
    const note = context === 'busy' && state.wait ? [state.wait.text] : [];
    if (((context === 'busy' || context === 'loading') && !state.waiting && !note.length) || this.#sheetUp)
      return;
    if (state.waiting) hud.setStatus(mod.UTF8ToString(mod._ra_hud()), shown === 'status');
    if (note.length) {
      const before = shown === 'status' ? [] : this.#recentMessages(HUD_MESSAGES - 1);
      hud.setMessages([...before.map(([, text]) => text), ...note], 'wait');
      return;
    }
    // What the game says of this moment, or its latest messages; the sidebar has them all.
    const now = DESCRIBED.has(state.context)
      ? this.#sidebarText(state)
      : context === 'direction'
        ? directionPrompt(this.#screenText().split('\n'))
        : null;
    if (shown === 'status') hud.setMessages([]);
    else if (now)
      hud.setMessages(now, state.context === 'LOOK' ? 'prose' : state.context === 'TARGET' ? 'panel' : 'now');
    else hud.setMessages(this.#recentMessages(HUD_MESSAGES).map(([, text]) => text));
  }

  /** What the game writes in the sidebar's place (what the cursor is on). */
  #sidebarText(state: CddaState): string[] {
    const { left, right } = this.#beside() ?? { left: 0, right: 0 };
    const rows = besideTheMap(this.#screenText().split('\n'), left, right);
    if (state.context === 'OVERMAP') return legendText(rows);
    if (state.context === 'TARGET') return aimingText(rows);
    const names = (this.#ui?.actions ?? []).flatMap(({ name }) => (name ? [stripTags(name)] : []));
    return describedText(rows, names);
  }

  #showSheet(): void {
    let sheet: GameSheet | null;
    const tab = this.#ui?.screen?.tabs?.find(({ i }) => i === this.#own);
    const own = wantsSheets(this.#menus, this.#presentation.compact)
      ? (this.#report ?? sheetFor(this.#ui))
      : null;
    this.#sheetUp = !!own;
    if (this.#own === 'commands' && this.#ui) sheet = commandsSheet(this.#ui, OWN_SHEET);
    else if (this.#own === 'status') sheet = this.#statusSheet();
    else if (tab) sheet = tabSheet(tab, OWN_SHEET);
    else sheet = own;
    const json = JSON.stringify(sheet);
    if (json === this.#sheetJson) return;
    this.#sheetJson = json;
    this.#host?.emit({ type: 'sheet', sheet });
  }

  /** The game's sidebar, all of it, in the page's own letters. */
  #statusSheet(): GameSheet | null {
    const mod = this.#module;
    if (!mod || this.#stopped || this.#aborted) return null;
    const name = this.debug.state?.player?.name ?? '';
    return statusSheet(mod.UTF8ToString(mod._ra_sidebar()), name, OWN_SHEET);
  }

  #screenText(): string {
    const mod = this.#module;
    if (!mod || this.#stopped || this.#aborted) return '';
    return mod.UTF8ToString(mod._ra_screen_text());
  }

  #cellToClient(x: number, y: number): { x: number; y: number } {
    const canvas = this.#canvas;
    const state = this.debug.state;
    if (!canvas || !state) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width ? rect.width / canvas.width : 1;
    const scaleY = canvas.height ? rect.height / canvas.height : 1;
    return {
      x: rect.left + (x + 0.5) * state.cellW * scaleX,
      y: rect.top + (y + 0.5) * state.cellH * scaleY,
    };
  }

  #recentMessages(count: number): [string, string][] {
    const mod = this.#module;
    if (!mod || this.#stopped || this.#aborted) return [];
    try {
      return JSON.parse(mod.UTF8ToString(mod._ra_messages(count))) as [string, string][];
    } catch {
      return [];
    }
  }

  #readLog(): LogEntry[] {
    const mod = this.#module;
    const recent = this.#recentMessages(LOG_LINES);
    if (!mod || !recent.length) return [];
    const base = Math.max(0, mod._ra_message_count() - recent.length);
    return recent.map(([time, text], i) => ({
      id: base + i,
      group: time,
      runs: runsOf(text),
    }));
  }

  #updateLog(): void {
    const mod = this.#module;
    if (!mod) return;
    const count = mod._ra_message_count();
    if (count === this.#messageCount) return;
    const reset = count < this.#messageCount || this.#messageCount < 0;
    this.#messageCount = count;
    this.#host?.emit({ type: 'message-log', reset, entries: this.#readLog() });
  }

  // -- Saves -------------------------------------------------------------------

  /** The browser's copy of the user directory, which survives the page. */
  readonly #store = new FileStore(
    () => {
      const mod = this.#module;
      if (!mod || this.#aborted) return Promise.resolve();
      return new Promise((resolve, reject) =>
        mod.FS.syncfs(false, (err) =>
          err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(),
        ),
      );
    },
    (error) => this.#host?.logger.warn('storing the files failed', error),
  );

  /** The player's own keyboard goes to the game by itself (our key presses do too: not trusted). */
  readonly #onKeyDown = (event: KeyboardEvent): void => {
    if (event.isTrusted) this.#passing.acted();
  };

  /** Closing the page: the browser asks first while files are being stored. */
  readonly #onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (this.#store.holding) event.preventDefault();
  };

  exitPrompt(): GameExitPrompt | null {
    const state = this.debug.state;
    if (!this.#module || this.#stopped || !state || !state.inGame || state.player?.dead) return null;
    if (!this.#unsaved()) return null;
    return {
      message:
        'Cataclysm keeps a game from its last save. Save and leave saves this one (as Save and quit, S); leaving without saving goes back to the last save.',
      options: [
        { id: 'save', label: 'Save and leave', primary: true },
        { id: 'leave', label: 'Leave without saving', destructive: true },
      ],
    };
  }

  /**
   * Save and leave: the game saves where it is, as its own quicksave and
   * autosave do (every save of Cataclysm's is the whole game, and Save and
   * quit writes the same one), also before the first move.
   */
  async exitWith(optionId: string): Promise<void> {
    if (optionId !== 'save') return;
    if (!(await this.#save(120_000)))
      throw new Error('Cataclysm cannot save here. Go back to the map first.');
    if (this.#unsaved()) throw new Error('Cataclysm could not write its save.');
  }

  /** Time has passed since the last save, or the character is new and has none. */
  #unsaved(): boolean {
    return !!(window as unknown as UpstreamWindow).game_unsaved || this.debug.state?.kept === false;
  }

  /** Has the game save now, and stores the files. False if it cannot at this moment. */
  async #save(limit: number): Promise<boolean> {
    const mod = this.#module;
    if (!mod || this.#stopped || this.#aborted || !mod._ra_save()) return false;
    await new Promise<void>((resolve, reject) => {
      const late = setTimeout(() => {
        mod.raHurry = false;
        this.#saved = null;
        reject(new Error('Cataclysm did not save in time.'));
      }, limit);
      this.#saved = () => {
        clearTimeout(late);
        this.#saved = null;
        resolve();
      };
      mod.raHurry = true;
      mod.raWake();
    });
    await this.#store.store();
    return true;
  }

  async persist(): Promise<void> {
    if (!this.#module || this.#stopped) return;
    await this.#store.store();
  }

  /** Hidden, a phone may close the page: the game saves, as it does on Android. */
  setVisible(visible: boolean): void {
    if (visible) {
      this.#module?.raWake();
      return;
    }
    void this.#save(20_000)
      .then((saved) => (saved ? undefined : this.persist()))
      .catch((error: unknown) => this.#host?.logger.warn('saving failed', error));
  }

  #listFiles(): SaveFile[] {
    const mod = this.#module;
    if (!mod || this.#aborted) return [];
    const files: SaveFile[] = [];
    const walk = (dir: string, prefix: string) => {
      for (const name of mod.FS.readdir(dir)) {
        if (name === '.' || name === '..') continue;
        const path = `${dir}/${name}`;
        const stat = mod.FS.stat(path);
        if (mod.FS.isDir(stat.mode)) walk(path, `${prefix}${name}/`);
        else if (mod.FS.isFile(stat.mode)) {
          const modifiedAt = stat.mtime instanceof Date ? stat.mtime.getTime() : Number(stat.mtime);
          files.push({ path: `${prefix}${name}`, bytes: mod.FS.readFile(path), modifiedAt });
        }
      }
    };
    try {
      walk(HOME, '');
    } catch {
      // Not mounted yet.
    }
    return files;
  }

  async exportSaves(): Promise<SaveFile[]> {
    await this.persist();
    return this.#listFiles();
  }

  /** Files go back to the user directory as they were exported (config/, save/<world>/...). */
  async importSaves(files: SaveFile[]): Promise<void> {
    const mod = this.#module;
    if (!mod) throw new Error('Cataclysm is not running.');
    for (const file of files) {
      const parts = file.path.split('/');
      if (parts.some((part) => part === '' || part === '.' || part === '..'))
        throw new Error(`Unsupported file name: ${file.path}`);
      if (parts.length > 1) mod.FS.mkdirTree(`${HOME}/${parts.slice(0, -1).join('/')}`);
      mod.FS.writeFile(`${HOME}/${file.path}`, file.bytes);
    }
    await this.#store.store();
  }

  #fatal(error: Error & { kind?: string }): void {
    const kind = error.kind === 'out-of-memory' ? 'out-of-memory' : 'crash';
    this.#host?.emit({
      type: 'error',
      error: {
        kind,
        message: error.message,
        action:
          kind === 'out-of-memory'
            ? 'Close other tabs or apps and try again.'
            : 'Go back to the library and start the game again. It continues from its last save.',
      },
    });
  }

  #shutdownPromise: Promise<void> | null = null;
  shutdown(): Promise<void> {
    this.#shutdownPromise ??= this.#shutdown();
    return this.#shutdownPromise;
  }

  async #shutdown(): Promise<void> {
    if (this.#stopped) return;
    try {
      await this.#store.store();
    } catch {
      // Best effort: the game syncs after each write.
    }
    this.#stopped = true;
    // The game's loop never returns: abort the runtime, so that its pending
    // wake-up is ignored (port/rogue-archive-web.cpp ra_stop); raRelease below
    // then ends its suspended stack, or its memory would never be freed.
    if (this.#module && !this.#aborted)
      try {
        this.#module._ra_stop();
      } catch {
        // abort() throws, as intended.
      }
    clearInterval(this.#poll);
    clearTimeout(this.#look);
    this.#detachGestures?.();
    this.#detachGestures = null;
    this.#module?.raRelease();
    cancelAnimationFrame(this.#resizeFrame);
    this.#resizeObserver?.disconnect();
    this.#listeners.removeAll();
    const gl = this.#canvas?.getContext('webgl2') ?? this.#canvas?.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.#root?.replaceChildren();
    this.#root?.remove();
    // (Emscripten puts a getContext of the module's own on its canvas.)
    if (this.#canvas) delete (this.#canvas as Partial<HTMLCanvasElement>).getContext;
    const upstream = window as unknown as UpstreamWindow;
    delete upstream.setFsNeedsSync;
    window.removeEventListener('beforeunload', this.#onBeforeUnload);
    window.removeEventListener('keydown', this.#onKeyDown, true);
    delete upstream.game_unsaved;
    this.#root = this.#canvas = this.#gestures = null;
    this.#hud = null;
    this.#module = null;
    this.#memory = null;
    // Anything of the module's kept here would keep all of its memory.
    this.#sdlResize = null;
    this.#saved = null;
    this.#answers.clear();
  }
}

export function createAdapter(): GameAdapter & { readonly debug: CddaDebugState } {
  return new CataclysmAdapter();
}

const module: GameModule = { createAdapter };
export default module;
