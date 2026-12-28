import type { RuntimeFile, RuntimeManifest } from '@rogue-archive/game-api';
import { assetUrl } from '../../app/catalog.ts';
import type { LoadedRuntime } from '../game-shell/runtime.ts';

/**
 * The game files kept for offline play (Cache Storage, shared with the
 * service worker: public/sw.js uses the same names).
 */
export const RUNTIME_CACHE = 'ra-runtime-v1';

export function offlineSupported(): boolean {
  return 'caches' in window && 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null;
}

function gamePrefix(gameId: string): string {
  return new URL(assetUrl(`runtime/${gameId}/`), window.location.href).href;
}

/** What a game needs to run: everything but the license texts. */
function neededFiles(manifest: RuntimeManifest): RuntimeFile[] {
  return manifest.files.filter((file) => !file.path.startsWith('licenses/'));
}

function manifestUrl(gameId: string): string {
  return `${gamePrefix(gameId)}runtime-manifest.json`;
}

async function openCache(): Promise<Cache | null> {
  return 'caches' in window ? caches.open(RUNTIME_CACHE) : null;
}

export async function cachedUrls(): Promise<ReadonlySet<string>> {
  const cache = await openCache();
  return new Set((await cache?.keys())?.map((request) => request.url) ?? []);
}

export interface CachedRuntime {
  manifest: RuntimeManifest;
  /** How many of the files it needs are here. */
  present: number;
  needed: number;
}

/** The build kept on this device, from the cache only (no network). */
export async function cachedRuntime(
  gameId: string,
  urls?: ReadonlySet<string>,
): Promise<CachedRuntime | null> {
  const cache = await openCache();
  const url = manifestUrl(gameId);
  const response = await cache?.match(url, { ignoreVary: true });
  if (!response) return null;
  try {
    const manifest = (await response.json()) as RuntimeManifest;
    if (manifest.gameId !== gameId || !Array.isArray(manifest.files)) return null;
    const known = urls ?? (await cachedUrls());
    const base = new URL(manifest.baseUrl, url).href;
    const needed = neededFiles(manifest);
    return {
      manifest,
      present: needed.filter((file) => known.has(new URL(file.path, base).href)).length,
      needed: needed.length,
    };
  } catch {
    return null;
  }
}

/** Deletes every cached file of a game (all builds). Saved games are not in here. */
export async function forgetRuntime(gameId: string): Promise<void> {
  const cache = await openCache();
  if (!cache) return;
  const prefix = gamePrefix(gameId);
  for (const request of await cache.keys())
    if (request.url.startsWith(prefix)) await cache.delete(request, { ignoreVary: true });
}

/** Counts what passes through a response's body, without holding on to it. */
function counted(response: Response, onBytes: (bytes: number) => void): Response {
  if (!response.body || typeof TransformStream === 'undefined') return response;
  const counter = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      onBytes(chunk.length);
      controller.enqueue(chunk);
    },
  });
  return new Response(response.body.pipeThrough(counter), {
    status: response.status,
    headers: response.headers,
  });
}

export class StorageFullError extends Error {
  override name = 'StorageFullError';
  constructor() {
    super(
      'There is not enough free space for this game. Free some space on this device, or remove the offline copy of another game (on its page).',
    );
  }
}

/**
 * Downloads every file of a build into the cache, then makes it the build
 * used offline and deletes older ones. An older copy keeps working until the
 * new one is complete.
 */
export async function downloadRuntime(
  runtime: LoadedRuntime,
  onProgress: (bytes: number, total: number) => void,
): Promise<void> {
  const cache = await openCache();
  if (!cache) throw new Error('This browser cannot keep games for offline play.');
  const { manifest, baseUrl } = runtime;
  const total = manifest.files.reduce((sum, file) => sum + file.size, 0);
  const known = await cachedUrls();
  let before = 0;
  onProgress(0, total);
  for (const file of manifest.files) {
    const url = new URL(file.path, baseUrl).href;
    if (!known.has(url)) {
      // 'no-store' also tells the service worker to stay out of it.
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Download failed (HTTP ${response.status}).`);
      let bytes = 0;
      await cache
        .put(
          url,
          counted(response, (n) => {
            bytes += n;
            onProgress(before + Math.min(bytes, file.size), total);
          }),
        )
        .catch((error: unknown) => {
          throw (error as Error | null)?.name === 'QuotaExceededError' ? new StorageFullError() : error;
        });
    }
    before += file.size;
    onProgress(before, total);
  }
  const { gameId, buildId } = manifest;
  await cache.put(
    manifestUrl(gameId),
    new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/json' } }),
  );
  const prefix = gamePrefix(gameId);
  for (const request of await cache.keys())
    if (
      request.url.startsWith(prefix) &&
      !request.url.startsWith(`${prefix}${buildId}/`) &&
      !request.url.endsWith('/runtime-manifest.json')
    )
      await cache.delete(request, { ignoreVary: true });
}
