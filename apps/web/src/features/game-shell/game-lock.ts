/**
 * One tab per game. A game keeps its files in memory and writes the whole
 * tree back to IndexedDB, so a second tab with an older copy would delete
 * what the first one saved. The tab that plays holds a Web Lock (which the
 * browser releases if the tab dies); another tab has to ask for it.
 *
 * Browsers without Web Locks (before Safari 15.4) play without the check.
 */

/** After a reload the browser may take a moment to let go of the old page's lock. */
const RELOAD_MS = 1000;
/** A tab that is awake answers a request at once; one that isn't is frozen. */
const ACK_MS = 1500;
/** How long an answering tab may take to save and stop. */
const RELEASE_MS = 20_000;

/** A game's lock is this and its id. */
export const GAME_LOCK_PREFIX = 'rogue-archive-game-';

export interface GameLock {
  release(): void;
}

interface AcquireOptions {
  /** The player chose to play here: ask the other tab to save and stop. */
  takeOver: boolean;
  /** Another tab wants the game: save, stop, then release the lock. */
  onRequest(): void;
  /** Another tab took it without waiting (this one was frozen): stop without writing anything. */
  onStolen(): void;
}

type Message = { type: 'request' } | { type: 'ack' };

/** Games this tab is still stopping (they write their files as they go). */
const stopping = new Map<string, Promise<void>>();

/** The same game can only start again here once its last session has stopped. */
export function trackStopping(gameId: string, stopped: Promise<unknown>): void {
  const done = stopped
    .then(
      () => undefined,
      () => undefined,
    )
    .then(() => {
      if (stopping.get(gameId) === done) stopping.delete(gameId);
    });
  stopping.set(gameId, done);
}

/** Resolves to null when another tab has the game (and `takeOver` is not set). */
export async function acquireGameLock(gameId: string, options: AcquireOptions): Promise<GameLock | null> {
  await stopping.get(gameId);
  const locks = navigator.locks as LockManager | undefined;
  if (!locks) return { release: () => undefined };
  const name = `${GAME_LOCK_PREFIX}${gameId}`;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : null;

  const hold = (request: LockOptions): Promise<GameLock | null> =>
    new Promise((resolve, reject) => {
      let held = false;
      let released = false;
      locks
        .request(name, request, (lock) => {
          if (!lock) {
            resolve(null);
            return;
          }
          held = true;
          return new Promise<void>((free) => {
            if (channel) {
              channel.onmessage = (event: MessageEvent<Message>) => {
                if (event.data.type !== 'request') return;
                channel.postMessage({ type: 'ack' } satisfies Message);
                options.onRequest();
              };
            }
            resolve({
              release() {
                released = true;
                channel?.close();
                free();
              },
            });
          });
        })
        .catch((error: unknown) => {
          if (held && !released) {
            channel?.close();
            options.onStolen();
          } else if (!held) reject(error instanceof Error ? error : new Error(String(error)));
        });
    });

  const holdWithin = async (ms: number) => {
    const waiting = new AbortController();
    const timer = setTimeout(() => waiting.abort(), ms);
    try {
      return await hold({ signal: waiting.signal });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const free = (await hold({ ifAvailable: true })) ?? (options.takeOver ? null : await holdWithin(RELOAD_MS));
  if (free) return free;
  if (!options.takeOver) {
    channel?.close();
    return null;
  }
  const answered =
    channel !== null &&
    (await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ACK_MS);
      channel.onmessage = (event: MessageEvent<Message>) => {
        if (event.data.type !== 'ack') return;
        clearTimeout(timer);
        resolve(true);
      };
      channel.postMessage({ type: 'request' } satisfies Message);
    }));
  if (answered) {
    const waited = await holdWithin(RELEASE_MS);
    if (waited) return waited;
  }
  return hold({ steal: true });
}
