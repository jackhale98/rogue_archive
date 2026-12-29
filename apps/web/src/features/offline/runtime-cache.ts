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

function sizeOf(files: readonly RuntimeFile[]): number {
  return files.reduce((sum, file) => sum + file.size, 0);
}

/** How much of a build a game needs is not on this device yet, in bytes. */
export async function missingBytes({ manifest, baseUrl }: LoadedRuntime): Promise<number> {
  const known = await cachedUrls();
  return sizeOf(neededFiles(manifest).filter((file) => !known.has(new URL(file.path, baseUrl).href)));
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
  /** In bytes, of the files that are not here. */
  missing: number;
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
    const missing = needed.filter((file) => !known.has(new URL(file.path, base).href));
    return {
      manifest,
      present: needed.length - missing.length,
      needed: needed.length,
      missing: sizeOf(missing),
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

/** The files of the build kept so far, by what is in them: a new build has many of them too. */
async function keptFiles(gameId: string, known: ReadonlySet<string>): Promise<Map<string, string>> {
  const kept = await cachedRuntime(gameId, known);
  if (!kept) return new Map();
  const base = new URL(kept.manifest.baseUrl, manifestUrl(gameId)).href;
  return new Map(
    kept.manifest.files
      .map((file) => [file.sha256, new URL(file.path, base).href] as const)
      .filter(([, url]) => known.has(url)),
  );
}

/**
 * Downloads every file of a build that is not here yet into the cache, then
 * makes it the build used offline and deletes older ones. An older copy keeps
 * working until the new one is complete.
 */
export async function downloadRuntime(
  runtime: LoadedRuntime,
  onProgress: (bytes: number, total: number) => void,
): Promise<void> {
  const cache = await openCache();
  if (!cache) throw new Error('This browser cannot keep games for offline play.');
  const { manifest, baseUrl } = runtime;
  const known = await cachedUrls();
  const kept = await keptFiles(manifest.gameId, known);
  const keep = (url: string, response: Response) =>
    cache.put(url, response).catch((error: unknown) => {
      throw (error as Error | null)?.name === 'QuotaExceededError' ? new StorageFullError() : error;
    });

  const missing: { file: RuntimeFile; url: string }[] = [];
  for (const file of manifest.files) {
    const url = new URL(file.path, baseUrl).href;
    if (known.has(url)) continue;
    const from = kept.get(file.sha256);
    const same = from ? await cache.match(from, { ignoreVary: true }) : undefined;
    if (same) await keep(url, same);
    else missing.push({ file, url });
  }

  const total = sizeOf(missing.map(({ file }) => file));
  let before = 0;
  onProgress(0, total);
  for (const { file, url } of missing) {
    // The service worker may have copied it meanwhile.
    if (!(await cache.match(url, { ignoreVary: true }))) {
      // 'no-store' also tells the service worker to stay out of it.
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Download failed (HTTP ${response.status}).`);
      let bytes = 0;
      await keep(
        url,
        counted(response, (n) => {
          bytes += n;
          onProgress(before + Math.min(bytes, file.size), total);
        }),
      );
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
