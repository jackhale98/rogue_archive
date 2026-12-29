import { expect, test, type Page } from '@playwright/test';
import { startRogue } from './rogue-helpers.ts';

test.describe.configure({ timeout: 240_000 });

async function waitForServiceWorker(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 30_000 })
    .toBe(true);
}

// As on a phone with the site added to the Home Screen: visit once online,
// download a game for offline play, then lose the network and play it.
test('a game downloaded from its library card starts with no network', async ({ page, context }) => {
  await page.goto('./');
  await waitForServiceWorker(page);
  await page.reload();

  await page.getByRole('button', { name: 'Download Rogue for offline play' }).click();
  await expect(page.getByRole('img', { name: /Rogue is available offline/ })).toBeVisible({
    timeout: 60_000,
  });
  // The game's page agrees.
  await page.goto('#/games/rogue');
  await expect(page.getByText('Available offline')).toBeVisible();

  await context.setOffline(true);
  // The network really is gone for the page and its service worker.
  expect(
    await page.evaluate(() =>
      fetch(`not-cached-${Date.now()}.txt`).then(
        () => 'online',
        () => 'offline',
      ),
    ),
  ).toBe('offline');

  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await startRogue(page, 'Offline');
  await expect(page.locator('canvas').first()).toBeVisible();
  await context.setOffline(false);
});

test('Download all makes every game available offline', async ({ page }) => {
  await page.goto('./');
  await waitForServiceWorker(page);
  await page.reload();

  await page.getByRole('button', { name: 'Download all for offline' }).click();
  await expect(page.getByText(/All games available offline/)).toBeVisible({ timeout: 180_000 });
  for (const title of ['Brogue', 'Dungeon Crawl Stone Soup', 'Sil-Q', 'Rogue', 'HyperRogue'])
    await expect(page.getByRole('img', { name: new RegExp(`^${title} is available offline`) })).toBeVisible();
  // Settings shows the same.
  await page.goto('#/settings');
  await expect(page.getByText(/All games available offline/)).toBeVisible();
});

/** Rogue's files in the runtime cache, without the page address and the build ids. */
const cachedRogue = (page: Page) =>
  page.evaluate(async () => {
    const requests = await (await caches.open('ra-runtime-v1')).keys();
    return requests.map((r) => r.url).flatMap((url) => /\/runtime\/rogue\/(.*)$/.exec(url)?.[1] ?? []);
  });

test('an offline copy survives an update of the game until the new one is complete', async ({ page }) => {
  await page.goto('./#/about');
  await waitForServiceWorker(page);
  // As after an update: a complete older build is on this device.
  await page.evaluate(async () => {
    const manifestUrl = new URL('runtime/rogue/runtime-manifest.json', location.origin + location.pathname);
    const current = await (await fetch(manifestUrl, { cache: 'no-store' })).json();
    const cache = await caches.open('ra-runtime-v1');
    await new Promise((resolve) => setTimeout(resolve, 500)); // (the worker has kept that manifest by now)
    const old = '1111111111111111';
    const file = { path: 'rogue.wasm', size: 3, sha256: '0'.repeat(64) };
    await cache.put(new URL(`${old}/rogue.wasm`, manifestUrl), new Response('abc'));
    await cache.put(
      manifestUrl,
      new Response(JSON.stringify({ ...current, buildId: old, baseUrl: `${old}/`, files: [file] })),
    );
  });
  // Looking at the game's page fetches the new manifest; the old copy stays, and the page says so.
  await page.goto('./#/games/rogue');
  await expect(page.getByText('The copy on this device is from before the last update.')).toBeVisible();
  await expect.poll(() => cachedRogue(page)).toContain('runtime-manifest.json?pending');
  expect(await cachedRogue(page)).toContain('1111111111111111/rogue.wasm');
  await page.getByRole('button', { name: 'Update the offline copy' }).click();
  await expect(page.getByText('Available offline')).toBeVisible({ timeout: 60_000 });
  const files = await cachedRogue(page);
  expect(files.filter((file) => /^1{16}|pending/.test(file))).toEqual([]);
  expect(files.some((file) => file.endsWith('/rogue.wasm'))).toBe(true);
});

test('a new version of a game downloads only what has changed', async ({ page }) => {
  await page.goto('./');
  await waitForServiceWorker(page);
  await page.reload();
  await page.getByRole('button', { name: 'Download Rogue for offline play' }).click();
  await expect(page.getByRole('img', { name: /Rogue is available offline/ })).toBeVisible({
    timeout: 60_000,
  });
  // As before an update that changed one file: the other files are the same, in the old build's place.
  await page.evaluate(async () => {
    const manifestUrl = new URL('runtime/rogue/runtime-manifest.json', location.origin + location.pathname);
    const cache = await caches.open('ra-runtime-v1');
    const manifest = await (await cache.match(manifestUrl))!.json();
    const old = '1111111111111111';
    for (const file of manifest.files) {
      const now = new URL(manifest.baseUrl + file.path, manifestUrl);
      const bytes = await (await cache.match(now, { ignoreVary: true }))!.arrayBuffer();
      if (file.path === 'rogue.wasm') file.sha256 = '0'.repeat(64);
      await cache.put(
        new URL(`${old}/${file.path}`, manifestUrl),
        new Response(bytes, { headers: { 'x-from': 'the old build' } }),
      );
      await cache.delete(now, { ignoreVary: true });
    }
    await cache.put(
      manifestUrl,
      new Response(JSON.stringify({ ...manifest, buildId: old, baseUrl: `${old}/` })),
    );
  });
  await startRogue(page, 'Updater');
  /** Where the files of the current build came from. */
  const origins = () =>
    page.evaluate(async () => {
      const cache = await caches.open('ra-runtime-v1');
      const files: Record<string, string> = {};
      for (const request of await cache.keys()) {
        const path = /\/runtime\/rogue\/(.*)$/.exec(request.url)?.[1];
        if (path)
          files[path.replace(/^[0-9a-f]{16}\//, (id) => (/^1+\/$/.test(id) ? 'old/' : ''))] =
            (await cache.match(request))!.headers.get('x-from') ?? 'the network';
      }
      return files;
    });
  await expect.poll(async () => (await origins())['rogue.wasm']).toBe('the network');
  // The old build goes once the new one is complete.
  await expect
    .poll(async () => Object.keys(await origins()).filter((file) => file.startsWith('old/')))
    .toEqual([]);
  const { 'rogue.wasm': _wasm, 'runtime-manifest.json': _manifest, ...same } = await origins();
  expect(Object.keys(same).length).toBeGreaterThan(40);
  expect(new Set(Object.values(same))).toEqual(new Set(['the old build']));
});

test('the second start loads from the device and says so; what was played counts as downloaded', async ({
  page,
}) => {
  await page.goto('./');
  await waitForServiceWorker(page);
  await page.reload();
  // Every text the start screen shows for its first step, from the page's first moment.
  await page.addInitScript(() => {
    const seen = ((window as unknown as { __steps: Set<string> }).__steps = new Set<string>());
    new MutationObserver(() => {
      const step = document.querySelector('.stage-list__item--active')?.textContent;
      if (step) seen.add(step);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const steps = () =>
    page.evaluate(() => [...(window as unknown as { __steps: Set<string> }).__steps].join('; '));
  await page.reload();
  await startRogue(page, 'Again');
  expect(await steps()).toContain('Downloading game files');
  // The pictures of its other display are few: they follow by themselves.
  await expect
    .poll(async () => (await cachedRogue(page)).filter((file) => file.includes('/tiles/')).length, {
      timeout: 30_000,
    })
    .toBeGreaterThan(40);
  await page.reload();
  await expect(page.locator('canvas').first()).toBeVisible();
  expect(await steps()).toContain('Loading game files');
  expect(await steps()).not.toContain('Downloading');
  await page.goto('./');
  await expect(page.getByRole('img', { name: /Rogue is available offline/ })).toBeVisible();
});

test('playing keeps what it downloads, and a damaged copy is replaced', async ({ page }) => {
  await page.goto('./');
  await waitForServiceWorker(page);
  await startRogue(page, 'Keeper');
  await expect
    .poll(async () => (await cachedRogue(page)).some((file) => file.endsWith('/rogue.wasm')))
    .toBe(true);
  await page.evaluate(async () => {
    const cache = await caches.open('ra-runtime-v1');
    const request = (await cache.keys()).find((r) => r.url.endsWith('/rogue.wasm'))!;
    const bytes = new Uint8Array(await (await cache.match(request))!.arrayBuffer());
    bytes[1000]! ^= 255;
    await cache.put(request, new Response(bytes, { headers: { 'content-type': 'application/wasm' } }));
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The game files did not verify' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
});

test('removing all local data leaves the site itself working offline', async ({ page, context }) => {
  await page.goto('./#/settings');
  await waitForServiceWorker(page);
  await page.getByLabel('Theme').selectOption('dark');
  await page.getByRole('button', { name: 'Remove all local data…' }).click();
  await page.getByRole('button', { name: 'Yes, delete everything' }).click();
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByLabel('Theme')).toHaveValue('system');
  await page.goto('./');
  await page.getByRole('button', { name: 'Download Rogue for offline play' }).click();
  await expect(page.getByRole('img', { name: /Rogue is available offline/ })).toBeVisible({
    timeout: 60_000,
  });
  await context.setOffline(true);
  await page.reload();
  await startRogue(page, 'Offline');
  await context.setOffline(false);
});

test('a full device still plays, and says why it cannot keep a copy', async ({ page, context }) => {
  await page.goto('./#/games/rogue');
  await waitForServiceWorker(page);
  await expect(page.getByRole('button', { name: 'Download for offline play' })).toBeVisible();
  const usage = await page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
  const cdp = await context.newCDPSession(page);
  const origin = new URL(page.url()).origin;
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: usage + 100_000 });
  await page.getByRole('button', { name: 'Download for offline play' }).click();
  await expect(page.getByText('There is not enough free space for this game.')).toBeVisible();
  await page.getByRole('link', { name: 'Play Rogue' }).click();
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  await cdp.send('Storage.overrideQuotaForOrigin', { origin });
});
