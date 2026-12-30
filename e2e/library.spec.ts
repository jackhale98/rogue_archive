import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const catalog = JSON.parse(readFileSync(new URL('../games/catalog.json', import.meta.url), 'utf8')) as {
  games: { id: string; title: string; notice?: string; sourceRevision?: string }[];
};

test('landing page lists games without downloading any game runtime', async ({ page }) => {
  const runtimeRequests: string[] = [];
  page.on('request', (request) => {
    if (/\.wasm$|\/runtime\/|adapter-/.test(request.url())) runtimeRequests.push(request.url());
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Classic roguelikes');
  await expect(page.getByRole('link', { name: 'Play Brogue' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dungeon Crawl Stone Soup', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Play NLarn' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(runtimeRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('cards play directly; the watchlist follows them', async ({ page }) => {
  await page.goto('');
  await expect(page.getByRole('link', { name: 'Play Rogue' })).toHaveAttribute('href', /#\/play\/rogue$/);
  await expect(page.getByRole('link', { name: 'Details about Rogue' })).toHaveAttribute(
    'href',
    /#\/games\/rogue$/,
  );
  // With nothing on the roadmap there is no "Coming next": the watchlist is there without a click.
  // (With planned games: apps/web/src/routes/LibraryPage.test.tsx.)
  await expect(page.getByRole('heading', { name: 'Coming next' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Watchlist' })).toBeVisible();
  await expect(page.locator('.watchlist').getByRole('link', { name: 'GearHead' })).toHaveAttribute(
    'href',
    /#\/games\/gearhead$/,
  );
});

/** In the page: the games its store holds as played. */
async function playedBefore(): Promise<string[]> {
  const result = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  // Opening it before the site did would create it empty.
  if (!(await indexedDB.databases()).some(({ name }) => name === 'rogue-archive')) return [];
  const db = await result(indexedDB.open('rogue-archive'));
  try {
    if (!db.objectStoreNames.contains('recent-games')) return [];
    return (await result(db.transaction('recent-games').objectStore('recent-games').getAllKeys())).map(
      String,
    );
  } finally {
    db.close();
  }
}

test('recently played games can be continued from the library', async ({ page }) => {
  await page.goto('#/play/rogue');
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => page.evaluate(playedBefore)).toContain('rogue');
  await page.goto('');
  const resume = page.getByRole('link', { name: /Rogue Played/ });
  await expect(resume).toBeVisible();
  await expect(resume).toHaveAttribute('href', /#\/play\/rogue$/);
});

test('game detail shows provenance, controls and limitations', async ({ page }) => {
  await page.goto('#/games/brogue-ce');
  await expect(page.getByRole('heading', { name: 'Brogue', level: 1 })).toBeVisible();
  await expect(page.getByText('AGPL-3.0-or-later')).toBeVisible();
  const { sourceRevision } = catalog.games.find((game) => game.id === 'brogue-ce')!;
  await expect(page.getByText(sourceRevision!.slice(0, 10), { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Known limitations' })).toBeVisible();
  await expect(page.getByText(/MB download/)).toBeVisible();
});

test('a notice about a game is on its card, its page and where it is continued', async ({ page }) => {
  const noticed = catalog.games.filter((game) => game.notice);
  test.skip(noticed.length === 0, 'No game has a notice at the moment.');
  for (const { id, title, notice } of noticed) {
    await page.goto(`#/games/${id}`);
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
    await expect(page.getByText(notice!)).toBeVisible();
    // Opening it puts it under "Continue playing".
    await page.goto(`#/play/${id}`);
    // Once that is stored, a moment after the game starts: the menu button is there while it still loads.
    await expect.poll(() => page.evaluate(playedBefore), { timeout: 120_000 }).toContain(id);
    await page.goto('about:blank');
    await page.goto('');
    const resume = page.locator('.resume-list li', { hasText: title });
    await expect(resume).toContainText(notice!);
    await expect(page.locator('.game-card', { hasText: title }).getByText(notice!)).toBeVisible();
  }
});

test('games that are not ported are not launchable', async ({ page }) => {
  await page.goto('#/games/tome');
  await expect(page.getByText('This game is on the watchlist and cannot be distributed yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: /^Play / })).toHaveCount(0);
  await page.goto('#/play/tome');
  await expect(page.getByRole('heading', { name: 'Nothing down here' })).toBeVisible();
});

test('deep links survive a reload', async ({ page }) => {
  await page.goto('#/settings');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
});

test('settings explain how long saves are kept', async ({ page }) => {
  await page.goto('#/settings');
  await expect(page.getByRole('heading', { name: 'Keeping your saves' })).toBeVisible();
  // Chromium answers persisted() either way; the page states which.
  await expect(page.getByText(/agreed to keep this site's data|may clear this site's data/)).toBeVisible();
});

test('the library searches, filters and sorts', async ({ page }) => {
  await page.goto('./');
  const titles = () => page.locator('.game-grid .game-card__title').allInnerTexts();
  // Search by title, author or year ("/" jumps to it); Escape clears the field.
  await expect(page.getByRole('searchbox')).toBeVisible();
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('1987');
  await expect.poll(titles).toEqual(['NetHack']);
  await expect(page.getByText(/1 of 13 games/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await titles()).length).toBe(13);
  // Tags: one kind of game, then clear.
  await page.getByRole('radio', { name: 'Middle-earth' }).check();
  await expect.poll(titles).toEqual(['Angband', 'Sil-Q', 'Umoria']);
  await expect(page.locator('.game-card').first().getByRole('list')).toContainText('Middle-earth');
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  await expect.poll(async () => (await titles()).length).toBe(13);
  // Sorting: A–Z, then oldest first (Rogue, 1980).
  await page.getByLabel('Sort').selectOption('title');
  await expect.poll(async () => (await titles())[0]).toBe('Angband');
  await page.getByLabel('Sort').selectOption('oldest');
  await expect.poll(async () => (await titles())[0]).toBe('Rogue');
  // No game is labelled with a status.
  await expect(page.getByText(/^(Playable|Experimental)$/)).toHaveCount(0);
});

test('a game page leads back to the library, where it was left', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('./');
  const card = page.locator('.game-card').filter({ hasText: 'NetHack' });
  await card.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  await card.getByRole('link', { name: /^Details/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'NetHack' })).toBeVisible();
  await page.locator('.back-link').click();
  await page.locator('nav[aria-label="Breadcrumb"]').waitFor({ state: 'detached' });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolled / 2);
});

test('keyboard and screen readers: skip to content, focus and title follow the page', async ({ page }) => {
  await page.goto('#/settings');
  await expect(page).toHaveTitle('Settings · Rogue Archive');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('button', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  // (It used to lead to the not-found page.)
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'About', exact: true }).click();
  await expect(page).toHaveTitle('About · Rogue Archive');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('an address that cannot be read shows the not-found page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('#/games/100%');
  await expect(page.getByRole('heading', { name: 'Nothing down here' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Library', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('search and filters are kept while looking at a game', async ({ page }) => {
  await page.goto('');
  await page.getByRole('searchbox').fill('rogue');
  await page.getByRole('radio', { name: 'Instant start' }).check();
  await page.getByRole('link', { name: 'Details about Rogue' }).click();
  await expect(page.getByRole('heading', { name: 'Rogue', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('searchbox')).toHaveValue('rogue');
  await expect(page.getByRole('radio', { name: 'Instant start' })).toBeChecked();
});

test('the chosen theme is there before the page is drawn', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('#/settings');
  await page.getByLabel('Theme').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // The theme at the moment the body starts, before the app runs.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      observer.disconnect();
      (window as unknown as { early?: string }).early = document.documentElement.dataset.theme;
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.getByLabel('Theme')).toHaveValue('dark');
  expect(await page.evaluate(() => (window as unknown as { early?: string }).early)).toBe('dark');
});
