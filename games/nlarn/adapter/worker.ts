// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The worker the game runs in. The engine runs its own loop and stops in
 * port/host-web.js (Asyncify) to wait for the player. A game is one run of the
 * program, as on a terminal, so each has an engine of its own.
 *
 * Saving. The game writes its save file when a character is new and on the
 * stairs. In between the worker has it written (port/keep.c) and stores it in
 * the browser: once the player pauses, after three seconds at the latest, and
 * at once when the page is hidden. That works while the game waits for a
 * command and at the lists of things and the menus of buildings (`keeps` in
 * ask.ts), not in the middle of a question: then it is done after it.
 */
import type { SaveFile } from '@rogue-archive/game-api';
import type { Ask } from './ask.ts';
import {
  EngineFiles,
  GAME_FILE,
  HOME,
  SAVE_SUFFIX,
  savedGames,
  settledName,
  SETTINGS_FILE,
  toImport,
  toStored,
  type EngineFS,
} from './files.ts';
import { EVENT, type Download, type Event, type FromWorker, type ToWorker } from './protocol.ts';
import { Store, type UserFile } from './store.ts';

/** The game is kept once the player pauses this long, */
const PAUSE_MS = 700;
/** or this long after the first command that is not kept yet: it takes a twentieth of a second and more. */
const LATEST_MS = 3000;
/** How long leaving waits for something the game is still showing. */
const PATIENCE_MS = 3000;
const ESCAPE = 27;

interface Engine {
  FS: EngineFS;
  callMain(args: string[]): unknown;
}

/** What port/host-web.js calls. */
interface EngineHost {
  poll(): readonly number[] | null;
  text(): string;
  wait(milliseconds: number, done: () => void): void;
  sleep(milliseconds: number, done: () => void): void;
  screen(cells: Uint32Array, columns: number, lines: number, x: number, y: number): void;
  map(cells: Uint32Array, columns: number, lines: number): void;
  ask(json: string): void;
  random(): number;
  time(): number;
}

const scope = self as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};
const post = (message: FromWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer);

/** Starts an engine; set once the files are here. */
let create: ((host: EngineHost, ended: (code: number) => void) => Promise<Engine>) | null = null;
let store: Store | null = null;
/** All files in the browser's storage. */
let stored = new Map<string, UserFile>();
/** The character who plays. */
let playing: { name: string; files: EngineFiles; engine: Engine } | null = null;
let broken = false;
let visible = true;
/** What the game printed last: why it could not go on. */
let printed = '';

let queue: Event[] = [];
/** The words of the event the game took last. */
let words = '';
/** Ends the wait the engine is in. */
let resume: (() => void) | null = null;
let waitTimer: ReturnType<typeof setTimeout> | undefined;
/** What the game waits for. */
const NOTHING = { wait: 0, keeps: false, someone: false };
let asked = NOTHING;
/** Told as soon as the game asks for something. */
const listeners: (() => void)[] = [];
/** The last wait whose game is in the save file as it was then. */
let kept = 0;
/** The game is over: there is no save file any more, whatever the engine still has. */
let over = false;

/** The dice; a test's are the same each time (xorshift32, as in tests/conformance/engine.mjs). */
let dice: number | null = null;
function random(): number {
  if (dice === null) return crypto.getRandomValues(new Uint32Array(1))[0]!;
  dice ^= dice << 13;
  dice ^= dice >>> 17;
  dice ^= dice << 5;
  dice >>>= 0;
  return dice;
}

// ---------------------------------------------------------------------------
// The engine's host

const host: EngineHost = {
  poll() {
    const event = queue.shift();
    if (!event) return null;
    if (typeof event[1] !== 'string') return event as readonly number[];
    words = event[1];
    return [event[0]];
  },
  text: () => words,
  wait(milliseconds, done) {
    resume = done;
    if (queue.length > 0) proceed();
    else if (milliseconds >= 0) waitTimer = setTimeout(proceed, milliseconds);
  },
  sleep: (milliseconds, done) => void setTimeout(() => guard(done), milliseconds),
  screen(cells, columns, lines, x, y) {
    post({ type: 'screen', cells, columns, lines, x, y }, [cells.buffer]);
  },
  map(cells, columns, lines) {
    post({ type: 'map', cells, columns, lines }, [cells.buffer]);
  },
  ask(json) {
    const { wait, keeps, kept: wrote, dead, status } = JSON.parse(json) as Ask;
    // Written because the worker wanted it: nothing new for the page. What the
    // game writes on the stairs is the state before that turn was over.
    const mine = wrote === true && wait === asked.wait;
    asked = { wait, keeps: keeps === true, someone: status !== null };
    if (mine) kept = wait;
    else post({ type: 'ask', json });
    if (dead && !over) {
      over = true;
      void commit().catch(() => {});
    } else if (wrote) void commit().catch(() => {});
    if (!mine && asked.keeps && !over) keepSoon();
    for (const tell of listeners.splice(0)) tell();
  },
  random,
  time: () => Math.floor(Date.now() / 1000),
};

function guard(work: () => void): void {
  try {
    work();
  } catch (error) {
    failed(error);
  }
}

function proceed(): void {
  clearTimeout(waitTimer);
  const done = resume;
  resume = null;
  if (done) guard(done);
}

function push(events: readonly Event[], wait?: number): void {
  // The answer to a question that is not asked any more.
  if (wait !== undefined && (wait !== asked.wait || !resume)) return;
  queue.push(...events);
  proceed();
}

// ---------------------------------------------------------------------------
// Keeping and storing

let timer: ReturnType<typeof setTimeout> | undefined;
/** When the first command was given that is not kept; 0: all are. */
let since = 0;

function keepSoon(): void {
  const now = performance.now();
  since ||= now;
  clearTimeout(timer);
  const latest = Math.max(0, since + LATEST_MS - now);
  // Somebody new is there to stay from the first moment.
  timer = setTimeout(keep, visible && kept > 0 ? Math.min(PAUSE_MS, latest) : 0);
}

/** Has the game write its save file, if it can now; storing it follows (ask). */
function keep(): boolean {
  clearTimeout(timer);
  if (!playing || over || !resume || !asked.keeps || kept === asked.wait) return false;
  since = 0;
  push([[EVENT.keep]]);
  return true;
}

/** The game's next question, but no longer than it is worth waiting for. */
const nextAsk = (): Promise<void> =>
  new Promise((resolve) => {
    listeners.push(resolve);
    setTimeout(resolve, PATIENCE_MS);
  });

/** All of it as it is now. `leave`: what is open is closed first, as with Escape. */
async function settle(leave: boolean): Promise<void> {
  if (leave && !resume && playing) await nextAsk();
  for (let i = 0; leave && i < 12 && asked.someone && !over && !asked.keeps && resume; i++) {
    const next = nextAsk();
    push([[EVENT.key, ESCAPE]]);
    await next;
  }
  keep();
  await commit();
}

let storing: Promise<void> = Promise.resolve();
let problem: string | null = null;

/** Stores what the game wrote. One after the other: a later state must not be overtaken. */
function commit(): Promise<void> {
  const mine = storing.catch(() => {}).then(commitNow);
  storing = mine;
  return mine;
}

async function commitNow(): Promise<void> {
  if (!store || !playing) return;
  const { name, files } = playing;
  const wait = kept;
  const written = files.written();
  const save = `${name}${SAVE_SUFFIX}`;
  if (over) written.delete(GAME_FILE);
  const removed = over && stored.has(save) ? [save] : [];
  if (written.size === 0 && removed.length === 0) return;
  const changes = toStored(name, written);
  try {
    await store.commit(changes, removed);
  } catch (error) {
    files.forget();
    report(error instanceof Error ? error.message : String(error));
    throw error;
  }
  for (const [file, content] of changes) stored.set(file, content);
  for (const file of removed) stored.delete(file);
  report(null);
  post({ type: 'stored', wait, at: Date.now() });
}

function report(text: string | null): void {
  if (text !== problem) post({ type: 'storage', problem: text });
  problem = text;
}

// ---------------------------------------------------------------------------
// Starting and ending

const problemOf = (message: string, kind: string) => Object.assign(new Error(message), { kind });

async function download({ url, file }: Download, progress: (loaded: number) => void): Promise<Uint8Array> {
  const response = await fetch(url).catch(() => null);
  if (!response?.ok || !response.body)
    throw problemOf(
      `${file.path} could not be downloaded${response ? ` (HTTP ${response.status})` : ''}.`,
      'network',
    );
  const bytes = new Uint8Array(file.size);
  let loaded = 0;
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    if (loaded + part.value.length > file.size) throw problemOf(`${file.path} is too long.`, 'integrity');
    bytes.set(part.value, loaded);
    loaded += part.value.length;
    progress(loaded);
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  if (loaded !== file.size || hex !== file.sha256)
    throw problemOf(`${file.path} is not the file that was published.`, 'integrity');
  return bytes;
}

async function init({ glue, wasm, data }: Extract<ToWorker, { type: 'init' }>): Promise<void> {
  const parts = [glue, wasm, data];
  const total = parts.reduce((sum, part) => sum + part.file.size, 0);
  const loaded = parts.map(() => 0);
  const [glueBytes, wasmBytes, dataBytes] = (await Promise.all(
    parts.map((part, i) =>
      download(part, (n) => {
        loaded[i] = n;
        const progress = { loaded: loaded.reduce((a, b) => a + b), total };
        post({
          type: 'status',
          status: { stage: 'downloading', detail: 'Downloading game files', progress },
        });
      }),
    ),
  )) as [Uint8Array, Uint8Array, Uint8Array];

  post({ type: 'status', status: { stage: 'restoring-saves', detail: 'Restoring saved games' } });
  try {
    store = await Store.open();
    stored = await store.files();
  } catch (error) {
    throw problemOf(`Saved games could not be read: ${String(error)}`, 'storage');
  }

  // The bytes that were checked are the ones that run.
  const url = URL.createObjectURL(new Blob([glueBytes as BlobPart], { type: 'text/javascript' }));
  const { default: factory } = (await import(/* @vite-ignore */ url)) as {
    default: (options: Record<string, unknown>) => Promise<Engine>;
  };
  URL.revokeObjectURL(url);
  create = (raHost, onExit) =>
    factory({
      raHost,
      wasmBinary: wasmBytes,
      locateFile: (name: string) => name,
      getPreloadedPackage: () => dataBytes.slice().buffer,
      print: (text: string) => post({ type: 'log', level: 'info', text }),
      printErr: (text: string) => {
        printed = text;
        post({ type: 'log', level: 'warn', text });
      },
      onAbort: (what: unknown) => failed(new Error(`The game stopped: ${String(what)}`)),
      onExit,
    });
  // An engine that cannot start is known before there is a character.
  await create(host, () => {});
  const name = settledName(stored.get(SETTINGS_FILE));
  post({ type: 'ready', saves: await savedGames(stored), ...(name === undefined ? {} : { name }) });
}

/** An engine is on its way for the character who was chosen. */
let opening = false;

async function start({ name, restore, seed }: Extract<ToWorker, { type: 'start' }>): Promise<void> {
  if (playing || opening || !create) return;
  opening = true;
  const files = new Map(stored);
  for (const file of stored.keys()) if (file.endsWith(SAVE_SUFFIX)) files.delete(file);
  const save = restore ? stored.get(`${name}${SAVE_SUFFIX}`) : undefined;
  if (save) files.set(GAME_FILE, save);
  queue = [];
  asked = NOTHING;
  kept = 0;
  over = false;
  since = 0;
  printed = '';
  dice = seed ?? null;
  const engine = await create(host, (code) => void ended(code));
  playing = { name, engine, files: new EngineFiles(engine.FS, files) };
  opening = false;
  post({ type: 'status', status: { stage: 'running' } });
  guard(() => engine.callMain([save ? '--resume' : name]));
}

/** The game saved and ended, or is over; or an error ended it, which is told only after this. */
async function ended(code: number): Promise<void> {
  await Promise.resolve();
  if (broken || !playing) return;
  if (code !== 0) return failed(new Error(printed || `The game stopped (${code}).`));
  clearTimeout(timer);
  const { name, engine } = playing;
  over ||= !engine.FS.readdir(HOME).includes(GAME_FILE);
  await commit().catch(() => {});
  playing = null;
  resume = null;
  post({ type: 'exit', saved: stored.has(`${name}${SAVE_SUFFIX}`), saves: await savedGames(stored) });
}

function failed(error: unknown): void {
  // How Emscripten leaves main().
  if ((error as { name?: string } | null)?.name === 'ExitStatus') return;
  broken = true;
  playing = null;
  resume = null;
  clearTimeout(timer);
  const text = error instanceof Error ? error.message : String(error);
  const given = (error as { kind?: 'network' | 'integrity' | 'storage' } | null)?.kind;
  const kind = given ?? (/memory/i.test(text) && !/out of bounds/i.test(text) ? 'out-of-memory' : 'crash');
  const action = {
    network: 'Check your connection and try again.',
    integrity: 'Reload the page to get a fresh copy of the game.',
    storage: 'Check that this page may store data (private browsing can prevent it).',
    'out-of-memory': 'Close other tabs or apps and try again.',
    crash: 'Start the game again: it goes on where it was last stored.',
  }[kind];
  post({ type: 'error', error: { kind, message: text, action } });
}

// ---------------------------------------------------------------------------
// Files in and out

async function exportFiles(): Promise<SaveFile[]> {
  await settle(false);
  return [...stored].map(([path, file]) => ({ path, ...file }));
}

async function importFiles(given: readonly SaveFile[]): Promise<void> {
  if (!store) throw new Error('The game is not loaded.');
  const added = await toImport(given, stored);
  await store.commit(added, []);
  for (const [file, content] of added) stored.set(file, content);
  post({ type: 'saves', saves: await savedGames(stored) });
}

function reply(id: number, work: Promise<SaveFile[] | void>): void {
  work.then(
    (result) => post({ type: 'done', id, ...(result ? { files: result } : {}) }),
    (error: unknown) =>
      post({ type: 'done', id, error: error instanceof Error ? error.message : String(error) }),
  );
}

scope.onmessage = ({ data: message }) => {
  switch (message.type) {
    case 'init':
      init(message).catch(failed);
      break;
    case 'start':
      start(message).catch(failed);
      break;
    case 'events':
      push(message.events, message.wait);
      break;
    case 'visible':
      visible = message.visible;
      if (!visible) keep();
      break;
    case 'flush':
      reply(message.id, settle(message.leave ?? false));
      break;
    case 'export':
      reply(message.id, exportFiles());
      break;
    case 'import':
      reply(message.id, importFiles(message.files));
      break;
  }
};
