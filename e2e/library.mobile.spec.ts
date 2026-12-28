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
