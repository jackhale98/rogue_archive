/*
 * Rogue Archive service worker (hand-written, no build step).
 *
 * - Navigations: network first, falling back to the cached app shell.
 * - Hashed build assets and immutable game runtime files: cache first.
 * - Runtime manifests: network first, so new game builds are picked up. A
 *   build kept for offline play is replaced only once the new one is complete.
 * - Everything else under our scope: stale-while-revalidate.
 *
 * - On install, the whole app shell is precached (PRECACHE, written into this
 *   file at build time with the build id), so the site opens offline after
 *   one visit, including from the Home Screen. Games are cached when played
 *   or downloaded for offline play.
 *
 * It only manages Cache Storage. It never touches IndexedDB, where saved
 * games live, so cache cleanup can never delete a save.
 */
// Replaced at build time (apps/web/vite.config.ts serviceWorkerPrecache).
const BUILD = 'dev';
const PRECACHE = [];
const SHELL_CACHE = `ra-shell-${BUILD}`;
const RUNTIME_CACHE = 'ra-runtime-v1';
const KEEP = new Set([SHELL_CACHE, RUNTIME_CACHE]);
const SCOPE = new URL(self.registration.scope);
const SHELL_URL = SCOPE.href;
// Static files: a Vary header (Origin, Accept-Encoding) must not stop a
// script requested by the page from matching the copy cached on install.
const MATCH = { ignoreVary: true };

const SHELL_FILES = [SHELL_URL, ...PRECACHE.map((path) => SHELL_URL + path)];

function addToShell(cache, urls) {
  // 'reload': fetch from the network, not the browser's HTTP cache.
  return cache.addAll(urls.map((url) => new Request(url, { cache: 'reload' })));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => addToShell(cache, SHELL_FILES))
      .then(() => self.skipWaiting()),
  );
});

/** Browsers can drop cached files, and the page can clear them: fetch again what is missing. */
async function checkShell() {
  const cache = await caches.open(SHELL_CACHE);
  const present = new Set((await cache.keys()).map((request) => request.url));
  const missing = SHELL_FILES.filter((url) => !present.has(url));
  if (missing.length > 0) await addToShell(cache, missing);
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'check-shell') event.waitUntil(checkShell().catch(() => undefined));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith('ra-') && !KEEP.has(key)).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function relativePath(url) {
  return url.pathname.slice(SCOPE.pathname.length);
}

// runtime/<game>/<16-hex build id>/<file>
const IMMUTABLE_RUNTIME = /^runtime\/([a-z0-9-]+)\/[0-9a-f]{16}\//;
const RUNTIME_MANIFEST = /^runtime\/[a-z0-9-]+\/runtime-manifest\.json$/;

/**
 * Keeps a copy without holding up the page: it gets the first bytes at once,
 * and a device without room for the copy still gets the file.
 */
function keep(event, cache, request, response) {
  const copy = response.clone();
  const kept = cache.put(request, copy).catch(() => undefined);
  event.waitUntil(kept);
  return kept;
}

async function cacheFirst(event, cacheName, onKept) {
  const { request } = event;
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, MATCH);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const kept = keep(event, cache, request, response);
    if (onKept) event.waitUntil(kept.then(onKept).catch(() => undefined));
  }
  return response;
}

async function appShell(event) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(new Request(SHELL_URL));
    if (response.ok) keep(event, cache, new Request(SHELL_URL), response);
    return response;
  } catch (error) {
    const cached = await cache.match(SHELL_URL, MATCH);
    if (cached) return cached;
    throw error;
  }
}

async function staleWhileRevalidate(event) {
  const { request } = event;
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, MATCH);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) keep(event, cache, request, response);
      return response;
    })
    .catch((error) => {
      if (cached) return cached;
      throw error;
    });
  if (cached) event.waitUntil(network);
  return cached || network;
}

// Builds of a game ---------------------------------------------------------

/** Where a newer build's manifest waits while the build kept for offline play is still in use. */
const pendingUrl = (url) => `${url}?pending`;

/** Whether every file a build needs (all but the license texts) is in the cache. */
function complete(manifest, manifestUrl, urls) {
  const base = new URL(manifest.baseUrl, manifestUrl);
  return manifest.files.every(
    (file) => file.path.startsWith('licenses/') || urls.has(new URL(file.path, base).href),
  );
}

async function cachedUrls(cache) {
  return new Set((await cache.keys()).map((request) => request.url));
}

/** Makes `manifest` the game's build, and deletes the files of any other. */
async function useBuild(cache, url, manifest) {
  await cache.put(
    url,
    new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/json' } }),
  );
  await cache.delete(pendingUrl(url));
  const game = new URL('.', url).href;
  for (const request of await cache.keys())
    if (
      request.url.startsWith(game) &&
      request.url !== url &&
      !request.url.startsWith(`${game}${manifest.buildId}/`)
    )
      await cache.delete(request);
}

/** A manifest from the network: used at once, unless a complete older build would be lost to it. */
async function onManifest(url, response) {
  const manifest = await response.json();
  const cache = await caches.open(RUNTIME_CACHE);
  const kept = await cache.match(url, MATCH).then((known) => known?.json());
  if (kept && kept.buildId !== manifest.buildId) {
    const urls = await cachedUrls(cache);
    if (complete(kept, url, urls) && !complete(manifest, url, urls)) {
      await cache.put(pendingUrl(url), new Response(JSON.stringify(manifest)));
      return;
    }
  }
  await useBuild(cache, url, manifest);
}

/** After a runtime file was kept: is the waiting build complete now? */
async function onRuntimeFile(gameId) {
  const url = new URL(`runtime/${gameId}/runtime-manifest.json`, SCOPE).href;
  const cache = await caches.open(RUNTIME_CACHE);
  const waiting = await cache.match(pendingUrl(url));
  if (!waiting) return;
  const manifest = await waiting.json();
  if (complete(manifest, url, await cachedUrls(cache))) await useBuild(cache, url, manifest);
}

async function runtimeManifest(event) {
  const { request } = event;
  try {
    const response = await fetch(request);
    // A malformed manifest is handled by the page.
    if (response.ok) event.waitUntil(onManifest(request.url, response.clone()).catch(() => undefined));
    return response;
  } catch (error) {
    const cache = await caches.open(RUNTIME_CACHE);
    const cached = await cache.match(request, MATCH);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;

  const path = relativePath(url);
  // Runtime files first: a game's runtime can include pages loaded in a frame
  // (e.g. an upstream web client), and those navigations are runtime files,
  // not app routes.
  const runtimeFile = IMMUTABLE_RUNTIME.exec(path);
  if (runtimeFile) {
    // The page keeps these itself (a download for offline play).
    if (request.cache === 'no-store') return;
    event.respondWith(cacheFirst(event, RUNTIME_CACHE, () => onRuntimeFile(runtimeFile[1])));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(appShell(event));
    return;
  }
  if (RUNTIME_MANIFEST.test(path)) {
    event.respondWith(runtimeManifest(event));
    return;
  }
  if (path.startsWith('assets/')) {
    event.respondWith(cacheFirst(event, SHELL_CACHE));
    return;
  }
  event.respondWith(staleWhileRevalidate(event));
});
