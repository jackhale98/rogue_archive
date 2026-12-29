/**
 * Which games are downloaded for offline play, shared by the library, the
 * game pages and Settings.
 *
 * Status comes from Cache Storage only (the cached runtime manifest and the
 * files it lists), so showing it never downloads anything; it is read again
 * whenever a page shows it. Downloads run one at a time, so "Download all" is
 * a queue.
 */
import { isLaunchable, type CatalogGame } from '@rogue-archive/catalog';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { loadRuntime, runtimeDownloadSize, type LoadedRuntime } from '../game-shell/runtime.ts';
import {
  cachedRuntime,
  cachedUrls,
  downloadRuntime,
  forgetRuntime,
  missingBytes,
  offlineSupported,
} from './runtime-cache.ts';

export type OfflineStatus =
  | { kind: 'checking' }
  | { kind: 'unsupported' }
  | { kind: 'none' }
  /** Some of it is here (what the player used of it); `missing` is the rest, in bytes. */
  | { kind: 'partial'; missing: number }
  | { kind: 'queued' }
  /** In bytes. */
  | { kind: 'downloading'; done: number; total: number }
  | { kind: 'downloaded'; bytes: number }
  /** An older build is here; the site has a newer one. */
  | { kind: 'outdated'; bytes: number }
  | { kind: 'error'; message: string };

const CHECKING: OfflineStatus = { kind: 'checking' };
let statuses = new Map<string, OfflineStatus>();
const listeners = new Set<() => void>();
let queue: Promise<void> = Promise.resolve();

function setStatus(gameId: string, status: OfflineStatus): void {
  statuses = new Map(statuses).set(gameId, status);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The build this deployment serves, if known (not in unit tests). */
function servedBuild(gameId: string): string | undefined {
  return typeof __RUNTIME_BUILDS__ === 'undefined' ? undefined : __RUNTIME_BUILDS__[gameId];
}

async function cachedStatus(game: CatalogGame, urls?: ReadonlySet<string>): Promise<OfflineStatus> {
  if (!offlineSupported()) return { kind: 'unsupported' };
  const runtime = await cachedRuntime(game.id, urls);
  if (!runtime || runtime.present === 0) return { kind: 'none' };
  if (runtime.present < runtime.needed) return { kind: 'partial', missing: runtime.missing };
  const served = servedBuild(game.id);
  const bytes = runtimeDownloadSize(runtime.manifest);
  return served !== undefined && served !== runtime.manifest.buildId
    ? { kind: 'outdated', bytes }
    : { kind: 'downloaded', bytes };
}

function isBusy(game: CatalogGame): boolean {
  const kind = statuses.get(game.id)?.kind;
  return kind === 'queued' || kind === 'downloading';
}

/** Re-reads the games' statuses from the cache (except of those downloading, or whose download failed). */
export async function refreshOffline(games: readonly CatalogGame[]): Promise<void> {
  const urls = offlineSupported() ? await cachedUrls().catch(() => undefined) : undefined;
  await Promise.all(
    games.map(async (game) => {
      const status = await cachedStatus(game, urls).catch(() => ({ kind: 'none' }) as const);
      const failed = statuses.get(game.id)?.kind === 'error' && status.kind !== 'downloaded';
      if (!isBusy(game) && !failed) setStatus(game.id, status);
    }),
  );
}

/** Downloads a game for offline play (after any download already running). */
export function downloadOffline(game: CatalogGame): Promise<void> {
  if (isBusy(game)) return queue;
  setStatus(game.id, { kind: 'queued' });
  queue = queue.then(async () => {
    try {
      const runtime = await loadRuntime(game);
      await downloadRuntime(runtime, (done, total) =>
        setStatus(game.id, { kind: 'downloading', done, total }),
      );
      setStatus(game.id, await cachedStatus(game));
    } catch (error) {
      setStatus(game.id, { kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  });
  return queue;
}

/** So little that it is fetched without asking. */
const REST_BYTES = 1_000_000;

/**
 * After a game was started: fetches the little it did not need this time (the
 * pictures of its other display), so that it counts as downloaded. False:
 * more than that is missing, or still being written.
 */
export async function completeOffline(game: CatalogGame, runtime: LoadedRuntime): Promise<boolean> {
  if (!offlineSupported() || isBusy(game)) return false;
  const missing = await missingBytes(runtime);
  if (missing > REST_BYTES) return false;
  if (missing > 0) await downloadRuntime(runtime, () => undefined);
  setStatus(game.id, await cachedStatus(game));
  return true;
}

/** Downloads every launchable game that is not downloaded yet. */
export function downloadAllOffline(games: readonly CatalogGame[]): Promise<void> {
  for (const game of games.filter(isLaunchable)) {
    if (statuses.get(game.id)?.kind !== 'downloaded') void downloadOffline(game);
  }
  return queue;
}

export async function removeOffline(game: CatalogGame): Promise<void> {
  await forgetRuntime(game.id);
  setStatus(game.id, await cachedStatus(game));
}

/** The offline status of each game, checked from the cache whenever a page shows it. */
export function useOfflineStatuses(games: readonly CatalogGame[]): ReadonlyMap<string, OfflineStatus> {
  const snapshot = useSyncExternalStore(subscribe, () => statuses);
  // Callers may pass a new array of the same games.
  const latest = useRef(games);
  useEffect(() => {
    latest.current = games;
  });
  useEffect(() => {
    const check = () => void refreshOffline(latest.current.filter(isLaunchable));
    check();
    // On a first visit the service worker takes control a moment after load.
    navigator.serviceWorker?.addEventListener('controllerchange', check);
    return () => navigator.serviceWorker?.removeEventListener('controllerchange', check);
  }, []);
  return snapshot;
}

export function useOfflineStatus(game: CatalogGame): OfflineStatus {
  return useOfflineStatuses([game]).get(game.id) ?? CHECKING;
}
