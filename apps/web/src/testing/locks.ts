/** An in-memory `navigator.locks` (exclusive locks only), as browsers behave, for tests in Node. */
interface Held {
  reject(error: unknown): void;
  done: Promise<void>;
  finish(): void;
}

export class FakeLocks {
  readonly #held = new Map<string, Held>();

  async request(
    name: string,
    options: LockOptions,
    callback: (lock: { name: string } | null) => Promise<void> | undefined,
  ): Promise<void> {
    if (options.steal) this.#held.get(name)?.reject(new DOMException('Stolen', 'AbortError'));
    else
      while (this.#held.has(name)) {
        if (options.ifAvailable) {
          await callback(null);
          return;
        }
        const aborted = new Promise<never>((_, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
        await Promise.race([this.#held.get(name)!.done, aborted]);
      }
    let finish!: () => void;
    const done = new Promise<void>((resolve) => (finish = resolve));
    let reject!: (error: unknown) => void;
    const stolen = new Promise<never>((_, no) => (reject = no));
    const entry: Held = { reject, done, finish };
    this.#held.set(name, entry);
    try {
      await Promise.race([callback({ name }), stolen]);
    } finally {
      if (this.#held.get(name) === entry) this.#held.delete(name);
      finish();
    }
  }

  query(): Promise<{ held: { name: string }[] }> {
    return Promise.resolve({ held: [...this.#held.keys()].map((name) => ({ name })) });
  }
}
