// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The game's files. The engine knows one save file, `nlarn.sav`; in the
 * browser each character has its own, `<name>.sav`, in the game's own format.
 * The settings, the hall of fame and the memorials belong to all of them.
 */
import type { SavedGame } from './protocol.ts';
import { isPacked, unpacked, type UserFile } from './store.ts';

/** Where the engine keeps its files, and where it writes memorials (port/host-web.c). */
export const HOME = '/user';
export const MEMORIALS = '/memorials';
/** The save file, the settings and the hall of fame, there. */
export const GAME_FILE = 'nlarn.sav';
export const SETTINGS_FILE = 'nlarn.ini';
export const SCORES_FILE = 'highscores';
const LOCK_FILE = 'nlarn.sav.lock';
export const SAVE_SUFFIX = '.sav';

/** SAVEFILE_VERSION in inc/game.h: the game takes no other (tests/conformance/key-coverage.ts looks). */
export const SAVE_VERSION = 30;

/** Names the start screen takes, and files can have everywhere. */
export const NAME = /^[A-Za-z0-9_-]{1,20}$/;

export interface SaveSummary {
  version: number;
  name: string;
  level: number;
  /** 0: the town, 1 to 10: the caverns, 11 to 13: the volcano. */
  map: number;
}

/** "caverns 3" */
export const placeOf = (map: number): string =>
  map === 0 ? 'town' : map <= 10 ? `caverns ${map}` : `volcano ${map - 10}`;

/** What is in a save file (packed JSON, game_save() in src/game.c); null if it is none. */
export async function readSave(bytes: Uint8Array): Promise<SaveSummary | null> {
  if (!isPacked(bytes)) return null;
  try {
    const save = JSON.parse(new TextDecoder().decode(await unpacked(bytes))) as {
      nlarn_version?: unknown;
      player?: { name?: unknown; level?: unknown; position?: unknown };
    };
    const { nlarn_version: version, player } = save;
    if (
      typeof version !== 'number' ||
      typeof player?.name !== 'string' ||
      typeof player.level !== 'number' ||
      typeof player.position !== 'number'
    )
      return null;
    return { version, name: player.name, level: player.level, map: player.position >>> 24 };
  } catch {
    return null;
  }
}

/** The characters who can go on, the last one first. */
export async function savedGames(files: ReadonlyMap<string, UserFile>): Promise<SavedGame[]> {
  const games = await Promise.all(
    [...files]
      .filter(([file]) => file.endsWith(SAVE_SUFFIX))
      .map(async ([file, { bytes, modifiedAt }]) => {
        const save = await readSave(bytes);
        return {
          name: file.slice(0, -SAVE_SUFFIX.length),
          about: save ? `level ${save.level}, ${placeOf(save.map)}` : '',
          modifiedAt,
        };
      }),
  );
  return games.sort((a, b) => b.modifiedAt - a.modifiedAt);
}

/** The name the game's settings have for all new characters. */
export function settledName(settings: UserFile | undefined): string | undefined {
  const text = settings ? new TextDecoder().decode(settings.bytes) : '';
  const name = /^name\s*=\s*(.*?)\s*$/m.exec(text)?.[1];
  return name !== undefined && NAME.test(name) ? name : undefined;
}

/** A name that no character here has yet: "Ann", "Ann-2"... */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  const stem = name.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 17) || 'Adventurer';
  let free = stem;
  for (let n = 2; taken.has(`${free}${SAVE_SUFFIX}`); n++) free = `${stem}-${n}`;
  return free;
}

/** The engine's files as they are stored, for the character called `name`. */
export function toStored(name: string, engine: ReadonlyMap<string, UserFile>): Map<string, UserFile> {
  return new Map(
    [...engine].map(([file, content]) => [file === GAME_FILE ? `${name}${SAVE_SUFFIX}` : file, content]),
  );
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/**
 * What an import adds. A character never replaces another one; the settings,
 * the hall of fame and memorials of the same name are replaced. Throws for
 * what is not the game's.
 */
export async function toImport(
  given: readonly { path: string; bytes: Uint8Array; modifiedAt: number }[],
  stored: ReadonlyMap<string, UserFile>,
): Promise<Map<string, UserFile>> {
  const added = new Map<string, UserFile>();
  const taken = new Set(stored.keys());
  for (const { path, bytes, modifiedAt } of given) {
    const file = path.split('/').pop()!;
    const content = { bytes, modifiedAt };
    if (!file.endsWith(SAVE_SUFFIX)) {
      if (file !== SETTINGS_FILE && file !== SCORES_FILE && !/^\w[\w. -]{0,60}$/.test(file))
        throw new Error(`${path} is not a file of NLarn.`);
      added.set(file, content);
      continue;
    }
    const save = await readSave(bytes);
    if (!save) throw new Error(`${file} is not a saved game of NLarn.`);
    if (save.version !== SAVE_VERSION)
      throw new Error(
        `${file} was saved by another version of NLarn (its format is ${save.version}; this one takes ${SAVE_VERSION}).`,
      );
    if ([...stored].some(([name, { bytes: old }]) => name.endsWith(SAVE_SUFFIX) && same(old, bytes)))
      continue;
    // A desktop's file is called "nlarn.sav", whoever is in it.
    const name = freeName(file === GAME_FILE ? save.name : file.slice(0, -SAVE_SUFFIX.length), taken);
    taken.add(`${name}${SAVE_SUFFIX}`);
    added.set(`${name}${SAVE_SUFFIX}`, content);
  }
  return added;
}

/** The part of Emscripten's file system this uses. */
export interface EngineFS {
  mkdir(path: string): void;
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
  /** Size and time of each file as it was last seen, by its path. */
  readonly #known = new Map<string, string>();

  constructor(fs: EngineFS, install: ReadonlyMap<string, UserFile>) {
    this.#fs = fs;
    for (const directory of [HOME, MEMORIALS]) fs.mkdir(directory);
    for (const [name, { bytes, modifiedAt }] of install) {
      const mine = [GAME_FILE, SETTINGS_FILE, SCORES_FILE].includes(name);
      const path = `${mine ? HOME : MEMORIALS}/${name}`;
      fs.writeFile(path, bytes);
      fs.utime(path, modifiedAt, modifiedAt);
    }
    for (const path of this.#paths()) this.#known.set(path, this.#state(path));
  }

  /** What the game wrote since the last call, by the files' names. */
  written(now = Date.now()): Map<string, UserFile> {
    const found = new Map<string, UserFile>();
    for (const path of this.#paths()) {
      const state = this.#state(path);
      if (this.#known.get(path) === state) continue;
      const modifiedAt = this.#fs.stat(path).mtime.getTime();
      let name = path.split('/').pop()!;
      // The player names memorials, and nothing else may be called like a character.
      if (path.startsWith(MEMORIALS) && !name.endsWith('.txt')) name += '.txt';
      found.set(name, { bytes: this.#fs.readFile(path), modifiedAt });
      // A file written this millisecond may be written again in the same one.
      this.#known.set(path, modifiedAt < now ? state : '');
    }
    return found;
  }

  /** Storing did not work: the next call gives everything again. */
  forget(): void {
    this.#known.clear();
  }

  #state(path: string): string {
    const { size, mtime } = this.#fs.stat(path);
    return `${size} ${mtime.getTime()}`;
  }

  #paths(): string[] {
    return [HOME, MEMORIALS].flatMap((directory) =>
      this.#fs
        .readdir(directory)
        .filter((name) => !name.startsWith('.') && name !== LOCK_FILE)
        .map((name) => `${directory}/${name}`)
        .filter((path) => !this.#fs.isDir(this.#fs.stat(path).mode)),
    );
  }
}
