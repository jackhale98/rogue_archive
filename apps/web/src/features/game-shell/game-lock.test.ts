import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeLocks } from '../../testing/locks.ts';
import { acquireGameLock, trackStopping, type GameLock } from './game-lock.ts';

const quiet = { takeOver: false, onRequest: () => undefined, onStolen: () => undefined };

beforeEach(() => vi.stubGlobal('navigator', { locks: new FakeLocks() }));
afterEach(() => vi.unstubAllGlobals());

describe('one tab per game', () => {
  it('refuses a second tab until the first is done', async () => {
    const first = await acquireGameLock('a', quiet);
    expect(first).not.toBeNull();
    expect(await acquireGameLock('a', quiet)).toBeNull();
    const other = await acquireGameLock('b', quiet);
    expect(other).not.toBeNull();
    other!.release();
    first!.release();
    const next = await acquireGameLock('a', quiet);
    expect(next).not.toBeNull();
    next!.release();
  });

  it('takes the game over once the other tab has saved and let go', async () => {
    const order: string[] = [];
    let first: GameLock | null = null;
    first = await acquireGameLock('a', {
      ...quiet,
      onRequest() {
        order.push('asked');
        setTimeout(() => {
          order.push('saved');
          first!.release();
        }, 30);
      },
      onStolen: () => order.push('stolen'),
    });
    const second = await acquireGameLock('a', { ...quiet, takeOver: true });
    order.push('taken');
    expect(order).toEqual(['asked', 'saved', 'taken']);
    second!.release();
  });

  it('takes it from a tab that does not answer, and tells that tab', async () => {
    const onStolen = vi.fn();
    const first = await acquireGameLock('a', { ...quiet, onStolen });
    expect(first).not.toBeNull();
    // A frozen tab hears nothing.
    vi.stubGlobal('BroadcastChannel', undefined);
    const second = await acquireGameLock('a', { ...quiet, takeOver: true });
    expect(second).not.toBeNull();
    await vi.waitFor(() => expect(onStolen).toHaveBeenCalledTimes(1));
    second!.release();
  });

  it('waits for the last session of the same tab to finish writing', async () => {
    const first = await acquireGameLock('a', quiet);
    let stopped = false;
    trackStopping(
      'a',
      new Promise<void>((resolve) => setTimeout(resolve, 30)).then(() => {
        stopped = true;
        first!.release();
      }),
    );
    const next = await acquireGameLock('a', quiet);
    expect(stopped).toBe(true);
    expect(next).not.toBeNull();
    next!.release();
  });

  it('plays without the check where the browser has no locks', async () => {
    vi.stubGlobal('navigator', {});
    expect(await acquireGameLock('a', quiet)).not.toBeNull();
    expect(await acquireGameLock('a', quiet)).not.toBeNull();
  });
});
