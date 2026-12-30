import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { expectNothingCut } from './cut-text.ts';

const { games } = JSON.parse(readFileSync(new URL('../games/catalog.json', import.meta.url), 'utf8')) as {
  games: { id: string }[];
};

// Reading pages scroll up and down only: nothing makes them wider than the screen,
// and nothing on them is shortened or cut.
for (const width of [320, 412, 844])
  test(`every page can be read whole, ${width} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 800 });
    for (const path of ['', 'settings', 'about', ...games.map(({ id }) => `games/${id}`)]) {
      await page.goto(`./#/${path}`);
      await expect(page.locator('#main h1, #main h2').first()).toBeVisible();
      // What a page folds away is part of it.
      for (const fold of await page.locator('#main details:not([open]) > summary').all()) await fold.tap();
      const { client, scroll } = await page.evaluate(() => ({
        client: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
      }));
      expect(scroll, path).toBeLessThanOrEqual(client);
      await expectNothingCut(page, `on #/${path}`);
    }
  });

// An iPhone is told from its browser's maker and touch screen (install.ts).
test.describe('add to the Home Screen', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(Navigator.prototype, 'vendor', { get: () => 'Apple Computer, Inc.' }),
    );
  });

  test('phones are told once, with the steps', async ({ page }) => {
    await page.goto('./');
    const notice = page.getByRole('complementary', { name: 'Add this site to your Home Screen' });
    // In view without scrolling, on the library and on a game's page.
    await expect(notice).toBeInViewport({ ratio: 1 });
    await page.goto('./#/games/rogue');
    await expect(notice).toBeInViewport({ ratio: 1 });
    await notice.getByRole('button', { name: 'Show me how' }).tap();
    const steps = page.getByRole('dialog', { name: 'Add to your Home Screen' });
    await expect(steps.getByRole('listitem')).toHaveCount(4);
    await steps.getByRole('button', { name: 'Done' }).tap();
    await expect(steps).toBeHidden();
    await expect(notice).toBeHidden();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Rogue' })).toBeVisible();
    await expect(notice).toBeHidden();
    // Settings keeps it.
    await page.goto('./#/settings');
    await page.getByRole('button', { name: 'Show me how' }).tap();
    await expect(steps).toBeVisible();
  });

  for (const [width, height] of [
    [320, 568],
    [393, 660],
    [734, 343],
  ] as const)
    test(`the notice covers nothing for good and its steps can be read, ${width} × ${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto('./');
      const notice = page.locator('.install-notice');
      await expect(notice).toBeInViewport({ ratio: 1 });
      expect((await notice.boundingBox())!.height).toBeLessThan(height / 2);
      await expectNothingCut(page, 'with the notice');
      // At the end of the page it has a place of its own, above the footer.
      await page.locator('.site-footer').scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const [end, footer] = [await notice.boundingBox(), await page.locator('.site-footer').boundingBox()];
      expect(end!.y + end!.height).toBeLessThanOrEqual(footer!.y + 1);
      await notice.getByRole('button', { name: 'Show me how' }).tap();
      // A dialog taller than the screen opens at its beginning.
      await expect(page.getByRole('heading', { name: 'Add to your Home Screen' })).toBeInViewport();
      const done = page.getByRole('dialog').getByRole('button', { name: 'Done' });
      await done.scrollIntoViewIfNeeded();
      await expect(done).toBeInViewport({ ratio: 1 });
      await expectNothingCut(page, 'in the steps');
    });
});
