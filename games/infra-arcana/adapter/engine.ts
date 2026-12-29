// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Keeps a level in progress. Infra Arcana saves on stairs only, and its save
 * holds no level, so what is kept is the engine itself while it waits for the
 * player: its memory and the two numbers that say where in the program it is
 * (Asyncify's record of the suspended calls, and the stack pointer). A new
 * engine of the same build takes them over and goes on from there.
 *
 * Between two turns the game changes a few dozen pages of its memory, so only
 * those are compared, copied and stored.
 */

/** The parts of the Emscripten module this uses (scripts/build.sh). */
export interface EngineModule {
  HEAPU8: Uint8Array;
  Asyncify: { currData: number | null };
  stackSave(): number;
  stackRestore(pointer: number): void;
  growMemory(size: number): unknown;
  _sbrk(increment: number): number;
  callMain(args: string[]): number;
  FS: {
    chdir(path: string): void;
    mkdirTree(path: string): void;
    readdir(path: string): string[];
    stat(path: string): { mode: number; size: number; mtime: Date | number };
    isFile(mode: number): boolean;
    readFile(path: string): Uint8Array;
    writeFile(path: string, bytes: Uint8Array): void;
    unlink(path: string): void;
  };
}

export const PAGE_SIZE = 8192;

/** Where the engine was; with its pages, all that a new one needs. */
export interface EngineState {
  /** Bytes of linear memory, and how many of them the program uses. */
  memory: number;
  used: number;
  /** Asyncify's record of the calls that wait. */
  asyncify: number;
  stack: number;
}

export type Page = readonly [index: number, bytes: Uint8Array];

/** The engine's memory as it was last captured. */
export class Shadow {
  #bytes = new Uint8Array(0);

  /**
   * The pages that changed since the last call (at first: all that hold
   * anything), and the state that goes with them. Only while the engine waits.
   */
  capture(module: EngineModule): { state: EngineState; pages: Page[] } {
    const heap = module.HEAPU8;
    const asyncify = module.Asyncify.currData;
    if (!asyncify) throw new Error('The engine is not waiting.');
    const used = Math.min(heap.length, Math.ceil(module._sbrk(0) / PAGE_SIZE) * PAGE_SIZE);
    if (this.#bytes.length < used) {
      // Room for a while: the game's memory grows little by little.
      const larger = new Uint8Array(Math.min(heap.length, used + 64 * PAGE_SIZE));
      larger.set(this.#bytes);
      this.#bytes = larger;
    }
    const words = PAGE_SIZE / 4;
    const now = new Int32Array(heap.buffer, 0, used / 4);
    const before = new Int32Array(this.#bytes.buffer, 0, used / 4);
    const pages: Page[] = [];
    for (let index = 0; index * PAGE_SIZE < used; index++) {
      const end = (index + 1) * words;
      let at = index * words;
      while (at < end && now[at] === before[at]) at++;
      if (at === end) continue;
      const bytes = heap.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE);
      this.#bytes.set(bytes, index * PAGE_SIZE);
      pages.push([index, bytes]);
    }
    return { state: { memory: heap.length, used, asyncify, stack: module.stackSave() }, pages };
  }

  /** The memory of `restore`, so that what changes from there on is found. */
  adopt(module: EngineModule, state: EngineState): void {
    this.#bytes = module.HEAPU8.slice(0, state.used);
  }
}

/**
 * Puts an old engine into a new one, which must have been started with
 * --resume and wait (port/host-web.cpp). What answers the wait after this is
 * answered to the old one.
 */
export function restore(module: EngineModule, state: EngineState, pages: Iterable<Page>): void {
  if (module.HEAPU8.length < state.memory) module.growMemory(state.memory);
  const own = module._sbrk(0);
  const heap = module.HEAPU8;
  if (heap.length < state.memory) throw new Error('Not enough memory for the level in progress.');
  heap.fill(0, 0, Math.max(own, state.used));
  for (const [index, bytes] of pages) if (index * PAGE_SIZE < state.used) heap.set(bytes, index * PAGE_SIZE);
  module.Asyncify.currData = state.asyncify;
  module.stackRestore(state.stack);
}

/** The game's own files: its save, scores, options and the summaries of past games. */
export const HOME = '/ia';
export const USER = '/ia/user';

export interface UserFile {
  bytes: Uint8Array;
  modifiedAt: number;
}

export class UserFiles {
  readonly #known = new Map<string, { size: number; mtime: number }>();

  /** Files written since the last call (at first: all), and names that are gone. */
  changes(module: EngineModule): { written: Map<string, UserFile>; removed: string[] } {
    const { FS } = module;
    const written = new Map<string, UserFile>();
    const names = FS.readdir(USER).filter((name) => name !== '.' && name !== '..');
    for (const name of names) {
      const stat = FS.stat(`${USER}/${name}`);
      if (!FS.isFile(stat.mode)) continue;
      const mtime = Number(stat.mtime);
      const known = this.#known.get(name);
      if (known && known.size === stat.size && known.mtime === mtime) continue;
      this.#known.set(name, { size: stat.size, mtime });
      written.set(name, { bytes: FS.readFile(`${USER}/${name}`), modifiedAt: mtime });
    }
    const removed = [...this.#known.keys()].filter((name) => !names.includes(name));
    for (const name of removed) this.#known.delete(name);
    return { written, removed };
  }

  /** Puts stored files into a new engine; `changes` does not report them. */
  install(module: EngineModule, files: ReadonlyMap<string, UserFile>): void {
    const { FS } = module;
    FS.mkdirTree(USER);
    for (const [name, file] of files) FS.writeFile(`${USER}/${name}`, file.bytes);
    this.#known.clear();
    this.changes(module);
  }
}
