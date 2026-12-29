// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The worker the game runs in. The engine runs its own loop and stops in
 * port/host-web.js (Asyncify) to wait for the player. A game is one run of the
 * program, as on a terminal, so each has an engine of its own.
 *
 * Saving. The engine writes its save file whenever it waits for a command
 * (port/keep.cpp), and says so (`kept`). That file, and whatever else the game
 * wrote, is stored in the browser when the player pauses, at the latest after
 * two seconds, and at once for a new character, when the page is hidden, when
 * the character has died and when the game ends.
 */
import type { SaveFile } from '@rogue-archive/game-api';
import type { Ask } from './ask.ts';
import {
  EngineFiles,
  GAME_FILE,
  MEMORY_FILE,
  SAVE_SUFFIX,
  savedGames,
  toImport,
  toStored,
  type EngineFS,
} from './files.ts';
import type { Download, FromWorker, SavedGame, ToWorker } from './protocol.ts';
import { Store, type UserFile } from './store.ts';

/** The game is stored once the player pauses this long, */
const PAUSE_MS = 700;
/** or this long after the first command that is not stored yet: about 10 KB, so it may be often. */
const LATEST_MS = 2000;
/** The event of a key (port/host.hpp). */
const KEY = 1;

interface Engine {
  FS: EngineFS;
  callMain(args: string[]): unknown;
}

/** What port/host-web.js calls. */
interface EngineHost {
  poll(): [type: number, a: number] | null;
  wait(done: () => void): void;
  yield(done: () => void): void;
  now(): number;
  screen(characters: Uint8Array, columns: number, lines: number, x: number, y: number): void;
  level(characters: Uint8Array, width: number, height: number): void;
  ask(json: string): void;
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
let playing: { name: string; files: EngineFiles } | null = null;
let broken = false;
let visible = true;

let queue: number[] = [];
/** Ends the wait the engine is in. */
let resume: (() => void) | null = null;
/** The number of that wait. */
let asked = 0;
/** The last wait at which the game wrote its save file. */
let kept = 0;
/** It has written it since it was started. */
let begun = false;

// ---------------------------------------------------------------------------
// The engine's host

const host: EngineHost = {
  poll() {
    const key = queue.shift();
    return key === undefined ? null : [KEY, key];
  },
  wait(done) {
    resume = done;
    if (queue.length > 0) proceed();
  },
  // A walk or a rest looks for a key now and then: let one arrive.
  yield: (done) => void setTimeout(() => guard(done), 0),
  now: () => performance.now(),
  screen(characters, columns, lines, x, y) {
    post({ type: 'screen', characters, columns, lines, x, y }, [characters.buffer]);
  },
  level(characters, width, height) {
    post({ type: 'level', characters, width, height }, [characters.buffer]);
  },
  ask(json) {
    const { wait, ask, kept: wrote, dead } = JSON.parse(json) as Ask;
    asked = wait;
    if (wrote) kept = wait;
    post({ type: 'ask', json });
    // The last file and the scores are written before the scores are shown.
    if (dead || ask.kind === 'scores' || (wrote && !begun)) void commit().catch(() => {});
    else if (wrote) commitSoon();
    begun ||= wrote === true;
  },
};

function guard(work: () => void): void {
  try {
    work();
  } catch (error) {
    failed(error);
  }
}

function proceed(): void {
  const done = resume;
  resume = null;
  if (done) guard(done);
}

function push(keys: readonly number[], wait?: number): void {
  // The answer to a question that is not asked any more.
  if (wait !== undefined && (wait !== asked || !resume)) return;
  queue.push(...keys);
  proceed();
}

// ---------------------------------------------------------------------------
// Storing

let timer: ReturnType<typeof setTimeout> | undefined;
/** When the first command was given that is not stored; 0: all are. */
let since = 0;

function commitSoon(): void {
  const now = performance.now();
  since ||= now;
  clearTimeout(timer);
  const latest = Math.max(0, since + LATEST_MS - now);
  timer = setTimeout(() => void commit().catch(() => {}), visible ? Math.min(PAUSE_MS, latest) : 0);
}

let storing: Promise<void> = Promise.resolve();
let problem: string | null = null;

/** Stores what the game wrote. One after the other: a later state must not be overtaken. */
function commit(): Promise<void> {
  clearTimeout(timer);
  since = 0;
  const mine = storing.catch(() => {}).then(commitNow);
  storing = mine;
  return mine;
}

async function commitNow(): Promise<void> {
  if (!store || !playing) return;
  const { name, files } = playing;
  const wait = kept;
  const written = files.written();
  if (written.size === 0) return;
  const changes = toStored(name, written);
  try {
    await store.commit(changes.written, changes.removed);
  } catch (error) {
    files.forget(written.keys());
    report(error instanceof Error ? error.message : String(error));
    throw error;
  }
  for (const [file, content] of changes.written) stored.set(file, content);
  for (const file of changes.removed) stored.delete(file);
  report(null);
  post({ type: 'stored', wait, at: Date.now() });
}

function report(text: string | null): void {
  if (text !== problem) post({ type: 'storage', problem: text });
  problem = text;
}

const saves = (): SavedGame[] => savedGames(stored);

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
      printErr: (text: string) => post({ type: 'log', level: 'warn', text }),
      onAbort: (what: unknown) => failed(new Error(`The game stopped: ${String(what)}`)),
      onExit,
    });
  // An engine that cannot start is known before there is a character.
  await create(host, () => {});
  post({ type: 'ready', saves: saves() });
}

/** An engine is on its way for the character who was chosen. */
let opening = false;

async function start({ name, restore, seed }: Extract<ToWorker, { type: 'start' }>): Promise<void> {
  if (playing || opening || !create) return;
  opening = true;
  const files = new Map(stored);
  for (const file of stored.keys()) if (file.endsWith(SAVE_SUFFIX)) files.delete(file);
  // A new character begins with what the last one who died had learnt.
  const from = stored.get(restore ? `${name}${SAVE_SUFFIX}` : MEMORY_FILE);
  if (from) files.set(GAME_FILE, from);
  queue = [];
  kept = 0;
  begun = false;
  const engine = await create(host, (code) => void ended(code));
  playing = { name, files: new EngineFiles(engine.FS, files) };
  opening = false;
  post({ type: 'status', status: { stage: 'running' } });
  guard(() => engine.callMain(seed === undefined ? [] : ['-s', String(seed)]));
}

/** The game saved and ended, or is over; or an error ended it, which is told only after this. */
async function ended(code: number): Promise<void> {
  await Promise.resolve();
  if (broken || !playing) return;
  if (code !== 0) return failed(new Error(`The game stopped (${code}).`));
  const { name } = playing;
  await commit().catch(() => {});
  playing = null;
  resume = null;
  post({ type: 'exit', saved: stored.has(`${name}${SAVE_SUFFIX}`), saves: saves() });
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
  await commit();
  return [...stored].map(([path, file]) => ({ path, ...file }));
}

async function importFiles(given: readonly SaveFile[]): Promise<void> {
  if (!store) throw new Error('The game is not loaded.');
  const added = toImport(given, stored);
  await store.commit(added, []);
  for (const [file, content] of added) stored.set(file, content);
  post({ type: 'saves', saves: saves() });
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
    case 'keys':
      push(message.keys, message.wait);
      break;
    case 'visible':
      visible = message.visible;
      if (!visible) void commit().catch(() => {});
      break;
    case 'flush':
      reply(message.id, commit());
      break;
    case 'export':
      reply(message.id, exportFiles());
      break;
    case 'import':
      reply(message.id, importFiles(message.files));
      break;
  }
};
