import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileStore } from '../adapter/file-store.ts';

/** A browser storage that takes a while: what it holds, against what the game wrote. */
function setUp() {
  const game: string[] = [];
  const stored: string[] = [];
  const running: { files: string[]; done: () => void; fail: (error: Error) => void }[] = [];
  const failed = vi.fn();
  const store = new FileStore(
    () =>
      new Promise<void>((resolve, reject) => {
        const files = [...game];
        running.push({
          files,
          done: () => {
            stored.splice(0, stored.length, ...files);
            resolve();
          },
          fail: reject,
        });
      }),
    failed,
  );
  const write = (file: string) => {
    game.push(file);
    store.changed();
  };
  return { stored, running, failed, store, write };
}

describe('FileStore', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('stores what the game writes in one go with one copy', async () => {
    const { stored, running, store, write } = setUp();
    write('master.gsav');
    write('#hero.sav');
    expect(store.pending).toBe(true);
    expect(running).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(running).toHaveLength(1);
    expect(store.pending).toBe(true);
    running[0]!.done();
    await vi.advanceTimersByTimeAsync(0);
    expect(stored).toEqual(['master.gsav', '#hero.sav']);
    expect(store.pending).toBe(false);
  });

  it('stores what was written during a copy with another, without waiting for the next write', async () => {
    const { stored, running, store, write } = setUp();
    write('master.gsav');
    await vi.advanceTimersByTimeAsync(0);
    write('#hero.sav');
    await vi.advanceTimersByTimeAsync(0);
    expect(running).toHaveLength(1);
    running[0]!.done();
    await vi.advanceTimersByTimeAsync(0);
    expect(stored).toEqual(['master.gsav']);
    expect(store.pending).toBe(true);
    running[1]!.done();
    await vi.advanceTimersByTimeAsync(0);
    expect(stored).toEqual(['master.gsav', '#hero.sav']);
    expect(store.pending).toBe(false);
  });

  it('resolves store() only when what was written before it is stored', async () => {
    const { stored, running, store, write } = setUp();
    write('a');
    await vi.advanceTimersByTimeAsync(0);
    write('b');
    const done = vi.fn();
    void store.store().then(done);
    running[0]!.done();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    running[1]!.done();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalled();
    expect(stored).toEqual(['a', 'b']);
  });

  it('says when a copy failed, and the next one takes everything', async () => {
    const { stored, running, failed, store, write } = setUp();
    write('a');
    await vi.advanceTimersByTimeAsync(0);
    running[0]!.fail(new Error('full'));
    await vi.advanceTimersByTimeAsync(0);
    expect(failed).toHaveBeenCalledWith(new Error('full'));
    expect(store.pending).toBe(false);
    write('b');
    await vi.advanceTimersByTimeAsync(0);
    running[1]!.done();
    await vi.advanceTimersByTimeAsync(0);
    expect(stored).toEqual(['a', 'b']);
  });

  it('stops holding for a copy that never ends', async () => {
    const { store, write } = setUp();
    write('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(store.holding).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.pending).toBe(true);
    expect(store.holding).toBe(false);
  });
});
