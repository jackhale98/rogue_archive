// SPDX-License-Identifier: GPL-2.0-only
/**
 * The host of DRL's WebAssembly module, for both displays:
 *
 * - Text: DRL's console mode in a Web Worker (adapter/worker.ts), on our
 *   curses (port/ncurses.pas): it posts the screen at each refresh and polls
 *   for keys between frames, as in a terminal. DRL's console redraws about 90
 *   times a second whether or not anything changes; while the screen is
 *   still, its sleeps wait for the next key instead (at most IDLE_POLL_MS).
 * - Tiles: DRL's graphical mode on the page's main thread (adapter/tiles.ts):
 *   Emscripten's SDL 3 draws into a canvas of the document with WebGL 2 and
 *   reads the page's keyboard and mouse events, which a worker cannot. The
 *   text DRL draws over its graphics (Valkyrie's GL console) is read back as
 *   an 80x25 screen of the same kind as the console's (`raConsole`,
 *   port/webgl.js), for the adapter's contexts, status band and tests.
 *
 * Its waits are Asyncify suspensions: sleeps (WASI poll_oneoff,
 * port/wasi-emscripten.js; SDL's own delays) and the console's key waits.
 *
 * Files: the game data at /drl (preloaded, read-only: each display has its
 * own package). The player's DRL folder at /home (DRL's working directory:
 * the first preopened directory). Its user/ directory (the save, player.wad,
 * score.wad, mortems) is an IDBFS mount with autoPersist, so each file DRL
 * closes there is in IndexedDB at once. DRL's two files beside it,
 * settings.lua and drl.prc (its first-run marker), are copied into it when
 * the files are synced and back at start; its log (runtime.log), written all
 * through a game, stays in memory. Both displays share the folder.
 *
 * The engine itself is asked while it sleeps, between two of its frames
 * (port/rahost.pas): where it is and what is on top (posted when it changes),
 * its Save & Quit from any screen, answers to its menus, and its own save
 * while the game goes on, so that a page the browser throws away loses
 * nothing: when the page is hidden, on each new level, and at once after
 * Continue, which uses the save up. As DRL's save, it is one file, replaced
 * each time, and gone when the game ends. When DRL cannot save (a level's
 * trait not yet chosen, an action under way), the last save stays as it is
 * and the next moment it can is used.
 *
 * Exit in DRL's main menu ends the program, and the adapter leaves.
 */
import type { RuntimeFile, SaveFile } from '@rogue-archive/game-api';
import type { FromWorker, LeaveResult, ToWorker } from './protocol.ts';
import type { EngineState } from './engine.ts';
import { importPath } from './saves.ts';
import { consoleGrid, settingsForWindow } from './tiles-state.ts';

const DATA = '/drl';
const HOME = '/home';
/** The part of the DRL folder kept in IndexedDB. */
const STORE = `${HOME}/user`;
const SAVE = `${STORE}/drl/save`;
/** DRL's files beside user/ that are kept too (copied into STORE/.home when syncing). */
const KEPT = ['settings.lua', 'drl.prc'];
const KEPT_DIR = `${STORE}/.home`;
const COMMON_ARGS = [
  '--no-sound',
  `--config=${DATA}/config.lua`,
  `--data-path=${DATA}/`,
  `--write-path=${HOME}/`,
];
/** The screen still for this long: sleeps wait for a key instead. */
const IDLE_AFTER_MS = 1000;
/** Longest wait for a key while idle (time still passes for the game). */
const IDLE_POLL_MS = 250;
/** How often the engine is asked for its state while it runs. */
const STATE_MS = 33;
/** A pressed event stays down for so many of DRL's sleeps and so long: seen by a frame, and not repeated. */
const PRESS = { sleeps: 2, ms: 40 } as const;
/** How often a save that is due is tried while DRL cannot write it. */
const KEEP_RETRY_MS = 100;
/** The answers of ra_drl_leave and ra_drl_keep (port/rahost.pas LEAVE_). */
const LEAVE = { DONE: 0, NO_GAME: 1, TRAIT: 2, QUESTION: 3, BUSY: 4, OVER: 5 } as const;

interface EmscriptenFS {
  mkdir(path: string): void;
  chdir(path: string): void;
  mount(type: unknown, opts: object, mountpoint: string): void;
  syncfs(populate: boolean, callback: (err: unknown) => void): void;
  readdir(path: string): string[];
  stat(path: string): { mode: number; mtime: Date | number };
  isFile(mode: number): boolean;
  isDir(mode: number): boolean;
  readFile(path: string): Uint8Array;
  readFile(path: string, opts: { encoding: 'utf8' }): string;
  writeFile(path: string, data: Uint8Array | string): void;
  unlink(path: string): void;
  analyzePath(path: string): { exists: boolean };
}

interface DrlModule {
  FS: EmscriptenFS;
  IDBFS: unknown;
  ENV?: Record<string, string>;
  ccall(name: string, ret: null, args: [], values: [], options: { async: true }): Promise<void>;
  ccall(
    name: string,
    ret: 'number' | 'string' | null,
    args: ('number' | 'string')[],
    values: (number | string)[],
  ): unknown;
}

type ModuleFactory = (options: Record<string, unknown>) => Promise<DrlModule>;

/** The page's side of the graphical mode (adapter/tiles.ts). */
export interface TilesPage {
  /** The canvas SDL draws into and its WebGL 2 context (made by the page: opaque, as a desktop window). */
  surface(): { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext };
  /** The selector of the element SDL reads keys from (SDL_EMSCRIPTEN_KEYBOARD_ELEMENT). */
  readonly keyboardSelector: string;
  /** The canvas's selector (SDL_EMSCRIPTEN_CANVAS_SELECTOR). */
  readonly canvasSelector: string;
  /** The window size for DRL (canvas pixels), when it starts. */
  windowSize(): { width: number; height: number };
  /** The size windowSize gave last: DRL's window for this run. */
  readonly window: { width: number; height: number };
  /**
   * Calls around a module instance, to track and remove what SDL adds to the
   * page: before it starts, once it draws (SDL is set up), and when it ends.
   */
  beginInstance(): void;
  instanceStarted(): void;
  /** DRL drew a frame (its GL console uploaded its cells). */
  frameDrawn(): void;
  endInstance(): void;
}

export interface HostOptions {
  post(message: FromWorker, transfer?: Transferable[]): void;
  /** The graphical mode on this page; absent: the console mode (in a worker). */
  tiles?: TilesPage;
}

export async function fetchVerified(
  url: string,
  file: RuntimeFile,
  onProgress: (n: number) => void,
): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw Object.assign(new Error(`Could not download ${file.path}.`), { kind: 'network' });
  }
  if (!response.ok || !response.body) {
    throw Object.assign(new Error(`Could not download ${file.path} (HTTP ${response.status}).`), {
      kind: 'network',
    });
  }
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

/** A host for one display; `receive` takes the adapter's messages. */
export function createHost({ post, tiles }: HostOptions): {
  receive(message: ToWorker): void;
  stop(): void;
} {
  /** Files that must not leave the host: the loader's data and the compiled module. */
  const runtime: {
    factory: ModuleFactory | null;
    module: WebAssembly.Module | null;
    data: ArrayBuffer | null;
  } = { factory: null, module: null, data: null };
  let mod: DrlModule | null = null;
  let running = false;
  let stopped = false;
  const keys: number[] = [];
  let wake: (() => void) | null = null;
  let lastChange = -Infinity;
  let syncChain: Promise<void> = Promise.resolve();
  let lastHasSave: boolean | null = null;
  let lastKept = -Infinity;
  /** The module's memory (its size is the high-water mark: it never shrinks). */
  let memory: WebAssembly.Memory | null = null;
  /** The last text screen of the graphical mode (to post only changes). */
  let lastConsole: Uint32Array | null = null;
  /** The engine's state as last posted, and when it was asked for. */
  let engine: EngineState | null = null;
  let engineJson = '';
  let askedAt = -Infinity;
  /** Events pressed: DRL's sleeps since, and when. */
  let pressed: { sleeps: number; at: number } | null = null;
  /** DRL's own save is due as soon as it can write one. */
  let keepDue = false;
  let keptAt = -Infinity;
  /** The page is hidden: [more] may go unread for the save's sake. */
  let away = false;
  /**
   * The save as it was before Continue removed it: put back until DRL has
   * written the next, in case the page goes in between.
   */
  let saved: Uint8Array | null = null;
  /** The level the last kept save was for (a new one: the next is due). */
  let keptLevel: number | null = null;
  let leaving: { id: number; saved: boolean } | null = null;

  function wakeGame(): void {
    const resolve = wake;
    wake = null;
    resolve?.();
  }

  function hasSave(): boolean {
    return Boolean(mod?.FS.analyzePath(SAVE).exists);
  }

  function postSaves(): void {
    const now = hasSave();
    if (now === lastHasSave) return;
    lastHasSave = now;
    post({ type: 'saves', hasSave: now });
  }

  /** settings.lua and drl.prc into the stored folder (when changed). */
  function keepFiles(): void {
    if (!mod) return;
    const { FS } = mod;
    for (const name of KEPT) {
      const path = `${HOME}/${name}`;
      if (!FS.analyzePath(path).exists) continue;
      const bytes = FS.readFile(path);
      const copy = `${KEPT_DIR}/${name}`;
      if (FS.analyzePath(copy).exists) {
        const old = FS.readFile(copy);
        if (old.length === bytes.length && old.every((b, i) => b === bytes[i])) continue;
      } else if (!FS.analyzePath(KEPT_DIR).exists) FS.mkdir(KEPT_DIR);
      FS.writeFile(copy, bytes);
    }
  }

  function syncFs(populate = false): Promise<void> {
    const run = () =>
      new Promise<void>((resolve, reject) => {
        if (!mod) return resolve();
        if (!populate) keepFiles();
        mod.FS.syncfs(populate, (err) =>
          err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(),
        );
      });
    syncChain = syncChain.then(run, run);
    return syncChain;
  }

  // -------------------------------------------------------------------------
  // The engine (port/rahost.pas). Called while DRL sleeps; none of it waits.

  /** Asks for the engine's state (at most every STATE_MS unless `now`) and posts a change. */
  function ask(now = false): void {
    if (!mod || !running) return;
    const time = performance.now();
    if (!now && time - askedAt < STATE_MS) return;
    askedAt = time;
    let json: string;
    try {
      json = mod.ccall('ra_drl_state', 'string', [], []) as string;
    } catch (error) {
      post({ type: 'log', level: 'error', text: `DRL's state could not be read: ${String(error)}` });
      return;
    }
    if (json === engineJson) return;
    // DRL sleeps in more places than its play loop, the only one at rest: one
    // of those in turn with it, and nothing else new, is no change.
    if (json === engineJson.replace('"rest":true,', '')) return;
    engineJson = json;
    const before = engine?.session;
    engine = JSON.parse(json) as EngineState;
    post({ type: 'engine', state: engine });
    const { session, player, top } = engine;
    if (session === 'menu' && top?.kind === 'main' && top.mode === 'menu') readSaved();
    else if (session === 'playing' && saved && !hasSave()) mod.FS.writeFile(SAVE, saved);
    if (session === 'playing' && player && player.depth !== undefined && player.depth !== keptLevel) {
      keptLevel = player.depth;
      keepDue = true;
    }
    if (session === 'menu') keptLevel = null;
    // The end of a game removes its save: stored at once, so it cannot come back.
    if (before === 'playing' && (session === 'ending' || session === 'finished' || session === 'quit')) {
      keepDue = false;
      saved = null;
      void syncFs().catch(() => {});
      postSaves();
    }
  }

  function readSaved(): void {
    saved = mod && hasSave() ? mod.FS.readFile(SAVE).slice() : null;
  }

  /** DRL writes its save and goes on; true once that is settled. */
  function keep(): boolean {
    if (!mod || !running) return true;
    keptAt = performance.now();
    let code: number;
    try {
      code = mod.ccall('ra_drl_keep', 'number', ['number'], [away ? 1 : 0]) as number;
    } catch (error) {
      // Never a half-written save in place of a whole one.
      if (saved) mod.FS.writeFile(SAVE, saved);
      void syncFs().catch(() => {});
      running = false;
      reportFatal(error);
      return true;
    }
    if (code === LEAVE.DONE) {
      readSaved();
      void syncFs().catch((error: unknown) => post({ type: 'log', level: 'warn', text: String(error) }));
      postSaves();
    }
    return code === LEAVE.DONE || code === LEAVE.NO_GAME || code === LEAVE.OVER;
  }

  /** Save & Quit: asked for until DRL does it, or says why not. */
  function leave(): void {
    if (!mod || !leaving) return;
    const done = (result: LeaveResult) => {
      const { id } = leaving!;
      leaving = null;
      void syncFs().then(
        () => post({ type: 'left', id, result }),
        () => post({ type: 'left', id, result }),
      );
    };
    if (leaving.saved) {
      if (engine?.session === 'menu') done('saved');
      return;
    }
    if (!running) return done('nothing');
    const code = mod.ccall('ra_drl_leave', 'number', [], []) as number;
    if (code === LEAVE.DONE) {
      leaving.saved = true;
      keepDue = false;
    } else if (code === LEAVE.TRAIT) done('trait');
    else if (code === LEAVE.QUESTION) done('question');
    else if (code !== LEAVE.BUSY) done('nothing');
  }

  /** Once a frame, when DRL goes to sleep. */
  function between(): void {
    if (!mod || !running || stopped) return;
    const now = performance.now();
    if (pressed && ++pressed.sleeps >= PRESS.sleeps && now - pressed.at >= PRESS.ms) {
      pressed = null;
      mod.ccall('ra_drl_release', null, [], []);
    }
    ask(leaving !== null || now - lastChange >= IDLE_AFTER_MS);
    if (leaving) leave();
    else if (keepDue && now - keptAt >= KEEP_RETRY_MS && keep()) keepDue = false;
  }

  /** An event for DRL's interface: seen by its next frame. */
  function press(name: string, args: ('number' | 'string')[], values: (number | string)[]): void {
    if (!mod || !running) return;
    mod.ccall(name, null, args, values);
    // What it changes is to be posted soon.
    lastChange = performance.now();
    pressed = { sleeps: 0, at: lastChange };
    wakeGame();
  }

  /** The graphical mode sleeps until the page draws again, which it does not while hidden. */
  const hidden = () => tiles !== undefined && document.visibilityState === 'hidden';

  function reportFatal(error: unknown): void {
    const given = (error as { kind?: string } | null)?.kind;
    const text = String(error);
    const kind =
      given === 'network' || given === 'integrity' || given === 'storage'
        ? given
        : /out of memory|RangeError|Cannot enlarge memory|memory access out of bounds/i.test(text)
          ? 'out-of-memory'
          : 'crash';
    const actions: Record<string, string> = {
      network: 'Check your connection and try again.',
      integrity: 'Reload the page to fetch a fresh copy of the game.',
      'out-of-memory': tiles
        ? 'Close other tabs or apps and try again, or choose the Text display in the game settings (it needs less memory).'
        : 'Close other tabs or apps and try again.',
      storage: 'Check that site storage is allowed for this page (private browsing can block it).',
      crash: hasSave()
        ? 'Start the game again and choose Continue game: DRL goes on from its last save.'
        : 'Start the game again.',
    };
    post({
      type: 'error',
      error: { kind, message: error instanceof Error ? error.message : text, action: actions[kind] },
    });
  }

  /** DRL writes settings.lua and drl.prc while it runs: keep them at once. */
  function changed(): void {
    lastChange = performance.now();
    if (lastChange - lastKept > 500) {
      lastKept = lastChange;
      keepFiles();
    }
  }

  /** A screen from port/ncurses.pas: characters (the alternate character set as 128 + its letter) and foreground colours. */
  function present(
    raw: Uint8Array | null,
    cols: number,
    rows: number,
    cx: number,
    cy: number,
    cursor: number,
  ) {
    if (!raw) return;
    const cells = new Uint8Array(cols * rows * 2);
    for (let i = 0; i < cols * rows; i++) {
      const ch = raw[i * 2]!;
      const attr = raw[i * 2 + 1]!;
      cells[i * 2] = attr & 0x80 ? (ch & 0x7f) | 0x80 : ch;
      cells[i * 2 + 1] = attr & 0x0f;
    }
    changed();
    // What the screen is goes first: the adapter shows some of it as sheets.
    ask(true);
    post(
      {
        type: 'frame',
        cols,
        rows,
        cells,
        cursor: { x: cx, y: cy, visible: cursor !== 0 },
        memoryBytes: memory?.buffer.byteLength ?? 0,
      },
      [cells.buffer],
    );
    postSaves();
  }

  /** The graphical mode's text (Valkyrie's GL console cells, port/webgl.js), when it changed. */
  function presentConsole(raw: Uint32Array): void {
    if (!lastConsole) tiles?.instanceStarted();
    tiles?.frameDrawn();
    if (lastConsole && lastConsole.length === raw.length && lastConsole.every((v, i) => v === raw[i])) return;
    lastConsole = raw.slice();
    const grid = consoleGrid(raw);
    if (!grid) return;
    changed();
    ask(true);
    post(
      {
        type: 'frame',
        cols: grid.cols,
        rows: grid.rows,
        cells: grid.cells,
        cursor: { x: 0, y: 0, visible: false },
        memoryBytes: memory?.buffer.byteLength ?? 0,
      },
      [grid.cells.buffer],
    );
    postSaves();
  }

  /** The graphical mode: DRL's window as large as the page shows it (settings.lua's window size). */
  function prepareSettings(): void {
    if (!mod || !tiles) return;
    const path = `${HOME}/settings.lua`;
    const text = mod.FS.analyzePath(path).exists ? mod.FS.readFile(path, { encoding: 'utf8' }) : null;
    mod.FS.writeFile(path, settingsForWindow(text, tiles.windowSize()));
  }

  /** A fresh DRL process: a new module instance, the player's files restored from IndexedDB. */
  async function instantiate(): Promise<void> {
    const { factory, module, data } = runtime;
    if (!factory || !module || !data) return;
    keys.length = 0;
    lastConsole = null;
    engine = null;
    engineJson = '';
    keptLevel = null;
    keepDue = false;
    saved = null;
    pressed = null;
    const surface = tiles?.surface();
    tiles?.beginInstance();
    mod = await factory({
      instantiateWasm(imports: WebAssembly.Imports, success: (instance: WebAssembly.Instance) => void) {
        WebAssembly.instantiate(module, imports).then((instance) => {
          for (const value of Object.values(instance.exports))
            if (value instanceof WebAssembly.Memory) memory = value;
          success(instance);
        }, reportFatal);
        return {};
      },
      locateFile: (path: string) => path,
      getPreloadedPackage: () => data.slice(0),
      print: (text: string) => post({ type: 'log', level: 'info', text }),
      printErr: (text: string) => post({ type: 'log', level: 'warn', text }),
      onAbort: (what: unknown) => reportFatal(new Error(`DRL stopped unexpectedly: ${String(what)}`)),
      raArgs: ['drl', ...(tiles ? ['--graphics', '--windowed'] : ['--console']), ...COMMON_ARGS],
      raPreopens: [HOME, '/'],
      ...(surface
        ? {
            canvas: surface.canvas,
            preinitializedWebGLContext: surface.gl,
            raConsole: presentConsole,
            raWindow: () => tiles!.window,
            preRun: [
              (m: DrlModule) => {
                // SDL's hints, from the environment: its canvas (SDL finds it by
                // selector) and the element it reads keys from.
                if (!m.ENV) return;
                m.ENV.SDL_EMSCRIPTEN_CANVAS_SELECTOR = tiles!.canvasSelector;
                m.ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT = tiles!.keyboardSelector;
                // One window that DRL cannot change, as on a Steam Deck (Valkyrie's
                // vsdlio.pas RunningUnderGamescope): its Fullscreen setting is not
                // offered, as the canvas alone would leave the page's controls and
                // dialogs behind; the site has its own full screen.
                m.ENV.XDG_CURRENT_DESKTOP = 'gamescope';
              },
            ],
          }
        : { raPresent: present }),
      raKeyTake: () => keys.shift() ?? -1,
      raOpen: (url: string) => post({ type: 'open', url }),
      raKeyWait: () =>
        keys.length
          ? undefined
          : new Promise<void>((resolve) => {
              wake = resolve;
              setTimeout(wakeGame, IDLE_POLL_MS);
            }),
      raSleep(ms: number): Promise<void> | undefined {
        if (stopped) return new Promise<void>(() => {});
        between();
        // The graphical mode draws a frame between sleeps: at most one a
        // display frame. Hidden, there are none: DRL stands still, except to
        // get to where it can save.
        if (tiles)
          return new Promise<void>((resolve) => {
            wake = resolve;
            requestAnimationFrame(() => resolve());
            if ((keepDue || leaving) && hidden()) setTimeout(resolve, ms);
          });
        if (keys.length) return undefined;
        if (performance.now() - lastChange < IDLE_AFTER_MS)
          return new Promise((resolve) => setTimeout(resolve, ms));
        return new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(wakeGame, IDLE_POLL_MS);
        });
      },
    });
    const { FS, IDBFS } = mod;
    for (const dir of [HOME, STORE]) if (!FS.analyzePath(dir).exists) FS.mkdir(dir);
    // The working directory of the C side too: Valkyrie reads settings.lua by
    // its relative name with Lua (luaL_dofile, C's fopen), which resolves it
    // against Emscripten's working directory, not WASI's (/home, the first
    // preopened directory). Set after start-up, which resets it.
    FS.chdir(HOME);
    FS.mount(IDBFS, { autoPersist: true }, STORE);
    try {
      await syncFs(true);
    } catch (error) {
      throw Object.assign(new Error(`Saved games could not be read: ${String(error)}`), { kind: 'storage' });
    }
    for (const name of KEPT) {
      const copy = `${KEPT_DIR}/${name}`;
      if (FS.analyzePath(copy).exists) FS.writeFile(`${HOME}/${name}`, FS.readFile(copy));
    }
  }

  /** The DRL folder as desktop DRL has it: user/ and the kept files (not the log). */
  function exportFiles(): SaveFile[] {
    if (!mod) return [];
    const files = listFiles(STORE, 'user/').filter((file) => !file.path.startsWith('user/.home/'));
    for (const name of KEPT) {
      const path = `${HOME}/${name}`;
      if (!mod.FS.analyzePath(path).exists) continue;
      const stat = mod.FS.stat(path);
      files.push({
        path: name,
        bytes: mod.FS.readFile(path),
        modifiedAt: Number(stat.mtime instanceof Date ? stat.mtime.getTime() : stat.mtime),
      });
    }
    return files;
  }

  async function init(message: Extract<ToWorker, { type: 'init' }>): Promise<void> {
    const parts = [message.glue, message.wasm, message.data];
    const loaded = parts.map(() => 0);
    const total = parts.reduce((sum, part) => sum + part.file.size, 0);
    const progress = () =>
      post({
        type: 'status',
        status: {
          stage: 'downloading',
          detail: 'Downloading game files',
          progress: { loaded: loaded.reduce((x, y) => x + y, 0), total },
        },
      });
    const files = await Promise.all(
      parts.map((part, i) =>
        fetchVerified(part.url, part.file, (n) => {
          loaded[i] = n;
          progress();
        }),
      ),
    );
    post({ type: 'status', status: { stage: 'initializing', detail: 'Starting the WebAssembly runtime' } });
    const glueUrl = URL.createObjectURL(new Blob([files[0]! as BlobPart], { type: 'text/javascript' }));
    try {
      runtime.factory = ((await import(/* @vite-ignore */ glueUrl)) as { default: ModuleFactory }).default;
    } finally {
      URL.revokeObjectURL(glueUrl);
    }
    // Compiled once, instantiated for each run; the bytes are not kept.
    runtime.module = await WebAssembly.compile(files[1]! as BufferSource);
    runtime.data = files[2]!.buffer as ArrayBuffer;
    files.length = 0;
    post({ type: 'status', status: { stage: 'restoring-saves', detail: 'Restoring saved games' } });
    await instantiate();
    lastHasSave = hasSave();
    post({ type: 'ready', hasSave: lastHasSave });
  }

  function run(): void {
    if (!mod || running || stopped) return;
    running = true;
    prepareSettings();
    post({ type: 'status', status: { stage: 'running' } });
    mod.ccall('ra_start', null, [], [], { async: true }).then(
      () => void exited(0),
      (error: unknown) => {
        const status =
          (error as { name?: string; status?: number } | null)?.name === 'ExitStatus'
            ? ((error as { status?: number }).status ?? 0)
            : null;
        if (status === null) {
          running = false;
          if (!stopped) reportFatal(error);
          return;
        }
        void exited(status);
      },
    );
  }

  /** DRL ended: by Exit at its main menu, or with an error of its own. */
  async function exited(status: number): Promise<void> {
    running = false;
    if (stopped) return;
    try {
      await syncFs();
    } catch {
      // autoPersist has already written each file as it closed.
    }
    tiles?.endInstance();
    if (status === 0) post({ type: 'exit' });
    else reportFatal(new Error(`DRL stopped with error ${status}.`));
  }

  function listFiles(dir: string, prefix: string): SaveFile[] {
    if (!mod) return [];
    const { FS } = mod;
    const files: SaveFile[] = [];
    if (!FS.analyzePath(dir).exists) return files;
    for (const name of FS.readdir(dir)) {
      if (name === '.' || name === '..') continue;
      const path = `${dir}/${name}`;
      const stat = FS.stat(path);
      if (FS.isDir(stat.mode)) files.push(...listFiles(path, `${prefix}${name}/`));
      else if (FS.isFile(stat.mode)) {
        const mtime = stat.mtime instanceof Date ? stat.mtime.getTime() : Number(stat.mtime);
        files.push({ path: `${prefix}${name}`, bytes: FS.readFile(path), modifiedAt: mtime });
      }
    }
    return files;
  }

  function mkdirs(path: string): void {
    if (!mod) return;
    let at = '';
    for (const part of path.split('/').filter(Boolean)) {
      at += `/${part}`;
      if (!mod.FS.analyzePath(at).exists) mod.FS.mkdir(at);
    }
  }

  async function importFiles(id: number, files: SaveFile[]): Promise<void> {
    if (!mod) {
      post({ type: 'imported', id, error: 'The game is not loaded.' });
      return;
    }
    try {
      for (const file of files) {
        const target = importPath(file.path);
        if (!target) throw new Error(`Unsupported file name: ${file.path}`);
        const full = `${HOME}/${target}`;
        mkdirs(full.slice(0, full.lastIndexOf('/')));
        mod.FS.writeFile(full, file.bytes);
      }
      await syncFs();
      lastHasSave = null;
      postSaves();
      post({ type: 'imported', id });
    } catch (error) {
      post({ type: 'imported', id, error: String(error) });
    }
  }

  return {
    receive(message: ToWorker): void {
      switch (message.type) {
        case 'init':
          init(message).catch(reportFatal);
          break;
        case 'start':
          run();
          break;
        case 'keys':
          keys.push(...message.keys);
          wakeGame();
          break;
        case 'act':
          press(
            'ra_drl_act',
            ['string', 'number', 'number', 'number'],
            [message.window, message.index, message.event, message.shift ? 1 : 0],
          );
          break;
        case 'click':
          press('ra_drl_click', ['number', 'number'], [message.x, message.y]);
          break;
        case 'continue':
          press('ra_drl_continue', [], []);
          break;
        case 'use':
          press('ra_drl_use', ['string'], [message.item]);
          break;
        case 'leave':
          leaving = { id: message.id, saved: false };
          leave();
          wakeGame();
          break;
        case 'visible':
          // Now if DRL is between turns, else as soon as it is.
          away = !message.visible;
          if (away) {
            keepDue = !keep();
            if (keepDue) wakeGame();
          }
          break;
        case 'flush':
          if (!leaving) keepDue = !keep();
          syncFs()
            .then(() => post({ type: 'flushed', id: message.id }))
            .catch((error: unknown) => post({ type: 'flushed', id: message.id, error: String(error) }));
          break;
        case 'export':
          if (!leaving) keepDue = !keep();
          syncFs()
            .then(() => post({ type: 'exported', id: message.id, files: exportFiles() }))
            .catch((error: unknown) =>
              post({ type: 'exported', id: message.id, files: [], error: String(error) }),
            );
          break;
        case 'import':
          void importFiles(message.id, message.files);
          break;
      }
    },
    /** The graphical mode, leaving: the module sleeps for good at its next wait and is let go. */
    stop(): void {
      stopped = true;
      running = false;
      wakeGame();
      tiles?.endInstance();
      mod = null;
      memory = null;
      runtime.factory = null;
      runtime.module = null;
      runtime.data = null;
    },
  };
}
