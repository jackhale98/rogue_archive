// SPDX-License-Identifier: NGPL
/**
 * Web Worker hosting the NetHack WebAssembly module (upstream's web build).
 *
 * NetHack calls the shim window port for every window operation and waits
 * for the answer (Asyncify); adapter/windowport.ts answers, the way tty does,
 * and sends the screen to the page. Each game is one run of the program: it
 * ends when you save (S), die or quit, and a fresh instance is prepared for
 * the next. Starting as a character with a save file continues that game, as
 * on a desktop install.
 *
 * Files: the game data is embedded at the root. /save (NetHack's save files,
 * save/<uid><name>) is an IDBFS mount, stored with the checkpoints below; the
 * score files (record, logfile, xlogfile, livelog) are kept in /scores (IDBFS)
 * and copied to the root before a game and back after it.
 *
 * A page can be closed, or stopped by the browser, at any moment, so the game
 * in progress is kept too, the way NetHack itself keeps it for a terminal that
 * died: its checkpoint files (config.h INSURANCE, "<uid><name>.<level>"),
 * written on entering a level and, here, while it waits for a command. They
 * are copied to /locks (IDBFS), which is stored at the first command, when the
 * page is hidden and every minute. Starting that character again is NetHack's
 * own "Old game in progress ... Recover". They go when the game does: saved,
 * won, lost or quit.
 */
import type { RuntimeFile, SaveFile } from '@rogue-archive/game-api';
import type { FromWorker, SavedGame, ToWorker, VerifiedFile } from './protocol.ts';
import { WindowPort, type NhFrame, type NhInput, type NhModule } from './windowport.ts';

const SAVE_DIR = '/save';
const SCORES_DIR = '/scores';
const LOCKS_DIR = '/locks';
/** The running game's level files, at the root (LEVELPREFIX): "<uid><name>.<number>". */
const LOCK_FILE = /^(\d.*)\.\d+$/;
/** While you play: how often the checkpoint is renewed (it takes a few ms) and stored. */
const CHECKPOINT_MS = 3000;
/** The player stopped to think: the checkpoint is brought up to date, whatever comes next. */
const PAUSE_MS = 400;
const STORE_MS = 60_000;
/** state fields (port/rogue-archive-glue.c). */
const RA_MOVES = 8;
const RA_COMMAND = 25;
const RA_OVER = 35;
const SCORE_FILES = ['record', 'logfile', 'xlogfile', 'livelog'];
/** NetHack runs as uid 0 here: save files are save/0<name>. */
const SAVE_PREFIX = '0';
/** The player's home directory, where NetHack looks for its .nethackrc. */
const HOME = '/home/nethack';
/** Options for every game (NETHACKOPTIONS, read after sysconf): no permanent
    inventory window (sysconf turns it on; the shell shows the inventory as a
    menu), and colour. */
const OPTIONS = '!perm_invent,color';
const CONFIG = ['BIND=mouse1:mouseaction', 'BIND=mouse2:therecmdmenu', ''].join('\n');

interface EmscriptenFS {
  mkdir(path: string): void;
  mount(type: unknown, opts: object, mountpoint: string): void;
  syncfs(populate: boolean, callback: (err: unknown) => void): void;
  readdir(path: string): string[];
  stat(path: string): { mode: number; mtime: Date | number };
  isFile(mode: number): boolean;
  readFile(path: string): Uint8Array;
  writeFile(path: string, data: Uint8Array): void;
  analyzePath(path: string): { exists: boolean };
  unlink(path: string): void;
  utime(path: string, atime: number, mtime: number): void;
}

interface Module extends NhModule {
  FS: EmscriptenFS;
  IDBFS: unknown;
  ENV: Record<string, string>;
  ccall(name: string, ret: string | null, types: string[], args: unknown[], opts?: object): unknown;
}

type ModuleFactory = (options: Record<string, unknown>) => Promise<Module>;

const scope = self as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  nhWindowCall?: (name: string, ...args: unknown[]) => Promise<unknown>;
};

function post(message: FromWorker, transfer?: Transferable[]): void {
  scope.postMessage(message, transfer);
}

let factory: ModuleFactory | null = null;
let wasmBinary: Uint8Array | null = null;
let mod: Module | null = null;
let port: WindowPort | null = null;
let running = false;
/** Item questions open the list of suitable items at once (native lists are on). */
let itemMenus = false;
/** The game reached its end (the hero died, won or quit): nothing is left to keep. */
let over = false;
let began = false;
/** The last checkpoint: when, on which move, when it was last stored; and the move the game is on. */
let checkpoint = { at: 0, moves: -1, stored: 0, now: -1 };
let current = '';
const inputs: NhInput[] = [];
let wake: ((input: NhInput) => void) | null = null;
let syncChain: Promise<void> = Promise.resolve();

function syncFs(populate = false): Promise<void> {
  const run = () =>
    new Promise<void>((resolve, reject) => {
      if (!mod) return resolve();
      mod.FS.syncfs(populate, (err) =>
        err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(),
      );
    });
  syncChain = syncChain.then(run, run);
  return syncChain;
}

async function fetchVerified(url: string, file: RuntimeFile, onProgress: (n: number) => void) {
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

function reportFatal(error: unknown): void {
  const given = (error as { kind?: string } | null)?.kind;
  const text = String(error);
  const kind =
    given === 'network' || given === 'integrity' || given === 'storage'
      ? given
      : /out of memory|RangeError|Cannot enlarge memory/i.test(text)
        ? 'out-of-memory'
        : 'crash';
  const actions: Record<string, string> = {
    network: 'Check your connection and try again.',
    integrity: 'Reload the page to fetch a fresh copy of the game.',
    'out-of-memory': 'Close other tabs or apps and try again.',
    storage: 'Check that site storage is allowed for this page (private browsing can block it).',
    crash: 'Return to the library and launch the game again: it continues from a moment ago.',
  };
  post({
    type: 'error',
    error: { kind, message: error instanceof Error ? error.message : text, action: actions[kind] },
  });
}

const mtimeOf = (path: string): number => {
  const { mtime } = mod!.FS.stat(path);
  return mtime instanceof Date ? mtime.getTime() : Number(mtime);
};

/** The checkpoint files in a directory. */
function lockFiles(dir: string): string[] {
  return mod?.FS.analyzePath(dir).exists ? mod.FS.readdir(dir).filter((name) => LOCK_FILE.test(name)) : [];
}
const owner = (file: string): string => LOCK_FILE.exec(file)?.[1] ?? '';

/** Whose files are in /locks because of this run (removed again when the game is). */
const mine = new Set<string>();

/**
 * Copies the running game's checkpoint to /locks (in memory; syncFs stores
 * it). Only while NetHack waits for a command: its level files and its state
 * file then belong together.
 */
function keepCheckpoint(): void {
  if (!mod) return;
  const { FS } = mod;
  const files = lockFiles('/');
  // (A new game's state file holds only a number until the first checkpoint.)
  const state = files.find((file) => file.endsWith('.0'));
  if (state && FS.readFile(`/${state}`).length < 1000) return;
  for (const file of files) {
    mine.add(owner(file));
    const kept = `${LOCKS_DIR}/${file}`;
    const mtime = mtimeOf(`/${file}`);
    if (FS.analyzePath(kept).exists && mtimeOf(kept) === mtime) continue;
    copy(`/${file}`, kept);
    FS.utime(kept, mtime, mtime);
  }
  for (const file of lockFiles(LOCKS_DIR))
    if (mine.has(owner(file)) && !files.includes(file)) FS.unlink(`${LOCKS_DIR}/${file}`);
}

/** Forgets the running game's checkpoint: it was saved, or is over. */
function dropCheckpoint(): void {
  for (const file of lockFiles(LOCKS_DIR)) if (mine.has(owner(file))) mod?.FS.unlink(`${LOCKS_DIR}/${file}`);
}

/**
 * Writes NetHack's checkpoint now if it can (it waits for a command) and
 * keeps it. Otherwise the last one stands, at most a few seconds old.
 */
function takeCheckpoint(): void {
  if (!mod || !running || over || !port?.atCommand) return;
  if (!mod._ra_checkpoint()) return;
  checkpoint = { ...checkpoint, at: Date.now(), moves: checkpoint.now };
  keepCheckpoint();
}

/** The same at most every few seconds, when the game has moved on. */
function refreshCheckpoint(): void {
  if (checkpoint.now === checkpoint.moves || Date.now() - checkpoint.at < CHECKPOINT_MS) return;
  takeCheckpoint();
}

let pause: ReturnType<typeof setTimeout> | undefined;

/** After each screen: keeps the checkpoint fresh, and drops it when the game ends. */
function watch(frame: NhFrame): void {
  clearTimeout(pause);
  if (frame.state[RA_OVER] === 1) {
    if (over) return;
    over = true;
    dropCheckpoint();
    void syncFs().catch(() => undefined);
    return;
  }
  if (!frame.waiting || frame.state[RA_COMMAND] !== 1) return;
  began = true;
  checkpoint.now = frame.state[RA_MOVES] ?? 0;
  refreshCheckpoint();
  if (checkpoint.now !== checkpoint.moves)
    pause = setTimeout(() => {
      try {
        takeCheckpoint();
      } catch (error) {
        reportFatal(error);
      }
    }, PAUSE_MS);
  const now = Date.now();
  if (now - checkpoint.stored < STORE_MS) return;
  checkpoint.stored = now;
  void syncFs().catch(() => undefined);
}

/** Games stopped without being saved: the kept checkpoints, by character. */
function interrupted(): Map<string, number> {
  const games = new Map<string, number>();
  for (const file of lockFiles(LOCKS_DIR))
    if (file.endsWith('.0')) games.set(owner(file), mtimeOf(`${LOCKS_DIR}/${file}`));
  return games;
}

/** A character's name as NetHack writes it in file names (files.c regularize()). */
const fileName = (name: string) => `${SAVE_PREFIX}${name.replace(/[./ ]/g, '_')}`;

/** Puts back the checkpoint of the character about to play, for NetHack to recover. */
function restoreCheckpoint(name: string): void {
  if (!mod) return;
  const { FS } = mod;
  // (NetHack drops a role suffix: "Bob-Val" plays Bob.)
  const names = new Set([fileName(name), fileName(name.split('-')[0]!)]);
  for (const [game, at] of interrupted()) {
    if (!names.has(game)) continue;
    mine.add(game);
    const save = `${SAVE_DIR}/${game}`;
    // Saved after the checkpoint: the save is the game.
    if (FS.analyzePath(save).exists && mtimeOf(save) > at) {
      dropCheckpoint();
      continue;
    }
    // (Dated now: NetHack clears level files older than three days.)
    for (const file of lockFiles(LOCKS_DIR))
      if (owner(file) === game) copy(`${LOCKS_DIR}/${file}`, `/${file}`);
  }
}

/** Saved games (save/<uid><name>) and interrupted ones, most recent first. */
function listSaves(): SavedGame[] {
  if (!mod) return [];
  const { FS } = mod;
  const saves: SavedGame[] = [];
  const stopped = interrupted();
  for (const file of FS.readdir(SAVE_DIR)) {
    if (file.startsWith('.')) continue;
    const stat = FS.stat(`${SAVE_DIR}/${file}`);
    if (!FS.isFile(stat.mode)) continue;
    const name = file.replace(/^\d+/, '');
    if (!name) continue;
    const modifiedAt = mtimeOf(`${SAVE_DIR}/${file}`);
    if ((stopped.get(file) ?? -1) > modifiedAt) continue;
    stopped.delete(file);
    saves.push({ name, modifiedAt });
  }
  for (const [game, modifiedAt] of stopped)
    saves.push({ name: game.replace(/^\d+/, ''), modifiedAt, interrupted: true });
  return saves.sort((a, b) => b.modifiedAt - a.modifiedAt);
}

function copy(from: string, to: string): void {
  if (!mod?.FS.analyzePath(from).exists) return;
  mod.FS.writeFile(to, mod.FS.readFile(from));
}

/** A fresh NetHack process: a new module instance, files restored from IndexedDB. */
async function instantiate(): Promise<void> {
  if (!factory || !wasmBinary) return;
  inputs.length = 0;
  const binary = wasmBinary;
  mod = await factory({
    // Upstream's build takes the module's own instantiation hook (not
    // wasmBinary): the bytes downloaded and verified above are used.
    instantiateWasm(
      imports: WebAssembly.Imports,
      receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
    ) {
      (
        WebAssembly.instantiate(
          binary as BufferSource,
          imports,
        ) as Promise<WebAssembly.WebAssemblyInstantiatedSource>
      ).then(
        (result) => receive(result.instance, result.module),
        (error: unknown) => reportFatal(error),
      );
      return {};
    },
    noInitialRun: true,
    // The C library reads the environment as the module starts: HOME (for
    // ~/.nethackrc) and NETHACKOPTIONS are set before that.
    preRun: [
      (m: { ENV: Record<string, string> }) => {
        m.ENV.HOME = HOME;
        m.ENV.NETHACKOPTIONS = OPTIONS;
      },
    ],
    locateFile: (path: string) => path,
    print: (text: string) => post({ type: 'log', level: 'info', text }),
    printErr: (text: string) => post({ type: 'log', level: 'warn', text }),
    onAbort: (what: unknown) => reportFatal(new Error(`NetHack stopped unexpectedly: ${String(what)}`)),
  });
  const { FS, IDBFS } = mod;
  for (const dir of [SAVE_DIR, SCORES_DIR, LOCKS_DIR]) {
    if (!FS.analyzePath(dir).exists) FS.mkdir(dir);
    // (Saves and checkpoints are stored together, by syncFs: NetHack deletes a
    // save as it restores it, which must not be stored before the game's checkpoint.)
    FS.mount(IDBFS, { autoPersist: dir === SCORES_DIR }, dir);
  }
  try {
    await syncFs(true);
  } catch (error) {
    throw Object.assign(new Error(`Saved games could not be read: ${String(error)}`), { kind: 'storage' });
  }
  for (const file of SCORE_FILES) copy(`${SCORES_DIR}/${file}`, `/${file}`);
  // One game at a time runs here, so its level files need no slot of their own
  // (sysconf MAXPLAYERS: "alock.0"): without it NetHack names them after the
  // character, as on a single-player install, and offers to recover them.
  const sysconf = new TextDecoder().decode(FS.readFile('/sysconf'));
  FS.writeFile('/sysconf', new TextEncoder().encode(sysconf.replace(/^MAXPLAYERS=.*$/m, '')));
}

async function init(message: Extract<ToWorker, { type: 'init' }>): Promise<void> {
  const parts: VerifiedFile[] = [message.glue, message.wasm];
  const loaded = parts.map(() => 0);
  const total = parts.reduce((sum, part) => sum + part.file.size, 0);
  const progress = () =>
    post({
      type: 'status',
      status: {
        stage: 'downloading',
        detail: 'Downloading game files',
        progress: { loaded: loaded.reduce((a, b) => a + b, 0), total },
      },
    });
  const [glue, wasm] = await Promise.all(
    parts.map((part, i) =>
      fetchVerified(part.url, part.file, (n) => {
        loaded[i] = n;
        progress();
      }),
    ),
  );
  post({ type: 'status', status: { stage: 'initializing', detail: 'Starting the WebAssembly runtime' } });
  const glueUrl = URL.createObjectURL(new Blob([glue!], { type: 'text/javascript' }));
  try {
    factory = ((await import(/* @vite-ignore */ glueUrl)) as { default: ModuleFactory }).default;
  } finally {
    URL.revokeObjectURL(glueUrl);
  }
  wasmBinary = wasm!;
  post({ type: 'status', status: { stage: 'restoring-saves', detail: 'Restoring saved games' } });
  await instantiate();
  post({ type: 'ready', saves: listSaves() });
}

function nextInput(): Promise<NhInput> {
  const queued = inputs.shift();
  if (queued) return Promise.resolve(queued);
  return new Promise((resolve) => {
    wake = resolve;
  });
}

async function start(name: string): Promise<void> {
  if (!mod || running) return;
  running = true;
  over = false;
  began = false;
  // (Never stored: it is at the first command.)
  checkpoint = { at: 0, moves: -1, stored: 0, now: -1 };
  mine.clear();
  current = name;
  post({ type: 'status', status: { stage: 'running' } });
  try {
    await instantiate();
  } catch (error) {
    reportFatal(error);
    return;
  }
  const game = mod!;
  restoreCheckpoint(name);
  port = new WindowPort({
    nextInput,
    frame: (frame) => {
      watch(frame);
      // The interrupted game the player chose to continue: NetHack asks what to do with it.
      if (frame.waiting && frame.ask?.query.startsWith('Old game in progress')) {
        inputs.unshift({ answer: { dialog: frame.dialog, key: 'r'.charCodeAt(0) } });
        return;
      }
      const cells = frame.cells.slice();
      const under = frame.under.slice();
      const tiles = frame.tiles.slice();
      post({ type: 'frame', ...frame, cells, under, tiles }, [
        cells.buffer,
        under.buffer,
        tiles.buffer,
        frame.state.buffer,
      ]);
    },
    message: (text) => post({ type: 'message', text }),
    delay: () => new Promise((resolve) => setTimeout(resolve, 40)),
  });
  const windows = port;
  windows.setItemMenus(itemMenus);
  windows.attach(game);
  // (The game waits for each answer: one that fails would leave it waiting for ever.)
  scope.nhWindowCall = async (name: string, ...args: unknown[]) => {
    try {
      return await windows.call(name, ...args);
    } catch (error) {
      reportFatal(error);
      throw error;
    }
  };
  // NetHack's configuration file (~/.nethackrc, read before NETHACKOPTIONS):
  // the touch layer's mouse buttons. A tap is mouse1, NetHack's click action
  // (travel, or move, attack, open next to the hero); a long press is
  // mouse2, its menu of what can be done at a place.
  if (!game.FS.analyzePath(HOME).exists) game.FS.mkdir(HOME);
  game.FS.writeFile(`${HOME}/.nethackrc`, new TextEncoder().encode(CONFIG));
  game.ccall('shim_graphics_set_callback', null, ['string'], ['nhWindowCall']);
  // main(argc, argv): "nethack -u <name>".
  const args = ['nethack', '-u', name];
  const argv = game._malloc(4 * (args.length + 1));
  args.forEach((arg, i) => {
    const bytes = new TextEncoder().encode(arg).length + 1;
    const ptr = game._malloc(bytes);
    game.stringToUTF8(arg, ptr, bytes);
    game.setValue(argv + 4 * i, ptr, '*');
  });
  game.setValue(argv + 4 * args.length, 0, '*');
  try {
    await game.ccall('main', 'number', ['number', 'number'], [args.length, argv], { async: true });
  } catch (error) {
    if ((error as { name?: string } | null)?.name !== 'ExitStatus') {
      running = false;
      // (The checkpoint kept a moment ago is stored, to continue from.)
      void syncFs().catch(() => undefined);
      reportFatal(error);
      return;
    }
  }
  await exited(windows.closingText);
}

async function exited(scores = ''): Promise<void> {
  running = false;
  port = null;
  for (const file of SCORE_FILES) copy(`/${file}`, `${SCORES_DIR}/${file}`);
  // NetHack removed its level files: the game was saved, or is over. (Left
  // there, it could not go on with them: they are kept.)
  if (lockFiles('/').length === 0) dropCheckpoint();
  try {
    await syncFs();
  } catch {
    // Tried again when the page is hidden or left.
  }
  const saved = !!mod?.FS.analyzePath(`${SAVE_DIR}/${SAVE_PREFIX}${current}`).exists;
  try {
    await instantiate();
  } catch (error) {
    reportFatal(error);
    return;
  }
  post({ type: 'exit', saved, played: began || over, saves: listSaves(), scores: saved ? '' : scores });
}

function listFiles(): SaveFile[] {
  if (!mod) return [];
  const { FS } = mod;
  const files: SaveFile[] = [];
  for (const dir of [SAVE_DIR, SCORES_DIR, LOCKS_DIR])
    for (const name of FS.readdir(dir)) {
      if (name === '.' || name === '..') continue;
      const path = `${dir}/${name}`;
      const stat = FS.stat(path);
      if (!FS.isFile(stat.mode)) continue;
      files.push({ path: `${dir.slice(1)}/${name}`, bytes: FS.readFile(path), modifiedAt: mtimeOf(path) });
    }
  return files;
}

async function importFiles(id: number, files: SaveFile[]): Promise<void> {
  if (!mod) {
    post({ type: 'imported', id, error: 'The game is not loaded.' });
    return;
  }
  try {
    const { FS } = mod;
    // An interrupted game's checkpoint: several files that belong together, for a
    // character with no game here.
    const games = new Set(
      files
        .map((file) => file.path.split('/').pop() ?? '')
        .filter((name) => LOCK_FILE.test(name))
        .map(owner),
    );
    for (const game of games) {
      if (FS.analyzePath(`${SAVE_DIR}/${game}`).exists || interrupted().has(game))
        throw new Error(`There is already a game for ${game.replace(/^\d+/, '')} here.`);
    }
    for (const file of files) {
      const name = file.path.split('/').pop() ?? '';
      if (!name || name.startsWith('.')) throw new Error(`Unsupported file name: ${file.path}`);
      if (LOCK_FILE.test(name)) {
        FS.writeFile(`${LOCKS_DIR}/${name}`, file.bytes);
        continue;
      }
      if (SCORE_FILES.includes(name)) {
        FS.writeFile(`${SCORES_DIR}/${name}`, file.bytes);
        continue;
      }
      // A save file from another install (save/<uid><name>): this one runs as uid 0.
      const character = name.replace(/^\d+/, '') || name;
      let target = `${SAVE_DIR}/${SAVE_PREFIX}${character}`;
      for (let n = 2; FS.analyzePath(target).exists; n++)
        target = `${SAVE_DIR}/${SAVE_PREFIX}${character}-${n}`;
      FS.writeFile(target, file.bytes);
    }
    await syncFs();
    post({ type: 'imported', id });
    post({ type: 'saves', saves: listSaves() });
  } catch (error) {
    post({ type: 'imported', id, error: String(error) });
  }
}

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  switch (message.type) {
    case 'init':
      init(message).catch(reportFatal);
      break;
    case 'start':
      void start(message.name);
      break;
    case 'input': {
      const input: NhInput | null = message.answer
        ? { answer: message.answer }
        : message.click !== undefined
          ? { click: message.click }
          : message.key !== undefined
            ? { key: message.key }
            : null;
      if (!input) break;
      // (Before the command starts: it may lead to a question, where no checkpoint is possible.)
      if (wake) refreshCheckpoint();
      clearTimeout(pause);
      const resolve = wake;
      if (resolve) {
        wake = null;
        resolve(input);
      } else inputs.push(input);
      break;
    }
    case 'options':
      itemMenus = message.itemMenus;
      port?.setItemMenus(itemMenus);
      break;
    case 'flush':
      try {
        takeCheckpoint();
      } catch (error) {
        reportFatal(error);
      }
      syncFs()
        .then(() => post({ type: 'flushed', id: message.id }))
        .catch((error: unknown) => post({ type: 'flushed', id: message.id, error: String(error) }));
      break;
    case 'export':
      takeCheckpoint();
      syncFs()
        .then(() => post({ type: 'exported', id: message.id, files: listFiles() }))
        .catch((error: unknown) =>
          post({ type: 'exported', id: message.id, files: [], error: String(error) }),
        );
      break;
    case 'import':
      void importFiles(message.id, message.files);
      break;
  }
};
