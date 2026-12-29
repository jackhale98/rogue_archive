// SPDX-License-Identifier: GPL-2.0-or-later
/** The game's own files in the engine's memory, and which of them changed. */
import type { Saved } from './protocol.ts';
import type { UserFile } from './store.ts';

/** Where the game keeps them (port/host-web.cpp). */
export const USER_DIR = '/save/ivan';

/** The part of Emscripten's file system this uses. */
export interface EngineFS {
  mkdirTree(path: string): void;
  readdir(path: string): string[];
  stat(path: string): { mode: number; size: number; mtime: Date };
  isDir(mode: number): boolean;
  readFile(path: string): Uint8Array;
  writeFile(path: string, bytes: Uint8Array): void;
  utime(path: string, atime: number, mtime: number): void;
}

export interface Changes {
  written: Map<string, UserFile>;
  removed: string[];
}

export class UserFiles {
  readonly #fs: EngineFS;
  /** Size and time of each file as it was last stored. */
  #known = new Map<string, string>();

  constructor(fs: EngineFS) {
    this.#fs = fs;
    fs.mkdirTree(USER_DIR);
  }

  install(files: ReadonlyMap<string, UserFile>): void {
    for (const [name, { bytes, modifiedAt }] of files) {
      const path = `${USER_DIR}/${name}`;
      this.#fs.mkdirTree(path.slice(0, path.lastIndexOf('/')));
      this.#fs.writeFile(path, bytes);
      this.#fs.utime(path, modifiedAt, modifiedAt);
      this.#known.set(name, `${bytes.length} ${modifiedAt}`);
    }
  }

  /** What changed since the last call. */
  changes(now = Date.now()): Changes {
    const written: Changes['written'] = new Map();
    const names = new Set<string>();
    for (const name of this.#names('')) {
      names.add(name);
      const { size, mtime } = this.#fs.stat(`${USER_DIR}/${name}`);
      const modifiedAt = mtime.getTime();
      if (this.#known.get(name) === `${size} ${modifiedAt}`) continue;
      written.set(name, { bytes: this.#fs.readFile(`${USER_DIR}/${name}`), modifiedAt });
      // A file written this millisecond may be written again in the same one.
      this.#known.set(name, modifiedAt < now ? `${size} ${modifiedAt}` : '');
    }
    const removed = [...this.#known.keys()].filter((name) => !names.has(name));
    for (const name of removed) this.#known.delete(name);
    return { written, removed };
  }

  /** The games that can go on: saved ones, and ones the game only keeps while it is played. */
  saved(): Saved {
    const games = new Set<string>();
    let kept: { name: string; at: number } | null = null;
    for (const file of this.#names('')) {
      const [, name, auto] = /^Save\/(\w+?)(\.AutoSave)?\.sav$/.exec(file) ?? [];
      if (name === undefined) continue;
      games.add(name);
      const at = this.#fs.stat(`${USER_DIR}/${file}`).mtime.getTime();
      if (auto && (!kept || at > kept.at)) kept = { name, at };
    }
    return { games: games.size, kept: kept?.name ?? null };
  }

  /** Storing failed: the next call gives everything again, `removed` included. */
  forget(removed: readonly string[]): void {
    this.#known = new Map([...this.#known.keys(), ...removed].map((name) => [name, '']));
  }

  #names(dir: string): string[] {
    return this.#fs
      .readdir(`${USER_DIR}/${dir}`)
      .filter((name) => name !== '.' && name !== '..')
      .flatMap((name) => {
        const path = dir ? `${dir}/${name}` : name;
        return this.#fs.isDir(this.#fs.stat(`${USER_DIR}/${path}`).mode) ? this.#names(path) : [path];
      });
  }
}

/** Files an import may bring: what the game itself writes, here or on a desktop. */
export const isUserFile = (name: string): boolean =>
  /^(Save\/\w+(\.AutoSave)?\.(sav|wm|\d{2,4})(\.bkp)?|Bones\/bon\d+|ivan\.conf|ivan-highscore\.scores|CustomCommandKeys\.cfg|[\w.]+\.txt)$/.test(
    name,
  );
