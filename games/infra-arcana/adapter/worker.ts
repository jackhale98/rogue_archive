// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Web Worker hosting the Infra Arcana WebAssembly module.
 *
 * The game runs its own loop and stops in port/host-web.js (Asyncify) when it
 * waits for the player or lets time pass; what it drew and what it asks go to
 * the page, input comes back.
 *
 * Saving: the game's own files are stored as soon as it has written them, and
 * a level in progress a moment after each turn (engine.ts, store.ts). What
 * the game shows after writing a file is held back until the file is stored,
 * so a game that says it is saved is.
 */
import type { RuntimeFile, SaveFile } from '@rogue-archive/game-api';
import { isInProgress, parseAsk } from './ask.ts';
import { packLevel, unpackLevel } from './level-file.ts';
import { HOME, Shadow, USER, UserFiles, restore, type EngineModule } from './engine.ts';
import { EVENT, type EngineEvent } from './input.ts';
import { INFO, type FromWorker, type ToWorker, type VerifiedFile } from './protocol.ts';
import { LEVEL_FORMAT, Store, type Change, type EngineFiles, type Level } from './store.ts';

/** The level is stored once the player pauses this long, */
const PAUSE_MS = 300;
/** or this long after the first turn that is not stored yet. */
const LATEST_MS = 2000;
/** Storage that does not answer must not stop the game. */
const PATIENCE_MS = 5000;
/** A level that stops the game this often as it is taken up is given up. */
const MOST_ATTEMPTS = 3;

/** The files an import may bring: the game's own, and the level in progress. */
export const LEVEL_FILE = 'level-in-progress.ialevel';
const USER_FILE = /^(save|highscores|config\.ini|[\w ()-]+\.txt)$/;

type ModuleFactory = (options: Record<string, unknown>) => Promise<EngineModule>;
type Answer = (event: EngineEvent | null) => void;

const scope = self as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};
const post = (message: FromWorker, transfer?: Transferable[]) => scope.postMessage(message, transfer);
const warn = (text: string) => post({ type: 'log', level: 'warn', text });

type Frame = Extract<FromWorker, { type: 'frame' }>;

/** The engine the site ships now. */
let shipped: { buildId: string; files: EngineFiles } | null = null;
let store: Store | null = null;

let module: EngineModule | null = null;
let engineFiles: EngineFiles | null = null;
let engineBuild = '';
/** Counts engines: what an old one still says is not heard. */
let generation = 0;
let started = false;

/** The game waits for input, and this answers it. */
let pending: Answer | null = null;
let timeout = -1;
let timer: ReturnType<typeof setTimeout> | undefined;
/** `kept` input was meant for the screen it was given on, so the game cannot throw it away. */
let queue: { event: EngineEvent; kept: boolean }[] = [];
let wakeSleep: (() => void) | null = null;
/** The size of the text screen the page wants. */
let screenSize: EngineEvent | null = null;

/** The wait on show, and the game's own number for it. */
let wait = 0;
let waitNr = -1;
let held: Frame | null = null;

let visible = true;
let clock = 0;
let since = 0;

/** A character is being made, played or mourned: there is something to keep. */
let inGame = false;
let mainMenu = false;
let shadow = new Shadow();
let userFiles = new UserFiles();
/** The stored record of the level is complete. */
let levelStored = false;
/** Something is stored that a game that is over leaves behind. */
let levelLeft = false;
/** The level is being taken up, and has shown nothing yet. */
let takingUp = false;
let unsavedSince = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let storing: Promise<void> | null = null;
const settled: (() => void)[] = [];

function ticks(): number {
  return Math.floor(visible ? clock + (performance.now() - since) : clock);
}

function setClock(value: number): void {
  clock = value;
  since = performance.now();
}

// ---------------------------------------------------------------------------
// The engine's host (port/host-web.js)

function present(ops: Uint8Array, info: Int32Array, ask: string | null): void {
  const waiting = info[INFO.waiting] === 1;
  if (waiting && info[INFO.waitNr] !== waitNr) {
    waitNr = info[INFO.waitNr]!;
    wait++;
  }
  const frame: Frame = { type: 'frame', ops, info, ask, wait, inGame };
  if (waiting && ask !== null) {
    held = frame;
    const said = parseAsk(ask);
    mainMenu = said?.screen === 'main';
    if (said) inGame = frame.inGame = isInProgress(said, inGame);
  } else {
    postFrame(frame);
  }
}

function postFrame(frame: Frame): void {
  post(frame, [frame.ops.buffer, frame.info.buffer]);
}

function hostWait(ms: number, done: Answer): void {
  pending = done;
  timeout = ms;
  for (const resolve of settled.splice(0)) resolve();
  if (held) void arrived(generation);
  else proceed();
}

/** The game waits on a new screen: what it wrote is stored first, then the screen is shown. */
async function arrived(engine: number): Promise<void> {
  const files = module ? userFiles.changes(module) : null;
  const left = !inGame && (levelStored || levelLeft);
  if (files && (files.written.size > 0 || files.removed.length > 0 || left)) {
    await Promise.race([
      commit(files).catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, PATIENCE_MS)),
    ]);
    if (engine !== generation) return;
  }
  const frame = held;
  held = null;
  if (frame) postFrame(frame);
  if (takingUp) {
    takingUp = false;
    void store?.forgetAttempts().catch(() => {});
  }
  // The level of an old engine is done: the next game gets the one the site has now.
  if (mainMenu && shipped && engineBuild !== shipped.buildId) {
    void launch(null).catch(reportFatal);
    return;
  }
  if (inGame) saveSoon();
  proceed();
}

/** Gives the game the next input, or a moment to animate. */
function proceed(): void {
  if (!pending || held) return;
  clearTimeout(timer);
  const next = queue.shift();
  if (next) {
    answer(next.event);
    return;
  }
  if (timeout >= 0 && visible) timer = setTimeout(() => answer(null), timeout);
}

function answer(event: EngineEvent | null): void {
  const done = pending;
  if (!done) return;
  clearTimeout(timer);
  pending = null;
  try {
    done(event);
  } catch (error) {
    if ((error as { name?: string } | null)?.name !== 'ExitStatus') reportFatal(error);
  }
}

function hostSleep(ms: number, done: () => void): void {
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    wakeSleep = null;
    try {
      done();
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== 'ExitStatus') reportFatal(error);
    }
  };
  // A hidden page has nothing to animate, and may soon be closed.
  wakeSleep = finish;
  setTimeout(finish, visible ? ms : 0);
}

// ---------------------------------------------------------------------------
// Storing

function saveSoon(): void {
  const now = performance.now();
  unsavedSince ||= now;
  clearTimeout(saveTimer);
  const delay = visible ? Math.min(PAUSE_MS, Math.max(0, unsavedSince + LATEST_MS - now)) : 0;
  saveTimer = setTimeout(() => void commit().catch(() => {}), delay);
}

/** Resolves when the game waits: only then can it be captured. */
async function engineWaits(): Promise<void> {
  while (started && module && !pending) await new Promise<void>((resolve) => settled.push(resolve));
}

/**
 * Stores what is not stored yet, as it is when the storage gets to it.
 * Resolves once everything up to the call is stored.
 */
function commit(files?: Pick<Change, 'written' | 'removed'>): Promise<void> {
  const previous = storing ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => commitNow(files));
  storing = next;
  const clear = () => {
    if (storing === next) storing = null;
  };
  next.then(clear, clear);
  return next;
}

async function commitNow(files?: Pick<Change, 'written' | 'removed'>): Promise<void> {
  await engineWaits();
  const engine = module;
  if (!engine || !store) return;
  clearTimeout(saveTimer);
  const change: Change = files ?? userFiles.changes(engine);
  const { written, removed } = change;
  if (inGame) {
    const whole = !levelStored;
    if (whole) shadow = new Shadow();
    const { state, pages } = shadow.capture(engine);
    const level: Level = {
      ...state,
      format: LEVEL_FORMAT,
      buildId: engineBuild,
      ticks: ticks(),
      savedAt: Date.now(),
    };
    change.level = { level, pages, whole };
    if (whole && engineFiles) change.engine = { buildId: engineBuild, files: engineFiles };
  } else if (levelStored || levelLeft) {
    change.level = null;
  }
  unsavedSince = 0;
  if (!change.level && change.level !== null && !written?.size && !removed?.length) return;
  try {
    await store.commit(change);
    levelStored = !!change.level;
    levelLeft = false;
    problem(null);
  } catch (error) {
    // Nothing of it was stored: next time, everything.
    levelStored = false;
    levelLeft = true;
    userFiles = new UserFiles();
    problem(error instanceof Error ? error.message : String(error));
    throw error;
  }
}

let lastProblem: string | null = null;
function problem(text: string | null): void {
  if (text === lastProblem) return;
  lastProblem = text;
  post({ type: 'storage', problem: text });
}

// ---------------------------------------------------------------------------
// Starting

const factories = new Map<string, Promise<ModuleFactory>>();

function factoryOf(buildId: string, glue: Uint8Array): Promise<ModuleFactory> {
  let factory = factories.get(buildId);
  if (!factory) {
    const url = URL.createObjectURL(new Blob([glue as BlobPart], { type: 'text/javascript' }));
    factory = (import(/* @vite-ignore */ url) as Promise<{ default: ModuleFactory }>)
      .then((loaded) => loaded.default)
      .finally(() => URL.revokeObjectURL(url));
    factories.set(buildId, factory);
  }
  return factory;
}

/** The engine a level was played with: the site's, or the one stored with it. */
async function engineFor(level: Level): Promise<EngineFiles | null> {
  if (level.format !== LEVEL_FORMAT) return null;
  if (level.buildId === shipped?.buildId) return shipped.files;
  return (await store?.engine(level.buildId)) ?? null;
}

/** Starts an engine: at its main menu, or in the level it was left in. */
async function launch(level: Level | null): Promise<void> {
  if (!shipped || !store) return;
  const files = level ? await engineFor(level) : shipped.files;
  if (!files) throw new Error('The engine of the level in progress is missing.');
  const id = ++generation;
  engineFiles = files;
  engineBuild = level?.buildId ?? shipped.buildId;
  pending = null;
  held = null;
  queue = [];
  waitNr = -1;
  clearTimeout(timer);
  clearTimeout(saveTimer);
  shadow = new Shadow();
  userFiles = new UserFiles();
  inGame = false;
  levelStored = false;
  levelLeft = (await store.level()) !== null;
  takingUp = level !== null;
  setClock(level?.ticks ?? 0);
  const current =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A) => {
      if (id === generation) run(...args);
    };
  const factory = await factoryOf(engineBuild, files.glue);
  const data = files.data;
  const engine = await factory({
    wasmBinary: files.wasm,
    locateFile: (path: string) => path,
    getPreloadedPackage: () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    print: (text: string) => post({ type: 'log', level: 'info', text }),
    printErr: (text: string) => warn(text),
    onAbort: (what: unknown) => reportFatal(new Error(`The game stopped unexpectedly: ${String(what)}`)),
    onExit: () => void ended(id),
    raHost: {
      present: current(present),
      wait: current(hostWait),
      sleep: current(hostSleep),
      flush: current(() => {
        queue = queue.filter((entry) => entry.kept);
      }),
      ticks,
      seed: () => crypto.getRandomValues(new Uint32Array(1))[0]!,
    },
  });
  if (id !== generation) return;
  module = engine;
  engine.FS.chdir(HOME);
  userFiles.install(engine, await store.files());
  if (!level) {
    if (screenSize) queue.push({ event: screenSize, kept: true });
    run(engine, []);
    return;
  }
  const pages = await store.pages();
  // It waits at once, and must not be answered before the old one has taken its place.
  run(engine, ['--resume']);
  restore(engine, level, pages);
  shadow.adopt(engine, level);
  inGame = true;
  levelStored = true;
  setClock(level.ticks);
  if (screenSize) queue.push({ event: screenSize, kept: true });
  // It has shown nothing here yet: let it draw and tell everything.
  answer([EVENT.redraw, 0, 0]);
}

function run(engine: EngineModule, args: string[]): void {
  started = true;
  try {
    engine.callMain(args);
  } catch (error) {
    if ((error as { name?: string } | null)?.name !== 'ExitStatus') reportFatal(error);
  }
}

/** The player left through the main menu. */
async function ended(engine: number): Promise<void> {
  if (engine !== generation) return;
  started = false;
  inGame = false;
  await commit().catch(() => {});
  post({ type: 'exit' });
}

async function start(): Promise<void> {
  if (started || !store) return;
  post({ type: 'status', status: { stage: 'running' } });
  const level = await store.level();
  if (level) {
    try {
      if ((await store.countAttempt()) > MOST_ATTEMPTS) throw new Error('It stopped the game before.');
      await launch(level);
      return;
    } catch (error) {
      // Better the main menu than nothing; what was saved on the stairs is still there.
      warn(`The level in progress could not be continued: ${String(error)}`);
      post({ type: 'notice', text: 'The level in progress could not be continued.' });
    }
  }
  await launch(null);
}

async function fetchVerified(url: string, file: RuntimeFile, onProgress: (loaded: number) => void) {
  const failed = (message: string, kind: string) => Object.assign(new Error(message), { kind });
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw failed(`Could not download ${file.path}.`, 'network');
  }
  if (!response.ok || !response.body)
    throw failed(`Could not download ${file.path} (HTTP ${response.status}).`, 'network');
  const bytes = new Uint8Array(file.size);
  const reader = response.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.length > bytes.length)
      throw failed(`${file.path} is larger than expected.`, 'integrity');
    bytes.set(value, loaded);
    loaded += value.length;
    onProgress(loaded);
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (loaded !== file.size || hex !== file.sha256)
    throw failed(`${file.path} failed its integrity check.`, 'integrity');
  return bytes;
}

async function init(message: Extract<ToWorker, { type: 'init' }>): Promise<void> {
  const parts: VerifiedFile[] = [message.glue, message.wasm, message.data];
  const loaded = parts.map(() => 0);
  const total = parts.reduce((sum, part) => sum + part.file.size, 0);
  const [glue, wasm, data] = await Promise.all(
    parts.map((part, i) =>
      fetchVerified(part.url, part.file, (n) => {
        loaded[i] = n;
        post({
          type: 'status',
          status: {
            stage: 'downloading',
            detail: 'Downloading game files',
            progress: { loaded: loaded.reduce((x, y) => x + y, 0), total },
          },
        });
      }),
    ),
  );
  shipped = { buildId: message.buildId, files: { glue: glue!, wasm: wasm!, data: data! } };
  post({ type: 'status', status: { stage: 'restoring-saves', detail: 'Restoring saved games' } });
  try {
    store = await Store.open();
  } catch (error) {
    throw Object.assign(new Error(`Saved games could not be read: ${String(error)}`), { kind: 'storage' });
  }
  post({ type: 'ready' });
}

function reportFatal(error: unknown): void {
  const given = (error as { kind?: string } | null)?.kind;
  const text = String(error);
  const kind =
    given === 'network' || given === 'integrity' || given === 'storage'
      ? given
      : /out of memory|RangeError|Cannot enlarge memory/i.test(text)
        ? 'out-of-memory'
        : 'crash';
  // Nothing after this is worth keeping: the level stays as it was at the last turn.
  generation++;
  clearTimeout(timer);
  clearTimeout(saveTimer);
  pending = null;
  started = false;
  for (const resolve of settled.splice(0)) resolve();
  module = null;
  const actions = {
    network: 'Check your connection and try again.',
    integrity: 'Reload the page to fetch a fresh copy of the game.',
    'out-of-memory': 'Close other tabs or apps and try again.',
    storage: 'Check that site storage is allowed for this page (private browsing can block it).',
    crash: 'Start the game again: it goes on from the last turn.',
  };
  post({
    type: 'error',
    error: { kind, message: error instanceof Error ? error.message : text, action: actions[kind] },
  });
}

// ---------------------------------------------------------------------------
// Files in and out

async function exportFiles(): Promise<SaveFile[]> {
  if (!store) return [];
  const files: SaveFile[] = [...(await store.files())]
    // A finished game leaves an empty save.
    .filter(([, file]) => file.bytes.length > 0)
    .map(([path, file]) => ({ path, ...file }));
  const level = await store.level();
  if (level)
    files.push({
      path: LEVEL_FILE,
      bytes: await packLevel(level, await store.pages()),
      modifiedAt: level.savedAt,
    });
  return files;
}

async function importFiles(files: readonly SaveFile[]): Promise<void> {
  if (!store) throw new Error('The game is not loaded.');
  if (inGame)
    throw new Error(
      'A game is in progress. Finish it, or save it on the stairs, and import from the main menu.',
    );
  const written = new Map<string, { bytes: Uint8Array; modifiedAt: number }>();
  let level: Change['level'];
  for (const file of files) {
    const name = file.path.split('/').at(-1) ?? '';
    if (name === LEVEL_FILE) {
      const packed = await unpackLevel(file.bytes);
      if (packed.level.format !== LEVEL_FORMAT || packed.level.buildId !== shipped?.buildId)
        throw new Error('This level in progress was saved by another version of the game here.');
      level = { ...packed, whole: true };
    } else if (USER_FILE.test(name)) {
      written.set(name, { bytes: file.bytes, modifiedAt: file.modifiedAt });
    } else {
      throw new Error(`Not a file of Infra Arcana: ${name}`);
    }
  }
  await store.commit({
    written,
    ...(level && shipped ? { level, engine: shipped } : {}),
  });
  if (!started) return;
  // The game reads its files when it starts.
  await launch(level ? level.level : null);
}

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  switch (message.type) {
    case 'init':
      init(message).catch(reportFatal);
      break;
    case 'start':
      start().catch(reportFatal);
      break;
    case 'events':
      if (message.wait !== undefined && (message.wait !== wait || !pending || held)) break;
      queue.push(...message.events.map((entry) => ({ event: entry, kept: message.wait !== undefined })));
      proceed();
      break;
    case 'screen':
      screenSize = [EVENT.resize, message.cols, message.rows];
      if (!started) break;
      queue.push({ event: screenSize, kept: true });
      proceed();
      break;
    case 'visible':
      if (message.visible === visible) break;
      setClock(ticks());
      visible = message.visible;
      if (visible) {
        proceed();
      } else {
        clearTimeout(timer);
        wakeSleep?.();
        if (inGame) saveSoon();
      }
      break;
    case 'flush':
      commit().then(
        () => post({ type: 'flushed', id: message.id }),
        (error: unknown) => post({ type: 'flushed', id: message.id, error: String(error) }),
      );
      break;
    case 'export':
      commit()
        .then(exportFiles)
        .then(
          (files) => post({ type: 'exported', id: message.id, files }),
          (error: unknown) => post({ type: 'exported', id: message.id, files: [], error: String(error) }),
        );
      break;
    case 'import':
      importFiles(message.files).then(
        () => post({ type: 'imported', id: message.id }),
        (error: unknown) =>
          post({
            type: 'imported',
            id: message.id,
            error: error instanceof Error ? error.message : String(error),
          }),
      );
      break;
  }
};

export { USER };
