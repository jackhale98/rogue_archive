// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The worker the game runs in. The engine runs its own loop and stops in
 * port/host-web.js (Asyncify) to wait for the player or to let time pass.
 *
 * Saving. What the game wrote to its files is stored when it next waits, and
 * the page only hears of that wait once it is stored: a game that says it is
 * saved is. When the player pauses, or the page is hidden, the game also
 * writes its own autosave (EV_KEEP), so that a page the phone closes loses
 * little; the game's Continue list offers it like any other.
 */
import type { SaveFile } from '@rogue-archive/game-api';
import { isUserFile, UserFiles, type EngineFS } from './files.ts';
import { EVENT, type EngineEvent } from './input.ts';
import type { Download, FromWorker, Shows, ToWorker } from './protocol.ts';
import { Store, type UserFile } from './store.ts';
import { reasonOf } from './text.ts';

/** The game is kept once the player pauses this long, */
const PAUSE_MS = 700;
/** or this long after the first turn that is not kept yet. */
const LATEST_MS = 10_000;
/** Storage that does not answer must not stop the game. */
const PATIENCE_MS = 5000;

interface Engine {
  FS: EngineFS;
  callMain(args: string[]): unknown;
}

/** What port/host-web.js calls. */
interface EngineHost {
  poll(): EngineEvent | null;
  wait(milliseconds: number, wake: boolean, done: () => void): void;
  now(): number;
  visible(): boolean;
  setting(n: number): number;
  frame(width: number, height: number, rects: Int32Array, pixels: Uint8Array, shows: number[]): void;
  ask(json: string): void;
}

const scope = self as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};
const post = (message: FromWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer);

let engine: Engine | null = null;
let files: UserFiles | null = null;
let store: Store | null = null;
let running = false;
/** An error stopped the engine. */
let broken = false;
/** What the game printed since it last waited. */
const printed: string[] = [];
let visible = true;
let windowSize = [0, 0];

const queue: EngineEvent[] = [];
/** Ends the wait the engine is in. */
let resume: (() => void) | null = null;
/** That wait ends early for an event. */
let wakes = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The page has not drawn the last frame yet, */
let drawing = false;
/** and the next one waits for that. */
let ahead = false;

/** What the game asks, until everything it wrote before is stored, */
let unsaid: string | null = null;
let said = '';
/** which this waits for. */
let saying: Promise<void> = Promise.resolve();
/** The number of its wait. */
let asked = 0;
/** It waits for a command, in a game: it can be kept. */
let atCommand = false;
let inGame = false;
/** When the first turn began that is not kept; 0: all are. */
let unkeptSince = 0;
let keepTimer: ReturnType<typeof setTimeout> | undefined;

// ---------------------------------------------------------------------------
// The engine's host

const host: EngineHost = {
  poll() {
    const event = queue.shift() ?? null;
    if (event?.[0] === EVENT.keep) unkeptSince = 0;
    else if (event && event[0] !== EVENT.shown && event[0] !== EVENT.redraw) atCommand = false;
    return event;
  },
  wait(milliseconds, wake, done) {
    resume = done;
    wakes = wake;
    if (unsaid === null) pass(milliseconds);
    else saying = say(unsaid).then(() => pass(milliseconds));
  },
  now: () => performance.now(),
  visible: () => visible,
  setting: (n) => (n === 0 ? crypto.getRandomValues(new Uint32Array(1))[0]! : windowSize[n - 1]!),
  frame(width, height, rects, pixels, [covered, map, cameraX, cameraY, playerX, playerY]) {
    drawing = true;
    const shows: Shows = {
      covered: covered === 1,
      map: map ? { camera: [cameraX!, cameraY!], player: [playerX!, playerY!] } : null,
    };
    post({ type: 'frame', width, height, rects, pixels, shows }, [rects.buffer, pixels.buffer]);
  },
  ask(json) {
    unsaid = json;
  },
};

/** Lets the wait last its time; one that waits for the player has none (< 0). */
function pass(milliseconds: number): void {
  if (wakes && queue.length > 0) proceed();
  else if (milliseconds >= 0) timer = setTimeout(tick, visible ? milliseconds : 0);
}

/** The animations while the game waits for the player are no faster than the page. */
function tick(): void {
  ahead = wakes && drawing && visible;
  if (!ahead) proceed();
}

function proceed(): void {
  const done = resume;
  if (!done || unsaid !== null) return;
  clearTimeout(timer);
  resume = null;
  ahead = false;
  try {
    done();
  } catch (error) {
    failed(error);
  }
}

/** The game waits on something new. */
async function say(json: string): Promise<void> {
  const { wait, ask, status } = JSON.parse(json) as { wait: number; ask: { kind: string }; status: unknown };
  asked = wait;
  inGame = status !== null;
  atCommand = inGame && ask.kind === 'command';
  if (!inGame) unkeptSince = 0;
  const changed = files!.changes();
  if (changed.written.size > 0 || changed.removed.length > 0)
    await Promise.race([
      commit(changed).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, PATIENCE_MS)),
    ]);
  unsaid = null;
  printed.length = 0;
  said = json;
  post({ type: 'ask', json, saved: files!.saved() });
  if (atCommand) keepSoon();
  else clearTimeout(keepTimer);
}

function push(events: readonly EngineEvent[]): void {
  queue.push(...events);
  if (wakes) proceed();
}

// ---------------------------------------------------------------------------
// Keeping and storing

function keepSoon(): void {
  const now = performance.now();
  unkeptSince ||= now;
  clearTimeout(keepTimer);
  const latest = Math.max(0, unkeptSince + LATEST_MS - now);
  keepTimer = setTimeout(() => void keep().catch(() => {}), visible ? Math.min(PAUSE_MS, latest) : 0);
}

/** The game writes its autosave, if it can now, and all it wrote is stored. */
async function keep(): Promise<void> {
  clearTimeout(keepTimer);
  await saying;
  // The engine has done it, and waits again, when this returns.
  const wait = atCommand ? asked : 0;
  if (atCommand && unkeptSince) push([[EVENT.keep, 0, 0]]);
  if (files) await commit(files.changes());
  if (wait) post({ type: 'kept', wait });
}

let storing: Promise<void> = Promise.resolve();
let problem: string | null = null;

/** One after the other: a later state of a file must not be overtaken. */
function commit({ written, removed }: { written: Map<string, UserFile>; removed: string[] }): Promise<void> {
  const mine = storing
    .catch(() => {})
    .then(async () => {
      if (!store || (written.size === 0 && removed.length === 0)) return;
      try {
        await store.commit(written, removed);
      } catch (error) {
        files?.forget(removed);
        report(error instanceof Error ? error.message : String(error));
        throw error;
      }
      report(null);
      post({ type: 'stored', at: Date.now() });
    });
  storing = mine;
  return mine;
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
  } catch (error) {
    throw problemOf(`Saved games could not be read: ${String(error)}`, 'storage');
  }

  // The bytes that were checked are the ones that run.
  const url = URL.createObjectURL(new Blob([glueBytes as BlobPart], { type: 'text/javascript' }));
  const { default: create } = (await import(/* @vite-ignore */ url)) as {
    default: (options: Record<string, unknown>) => Promise<Engine>;
  };
  URL.revokeObjectURL(url);
  engine = await create({
    raHost: host,
    wasmBinary: wasmBytes,
    locateFile: (name: string) => name,
    getPreloadedPackage: () => dataBytes.buffer,
    print: (text: string) => {
      printed.push(text);
      post({ type: 'log', level: 'info', text });
    },
    printErr: (text: string) => post({ type: 'log', level: 'warn', text }),
    onAbort: (what: unknown) => failed(new Error(`The game stopped: ${String(what)}`)),
    onExit: (code: number) => void ended(code),
  });
  files = new UserFiles(engine.FS);
  files.install(await store.files());
  post({ type: 'ready' });
}

function start(width: number, height: number): void {
  if (running || !engine) return;
  running = true;
  windowSize = [width, height];
  post({ type: 'status', status: { stage: 'running' } });
  try {
    engine.callMain([]);
  } catch (error) {
    failed(error);
  }
}

/**
 * The player quit from the main menu; or an error did, which is told only after
 * this. What the game itself cannot go on from it prints, and ends with a number.
 */
async function ended(code: number): Promise<void> {
  await Promise.resolve();
  if (broken) return;
  if (code !== 0) return failed(new Error(reasonOf(printed) || `The game stopped (${code}).`));
  running = false;
  if (files) await commit(files.changes()).catch(() => {});
  post({ type: 'exit' });
}

function failed(error: unknown): void {
  // How Emscripten leaves main().
  if ((error as { name?: string } | null)?.name === 'ExitStatus') return;
  broken = true;
  running = false;
  resume = null;
  files = null;
  clearTimeout(timer);
  clearTimeout(keepTimer);
  const text = error instanceof Error ? error.message : String(error);
  const given = (error as { kind?: 'network' | 'integrity' | 'storage' } | null)?.kind;
  const kind = given ?? (/memory/i.test(text) && !/out of bounds/i.test(text) ? 'out-of-memory' : 'crash');
  const action = {
    network: 'Check your connection and try again.',
    integrity: 'Reload the page to get a fresh copy of the game.',
    storage: 'Check that this page may store data (private browsing can prevent it).',
    'out-of-memory': 'Close other tabs or apps and try again.',
    crash: 'Start the game again: it goes on where it was last kept.',
  }[kind];
  post({ type: 'error', error: { kind, message: text, action } });
}

// ---------------------------------------------------------------------------
// Files in and out

async function exportFiles(): Promise<SaveFile[]> {
  await keep();
  return [...((await store?.files()) ?? [])].map(([path, file]) => ({ path, ...file }));
}

async function importFiles(given: readonly SaveFile[]): Promise<void> {
  if (!files) throw new Error('The game is not loaded.');
  if (inGame) throw new Error('Save the game in progress first (S), then import from the main menu.');
  const added = new Map<string, UserFile>();
  for (const { path, bytes, modifiedAt } of given) {
    if (!isUserFile(path)) throw new Error(`${path} is not a file of IVAN.`);
    added.set(path, { bytes, modifiedAt });
  }
  await commit({ written: added, removed: [] });
  files.install(added);
  // The main menu, now with the games that came.
  if (said && unsaid === null)
    post({
      type: 'ask',
      json: JSON.stringify({ ...(JSON.parse(said) as object), messages: [] }),
      saved: files.saved(),
    });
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
      start(message.width, message.height);
      break;
    case 'events':
      push(message.events);
      break;
    case 'current':
      drawing = false;
      if (ahead) proceed();
      break;
    case 'visible':
      if (message.visible === visible) break;
      visible = message.visible;
      if (!visible) void keep().catch(() => {});
      push([[EVENT.shown, 0, 0]]);
      break;
    case 'flush':
      reply(message.id, keep());
      break;
    case 'export':
      reply(message.id, exportFiles());
      break;
    case 'import':
      reply(message.id, importFiles(message.files));
      break;
  }
};
