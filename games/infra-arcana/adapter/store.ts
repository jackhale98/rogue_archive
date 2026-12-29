// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What the browser keeps of the game (IndexedDB): its own files, the level in
 * progress (engine.ts), and the engine that level needs, which the site may
 * have replaced by a newer build when the player comes back.
 *
 * Everything that belongs together is stored in one transaction: a page closed
 * in the middle of it leaves what was there before.
 */
import type { EngineState, Page, UserFile } from './engine.ts';

export const DATABASE = 'rogue-archive-infra-arcana';

/** A level in progress, without its pages. */
export interface Level extends EngineState {
  /** Of this record, and of what the worker and the engine say to each other. */
  format: number;
  buildId: string;
  /** The game's clock. */
  ticks: number;
  savedAt: number;
}

export const LEVEL_FORMAT = 1;

/** The engine a level in progress was played with. */
export interface EngineFiles {
  glue: Uint8Array;
  wasm: Uint8Array;
  data: Uint8Array;
}

export interface Change {
  written?: ReadonlyMap<string, UserFile>;
  removed?: readonly string[];
  /** The level now, with the pages that changed; `whole`: these are all of them. Null: there is none. */
  level?: { level: Level; pages: readonly Page[]; whole: boolean } | null;
  /** Stored with the first record of a level. */
  engine?: { buildId: string; files: EngineFiles };
}

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('The browser’s storage failed.'));
  });

export class Store {
  readonly #db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.#db = db;
    // Clearing the site's data must not wait for this page.
    db.onversionchange = () => db.close();
  }

  static async open(name = DATABASE, factory: IDBFactory = indexedDB): Promise<Store> {
    const open = factory.open(name, 1);
    open.onupgradeneeded = () => {
      for (const store of ['files', 'level', 'pages', 'engine']) open.result.createObjectStore(store);
    };
    return new Store(await request(open));
  }

  close(): void {
    this.#db.close();
  }

  /** Resolves once the change is stored, all of it; rejects if none of it is. */
  commit(change: Change): Promise<void> {
    return new Promise((resolve, reject) => {
      const stores = ['files', 'level', 'pages', 'engine'];
      const tx = this.#db.transaction(stores, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('The browser’s storage failed.'));
      const [files, level, pages, engine] = stores.map((store) => tx.objectStore(store)) as [
        IDBObjectStore,
        IDBObjectStore,
        IDBObjectStore,
        IDBObjectStore,
      ];
      try {
        for (const [name, file] of change.written ?? []) files.put(file, name);
        for (const name of change.removed ?? []) files.delete(name);
        if (change.level === null) {
          level.clear();
          pages.clear();
          engine.clear();
        } else if (change.level) {
          if (change.level.whole) pages.clear();
          for (const [index, bytes] of change.level.pages) pages.put(bytes, index);
          level.put(change.level.level, 'level');
          level.delete('attempts');
        }
        if (change.engine) {
          engine.clear();
          engine.put(change.engine.files, change.engine.buildId);
        }
      } catch (error) {
        // What was put before it would be stored all the same.
        tx.abort();
        reject(error as Error);
      }
    });
  }

  async files(): Promise<Map<string, UserFile>> {
    const store = this.#db.transaction('files').objectStore('files');
    const [names, files] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
    return new Map(names.map((name, i) => [String(name), files[i] as UserFile]));
  }

  async level(): Promise<Level | null> {
    const store = this.#db.transaction('level').objectStore('level');
    return ((await request(store.get('level'))) as Level | undefined) ?? null;
  }

  /**
   * How often this level was taken up without being shown, this time included:
   * a level that stops the game must not do so every time.
   */
  async countAttempt(): Promise<number> {
    const store = this.#db.transaction('level', 'readwrite').objectStore('level');
    const attempts = Number((await request(store.get('attempts'))) ?? 0) + 1;
    await request(store.put(attempts, 'attempts'));
    return attempts;
  }

  /** The level is on show: closing the page now says nothing against it. */
  async forgetAttempts(): Promise<void> {
    await request(this.#db.transaction('level', 'readwrite').objectStore('level').delete('attempts'));
  }

  async pages(): Promise<Page[]> {
    const store = this.#db.transaction('pages').objectStore('pages');
    const [indexes, pages] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
    return indexes.map((index, i) => [Number(index), pages[i] as Uint8Array]);
  }

  async engine(buildId: string): Promise<EngineFiles | null> {
    const store = this.#db.transaction('engine').objectStore('engine');
    return ((await request(store.get(buildId))) as EngineFiles | undefined) ?? null;
  }
}
