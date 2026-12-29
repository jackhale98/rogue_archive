// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The game's own files (saved games, settings, high scores) in the browser.
 *
 * A saved game is several files: the character, the world and each level
 * visited. What the game wrote between two waits is stored in one transaction,
 * so that a page closed in the middle leaves the files as they were together.
 */

export const DATABASE = 'rogue-archive-ivan';
const FILES = 'files';

export interface UserFile {
  bytes: Uint8Array;
  modifiedAt: number;
}

/** A level is some megabytes, nearly all of it zeros: it is stored compressed. */
interface Stored {
  data: Uint8Array;
  gzip: boolean;
  modifiedAt: number;
}

async function through(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const piped = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

async function pack(file: UserFile): Promise<Stored> {
  const { bytes, modifiedAt } = file;
  if (bytes.length < 1024 || typeof CompressionStream === 'undefined')
    return { data: bytes, gzip: false, modifiedAt };
  return { data: await through(bytes, new CompressionStream('gzip')), gzip: true, modifiedAt };
}

async function unpack({ data, gzip, modifiedAt }: Stored): Promise<UserFile> {
  return { bytes: gzip ? await through(data, new DecompressionStream('gzip')) : data, modifiedAt };
}

const answer = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The browser’s storage failed.'));
  });

export class Store {
  readonly #database: IDBDatabase;

  private constructor(database: IDBDatabase) {
    this.#database = database;
    // "Clear site data" must not wait for this page.
    database.onversionchange = () => database.close();
  }

  static async open(): Promise<Store> {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(FILES);
    return new Store(await answer(opening));
  }

  async files(): Promise<Map<string, UserFile>> {
    const files = this.#database.transaction(FILES).objectStore(FILES);
    const [names, stored] = await Promise.all([answer(files.getAllKeys()), answer(files.getAll())]);
    const unpacked = await Promise.all((stored as Stored[]).map(unpack));
    return new Map(names.map((name, i) => [String(name), unpacked[i]!]));
  }

  /** Resolves once all of it is stored; rejects if nothing of it is. */
  async commit(written: ReadonlyMap<string, UserFile>, removed: readonly string[]): Promise<void> {
    // A transaction does not wait for anything else: the packing comes first.
    const packed = await Promise.all(
      [...written].map(async ([name, file]) => [name, await pack(file)] as const),
    );
    await new Promise<void>((resolve, reject) => {
      const transaction = this.#database.transaction(FILES, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('The browser’s storage failed.'));
      const files = transaction.objectStore(FILES);
      try {
        for (const [name, file] of packed) files.put(file, name);
        for (const name of removed) files.delete(name);
      } catch (error) {
        transaction.abort();
        reject(error as Error);
      }
    });
  }
}
