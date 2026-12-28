import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { dcssContext, startCharacter as startDcss, waitForContext as waitForDcss } from './dcss-helpers.ts';
import { keepNothingUnsaved, rogueContext, startRogue, waitForContext } from './rogue-helpers.ts';

// What the shell does around a game in progress: Back, a second tab, a page
// the browser closed, and a site that was updated under an open page. Rogue
// stands for every game (the shell never knows which one it runs).
test.describe.configure({ timeout: 120_000 });

const leaveDialog = (page: Page) => page.getByRole('dialog', { name: 'Leave Rogue?' });

/** From the game's page, as a player comes: Back then stays within the site. */
async function playFromGamePage(page: Page, name: string): Promise<void> {
  await page.goto('?debug=1#/games/rogue');
  await page.getByRole('link', { name: 'Play Rogue' }).click();
  const start = page.locator('.ra-start');
  await expect(start).toBeVisible({ timeout: 60_000 });
  await start.getByLabel('New character').fill(name);
  await start.getByRole('button', { name: 'Start' }).click();
  await waitForContext(page, 'map');
}

test('Back asks before leaving a game, and does not lead back into one that was left', async ({ page }) => {
  await page.goto('');
  await playFromGamePage(page, 'Backer');
  await page.goBack();
  await expect(leaveDialog(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/play\/rogue$/);
  // Again: the question goes, the game stays.
  await page.goBack();
  await expect(leaveDialog(page)).toBeHidden();
  expect(await rogueContext(page)).toBe('map');
  // The menu closes first.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.goBack();
  await expect(page.getByRole('dialog', { name: 'Rogue' })).toBeHidden();
  await expect(leaveDialog(page)).toBeHidden();

  await page.goBack();
  await leaveDialog(page).getByRole('button', { name: 'Save and leave' }).click();
  await expect(page).toHaveURL(/#\/games\/rogue$/, { timeout: 30_000 });
  await page.goBack();
  await expect(page).not.toHaveURL(/play/);
});

test('the leave dialog keeps the keyboard: no key reaches the game behind it', async ({ page }) => {
  await startRogue(page, 'Typist');
  await page.getByRole('link', { name: 'Back to library' }).click();
  const dialog = leaveDialog(page);
  await expect(dialog.getByRole('button', { name: 'Save and leave' })).toBeFocused();
  // "i" would open Rogue's inventory.
  await page.keyboard.press('i');
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('i');
  await page.waitForTimeout(300);
  expect(await rogueContext(page)).toBe('map');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('i');
  await expect.poll(() => rogueContext(page)).not.toBe('map');
});

test('closing the menu or the log gives the keyboard back to a game in a frame', async ({ page }) => {
  // DCSS is a page of its own in a frame; the other games are drawn on a canvas.
  // (Leaving DCSS asks nothing, as the game is kept: the leave dialog is above, with Rogue.)
  await startDcss(page, 'Keys');
  for (let i = 0; i < 4 && (await dcssContext(page)) === 'start'; i++) {
    await page.keyboard.press('a');
    await page.waitForTimeout(800);
  }
  await waitForDcss(page, 'map');
  const closers: [string, () => Promise<void>][] = [
    ['Escape', () => page.keyboard.press('Escape')],
    ['its button', () => page.getByRole('button', { name: /^(Back to game|Close)$/ }).click()],
  ];
  const openers = [
    page.getByRole('button', { name: 'Menu' }),
    page.getByRole('button', { name: 'Message log' }),
  ];
  for (const opener of openers)
    for (const [how, close] of closers) {
      await opener.click();
      await expect(page.locator('dialog[open]')).toBeVisible();
      await close();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(page.locator('iframe.dcss-client'), how).toBeFocused();
      // Look around, and back.
      await page.keyboard.press('x');
      await waitForDcss(page, 'look', 10_000);
      await page.keyboard.press('Escape');
      await waitForDcss(page, 'map', 10_000);
    }
});

test('one tab per game: a second one asks, and takes over only once the first has stopped', async ({
  page,
  context,
}) => {
  await page.goto('?debug=1#/play/rogue');
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  const second = await context.newPage();
  await second.goto('?debug=1#/play/rogue');
  await expect(second.getByRole('heading', { name: 'Rogue is open in another tab' })).toBeVisible({
    timeout: 30_000,
  });
  await second.getByRole('button', { name: 'Go back' }).click();
  await expect(second).toHaveURL(/#\/games\/rogue$/);
  await second.goto('?debug=1#/play/rogue');
  await second.getByRole('button', { name: 'Play here instead' }).click();
  await expect(second.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Rogue moved to another tab' })).toBeVisible();

  // The first tab, hidden and shown again, no longer writes its old copy over the new saves.
  await second.locator('.ra-start').getByLabel('New character').fill('Second');
  await second.locator('.ra-start').getByRole('button', { name: 'Start' }).click();
  await waitForContext(second, 'map');
  await second.getByRole('link', { name: 'Back to library' }).click();
  await leaveDialog(second).getByRole('button', { name: 'Save and leave' }).click();
  await expect(second).toHaveURL(/#\/games\/rogue$/, { timeout: 30_000 });
  await page.bringToFront();
  await page.getByRole('button', { name: 'Play here instead' }).click();
  await expect(page.locator('.ra-start').getByRole('button', { name: /Continue Second/ })).toBeVisible({
    timeout: 60_000,
  });
});

test('after the browser closes the page mid-game, it asks before starting again', async ({ page }) => {
  await startRogue(page, 'Crasher');
  // A page the browser kills writes nothing on its way out (and can't be driven here any more).
  await page.evaluate(() => {
    Storage.prototype.setItem = () => undefined;
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Rogue ended unexpectedly' })).toBeVisible();
  await expect(page.locator('.ra-start')).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  // An ordinary reload starts the game without a question.
  await page.reload();
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  // (Nor is it taken for one that was closed in the background.)
  const marker = await page.evaluate(() => sessionStorage.getItem('rogue-archive:session'));
  expect(marker).toContain('visible');
});

test('exporting mid-game says that the game in progress is not in it', async ({ page }) => {
  await startRogue(page, 'Exporter');
  await keepNothingUnsaved(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Rogue' });
  await menu.getByRole('button', { name: 'Export saves' }).click();
  await expect(menu.getByText('The game you are playing now would not be in the export')).toBeVisible();
  await menu.getByRole('button', { name: 'Save and leave…' }).click();
  await expect(leaveDialog(page)).toBeVisible();
});

test('exporting mid-game goes ahead where the game in progress is kept', async ({ page }, testInfo) => {
  await startRogue(page, 'Keeper');
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Rogue' });
  const downloading = page.waitForEvent('download');
  await menu.getByRole('button', { name: 'Export saves' }).click();
  const download = await downloading;
  await expect(menu.getByText('would not be in the export')).toBeHidden();
  const path = testInfo.outputPath('rogue.roguearchive');
  await download.saveAs(path);
  // The archive names what it holds.
  expect((await readFile(path)).toString('latin1')).toContain('Keeper.save.auto');
});

test.describe('without the service worker', () => {
  test.use({ serviceWorkers: 'block' });

  test('a page from before an update offers to reload', async ({ page }) => {
    await page.goto('#/games/rogue');
    await expect(page.getByRole('heading', { level: 1, name: 'Rogue' })).toBeVisible();
    // The old adapter script is gone from the server.
    await page.route(/assets\/adapter-.*\.js$/, (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto('');
    await page.reload();
    await page.goto('#/play/rogue');
    await expect(page.getByRole('heading', { name: 'The site was updated' })).toBeVisible({
      timeout: 30_000,
    });
    await page.unroute(/assets\/adapter-.*\.js$/);
    await page.getByRole('button', { name: 'Reload' }).click();
    await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  });
});
