import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { dcssAtCommand, dcssContext, dcssPlayer, startCharacter, waitForContext } from './dcss-helpers.ts';

// The game in progress is kept when the page goes: hidden by the phone and then
// closed by it (no warning, no unload), wherever the game stood; or left by the
// way out. Continuing the character goes on from there.
test.describe.configure({ timeout: 300_000 });

async function newCharacter(page: Page, name: string): Promise<void> {
  await startCharacter(page, name);
  await expect(async () => {
    if ((await dcssContext(page)) === 'start') await page.keyboard.press('a');
    expect(await dcssContext(page)).toBe('map');
  }).toPass({ timeout: 90_000, intervals: [1200] });
}

/** The page is hidden, as when another app is opened over it. */
const hide = (page: Page, state: 'hidden' | 'visible' = 'hidden') =>
  page.evaluate((to) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => to === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

const place = async (page: Page) => {
  const { place: branch, depth, turn, hp, pos } = await dcssPlayer(page);
  return { branch, depth, turn, hp, pos };
};

/** Turns go by where the character stands. */
async function wait(page: Page, turns: number): Promise<void> {
  const from = Number((await dcssPlayer(page)).turn);
  await expect(async () => {
    if ((await dcssContext(page)) === 'map' && Number((await dcssPlayer(page)).turn) < from + turns)
      await page.keyboard.press('s');
    expect(Number((await dcssPlayer(page)).turn)).toBeGreaterThanOrEqual(from + turns);
  }).toPass({ timeout: 60_000, intervals: [150] });
  await expect.poll(() => dcssAtCommand(page)).toBe(true);
}

/** The phone ends the page; the player comes back to a new one and continues. */
async function comeBack(context: BrowserContext, old: Page, name: string): Promise<Page> {
  await old.close();
  const page = await context.newPage();
  await page.goto('?debug=1#/play/dcss');
  const again = page.locator('.dcss-launcher').getByRole('button', { name: new RegExp(`Continue ${name}`) });
  await expect(again).toBeVisible({ timeout: 120_000 });
  await again.click();
  await waitForContext(page, 'map', 180_000);
  await expect.poll(async () => Number((await dcssPlayer(page)).turn)).toBeGreaterThanOrEqual(0);
  return page;
}

for (const [where, open, context] of [
  ['on the map', null, 'map'],
  ['in the pack', 'i', 'menu'],
  ['at a question', 'S', 'yesno'],
  ['with a typed answer open', 'Control+f', 'text'],
] as const) {
  test(`DCSS: hidden and then closed ${where}, the game goes on from there`, async ({
    page,
    context: browser,
  }) => {
    await newCharacter(page, 'Keeper');
    await wait(page, 4);
    const before = await place(page);
    if (open) {
      await page.waitForTimeout(700);
      await page.keyboard.press(open);
      await waitForContext(page, context);
    }
    await hide(page);
    // (Being hidden, the game is stored; the phone gives a page some seconds.)
    await page.waitForTimeout(1500);
    const next = await comeBack(browser, page, 'Keeper');
    expect(await place(next)).toEqual(before);
    // It plays on, and saves the usual way.
    await wait(next, 2);
    await next.keyboard.press('S');
    await waitForContext(next, 'yesno');
    await next.keyboard.press('y');
    await expect(next.locator('.dcss-launcher')).toContainText('Game saved', { timeout: 60_000 });
  });
}

test('DCSS: hidden and shown again, the game is as it was; left by the way out, it is kept', async ({
  page,
}) => {
  await newCharacter(page, 'Leaver');
  await wait(page, 3);
  await page.keyboard.press('i');
  await waitForContext(page, 'menu');
  await hide(page);
  await page.waitForTimeout(800);
  await hide(page, 'visible');
  expect(await dcssContext(page)).toBe('menu');
  await page.keyboard.press('Escape');
  await waitForContext(page, 'map');
  await wait(page, 1);
  const before = await place(page);

  // Leaving asks nothing: nothing is lost, even in the middle of a menu.
  await page.keyboard.press('i');
  await waitForContext(page, 'menu');
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/dcss$/, { timeout: 30_000 });
  await page.goto('?debug=1#/play/dcss');
  await page
    .locator('.dcss-launcher')
    .getByRole('button', { name: /Continue Leaver/ })
    .click({ timeout: 120_000 });
  await waitForContext(page, 'map', 180_000);
  expect(await place(page)).toEqual(before);
});

test('DCSS: a dead character stays dead', async ({ page, context }) => {
  await newCharacter(page, 'Mortal');
  await wait(page, 2);
  // Its save is up to date by now; ending the game deletes it for good.
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+q');
  await waitForContext(page, 'text');
  await page.keyboard.type('quit');
  await page.keyboard.press('Enter');
  const launcher = page.locator('.dcss-launcher');
  await expect(async () => {
    if (!(await launcher.isVisible())) await page.keyboard.press('Escape');
    expect(await launcher.isVisible()).toBe(true);
  }).toPass({ timeout: 60_000, intervals: [500] });
  await expect(launcher.getByRole('status')).toContainText('abandoned');
  await expect(launcher.getByRole('button', { name: /Continue Mortal/ })).toHaveCount(0);
  await page.close();
  const next = await context.newPage();
  await next.goto('?debug=1#/play/dcss');
  const again = next.locator('.dcss-launcher');
  await expect(again.getByRole('button', { name: 'Start' })).toBeVisible({ timeout: 120_000 });
  await expect(again.getByRole('button', { name: /Continue Mortal/ })).toHaveCount(0);
});
