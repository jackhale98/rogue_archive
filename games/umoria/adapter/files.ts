// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The game's files. The engine knows one save file, `game.sav`; in the browser
 * each character has its own, `<name>.sav`, in the game's own format. When a
 * character has died, the game leaves the same file marked as dead: only what
 * was learnt about monsters is taken from it, by the next new character. There
 * is one of those.
 */
import type { SavedGame } from './protocol.ts';
import type { UserFile } from './store.ts';

/** Where the engine runs (port/host-web.cpp). */
export const HOME = '/umoria';
/** Its save file, there. */
export const GAME_FILE = 'game.sav';
export const SCORES_FILE = 'scores.dat';
export const SAVE_SUFFIX = '.sav';
/** What the last character who died had learnt; no character can have this name. */
export const MEMORY_FILE = 'monster memory.sav';

/** Names the start screen takes, and files can have everywhere. */
export const NAME = /^[A-Za-z0-9_-]{1,20}$/;

/** src/data_player.cpp, in the game's order. */
export const RACES = ['Human', 'Half-Elf', 'Elf', 'Halfling', 'Gnome', 'Dwarf', 'Half-Orc', 'Half-Troll'];
export const CLASSES = ['Warrior', 'Mage', 'Priest', 'Rogue', 'Ranger', 'Paladin'];

export interface SaveSummary {
  name: string;
  race: string;
  class: string;
  level: number;
  hp: number;
  /** The game is over: there is only the memory of monsters in it, and options. */
  dead: boolean;
}

/** The beginning of a save file (svWrite in src/game_save.cpp); null if it is none. */
export function readSave(bytes: Uint8Array): SaveSummary | null {
  // Three bytes of version, then a byte by chance that each following one is mixed with in turn.
  if (bytes.length < 200 || bytes[0] !== 5 || bytes[1]! < 2 || bytes[1]! > 7) return null;
  let at = 4;
  const byte = () => {
    const value = (bytes[at] ?? 0) ^ (bytes[at - 1] ?? 0);
    at++;
    return value;
  };
  const short = () => byte() | (byte() << 8);
  const skip = (count: number) => void (at += count);
  // The memory of monsters: 20 bytes for each kind that was met, after its number.
  while (short() !== 0xffff) {
    skip(4 + 4 + 2 + 2 + 2 + 1 + 1 + 4);
    if (at >= bytes.length) return null;
  }
  skip(3);
  const dead = (byte() & 0x80) !== 0;
  let name = '';
  for (let code = byte(); code !== 0; code = byte()) {
    if (name.length > 30 || at >= bytes.length) return null;
    name += String.fromCharCode(code);
  }
  // Sex, gold, experience (twice), its fraction, age, height, weight.
  skip(1 + 4 + 4 + 4 + 2 + 2 + 2 + 2);
  const level = short();
  // The deepest level and the 18 numbers up to stealth.
  skip(2 + 18 * 2);
  const kind = CLASSES[byte()];
  const race = RACES[byte()];
  skip(1 + 1 + 2 + 2);
  const hp = (short() << 16) >> 16;
  if (kind === undefined || race === undefined || at > bytes.length) return null;
  return { name, race, class: kind, level, hp, dead };
}

const about = ({ level, race, class: kind, hp }: SaveSummary): string =>
  hp < 0 ? `${race} ${kind}, killed` : `level ${level} ${kind}`;

/** The characters who can go on, the last one first. */
export function savedGames(files: ReadonlyMap<string, UserFile>): SavedGame[] {
  return [...files]
    .filter(([file]) => file.endsWith(SAVE_SUFFIX) && file !== MEMORY_FILE)
    .map(([file, { bytes, modifiedAt }]) => {
      const save = readSave(bytes);
      return { name: file.slice(0, -SAVE_SUFFIX.length), about: save ? about(save) : '', modifiedAt };
    })
    .sort((a, b) => b.modifiedAt - a.modifiedAt);
}

/** A name that no character here has yet: "Bran", "Bran-2"... */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  const stem = name.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 17) || 'Adventurer';
  let free = stem;
  for (let n = 2; taken.has(`${free}${SAVE_SUFFIX}`); n++) free = `${stem}-${n}`;
  return free;
}

/** What storing one wait's files means here: what to write, and what to remove. */
export interface Changes {
  written: Map<string, UserFile>;
  removed: string[];
}

/** The engine's files as they are stored, for the character called `name`. */
export function toStored(name: string, engine: ReadonlyMap<string, UserFile>): Changes {
  const written: Changes['written'] = new Map();
  const removed: string[] = [];
  for (const [file, content] of engine) {
    if (file !== GAME_FILE) written.set(file, content);
    else if (readSave(content.bytes)?.dead) {
      written.set(MEMORY_FILE, content);
      removed.push(`${name}${SAVE_SUFFIX}`);
    } else written.set(`${name}${SAVE_SUFFIX}`, content);
  }
  return { written, removed };
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/**
 * What an import adds. A character never replaces another one; the scores and
 * the memory of monsters are replaced. Throws for what is not the game's.
 */
export function toImport(
  given: readonly { path: string; bytes: Uint8Array; modifiedAt: number }[],
  stored: ReadonlyMap<string, UserFile>,
): Map<string, UserFile> {
  const added = new Map<string, UserFile>();
  const taken = new Set(stored.keys());
  for (const { path, bytes, modifiedAt } of given) {
    const file = path.split('/').pop()!;
    const content = { bytes, modifiedAt };
    if (!file.endsWith(SAVE_SUFFIX)) {
      if (!/^[\w][\w. -]{0,60}$/.test(file)) throw new Error(`${path} is not a file of Umoria.`);
      added.set(file, content);
      continue;
    }
    const save = readSave(bytes);
    if (!save) throw new Error(`${file} is not a saved game of Umoria 5.`);
    if (save.dead) {
      added.set(MEMORY_FILE, content);
      continue;
    }
    if ([...stored].some(([name, { bytes: old }]) => name.endsWith(SAVE_SUFFIX) && same(old, bytes)))
      continue;
    // A desktop's file is called "game.sav", whoever is in it.
    const stem = file.slice(0, -SAVE_SUFFIX.length);
    const name = freeName(file === GAME_FILE ? save.name : stem, taken);
    taken.add(`${name}${SAVE_SUFFIX}`);
    added.set(`${name}${SAVE_SUFFIX}`, content);
  }
  return added;
}

/** The part of Emscripten's file system this uses. */
export interface EngineFS {
  readdir(path: string): string[];
  stat(path: string): { mode: number; size: number; mtime: Date };
  isDir(mode: number): boolean;
  readFile(path: string): Uint8Array;
  writeFile(path: string, bytes: Uint8Array): void;
  utime(path: string, atime: number, mtime: number): void;
}

/** The files in the engine's memory, and which of them the game wrote. */
export class EngineFiles {
  readonly #fs: EngineFS;
  /** Size and time of each file as it was last seen. */
  readonly #known = new Map<string, string>();

  /** The files the engine comes with are not the player's, until the game writes them. */
  constructor(fs: EngineFS, install: ReadonlyMap<string, UserFile>) {
    this.#fs = fs;
    for (const [name, { bytes, modifiedAt }] of install) {
      fs.writeFile(`${HOME}/${name}`, bytes);
      fs.utime(`${HOME}/${name}`, modifiedAt, modifiedAt);
    }
    for (const name of this.#names()) this.#known.set(name, this.#state(name));
  }

  /** What the game wrote since the last call. */
  written(now = Date.now()): Map<string, UserFile> {
    const found = new Map<string, UserFile>();
    for (const name of this.#names()) {
      const state = this.#state(name);
      if (this.#known.get(name) === state) continue;
      const modifiedAt = this.#fs.stat(`${HOME}/${name}`).mtime.getTime();
      found.set(name, { bytes: this.#fs.readFile(`${HOME}/${name}`), modifiedAt });
      // A file written this millisecond may be written again in the same one.
      this.#known.set(name, modifiedAt < now ? state : '');
    }
    return found;
  }

  /** Storing these failed: the next call gives them again. */
  forget(names: Iterable<string>): void {
    for (const name of names) this.#known.set(name, '');
  }

  #state(name: string): string {
    const { size, mtime } = this.#fs.stat(`${HOME}/${name}`);
    return `${size} ${mtime.getTime()}`;
  }

  #names(): string[] {
    return this.#fs
      .readdir(HOME)
      .filter((name) => !name.startsWith('.') && !this.#fs.isDir(this.#fs.stat(`${HOME}/${name}`).mode));
  }
}
