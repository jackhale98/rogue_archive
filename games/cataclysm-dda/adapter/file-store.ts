// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * Keeps the browser's copy of the game's files (IndexedDB) up with the
 * game's own (in memory).
 *
 * Upstream's web build does this itself (main.cpp, window.setFsNeedsSync), but
 * what the game writes while a copy is being made is not copied until it
 * writes again, and nothing says when a copy is done: its main menu shows
 * before the save is stored, and a page closed there lost the character.
 */

/** Stop waiting for a copy that never ends (the browser's storage can hang). */
const PATIENCE_MS = 5_000;

export class FileStore {
  readonly #copy: () => Promise<void>;
  readonly #failed: (error: unknown) => void;
  #changed = false;
  #copying: Promise<void> | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #since = 0;

  /** `copy` stores every file as it is now; `failed` hears of copies nobody waited for. */
  constructor(copy: () => Promise<void>, failed: (error: unknown) => void) {
    this.#copy = copy;
    this.#failed = failed;
  }

  /** Files have been written that are not stored yet. */
  get pending(): boolean {
    return this.#changed || this.#copying !== null;
  }

  /** The same, for as long as it is worth waiting for. */
  get holding(): boolean {
    return this.pending && performance.now() - this.#since < PATIENCE_MS;
  }

  /** The game wrote a file: store it as soon as the game pauses (it writes several in one go). */
  changed(): void {
    this.#mark();
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      this.store().catch(this.#failed);
    }, 0);
  }

  /** Stores the files; resolves once everything written before the call is stored. */
  store(): Promise<void> {
    this.#mark();
    this.#copying ??= this.#run().finally(() => {
      this.#copying = null;
    });
    return this.#copying;
  }

  #mark(): void {
    if (!this.pending) this.#since = performance.now();
    this.#changed = true;
  }

  /** One copy at a time; what is written during one goes into another. */
  async #run(): Promise<void> {
    while (this.#changed) {
      this.#changed = false;
      clearTimeout(this.#timer);
      this.#timer = undefined;
      await this.#copy();
    }
  }
}
