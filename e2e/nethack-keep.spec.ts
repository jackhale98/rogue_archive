import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { nethack, startNetHack, toMap, waitForContext } from './nethack-helpers.ts';

// The game in progress is kept when the page goes: hidden by the phone and then
// closed by it (no warning, no unload), wherever the game stood; or closed
// outright. Starting the character again goes on from there.
test.describe.configure({ timeout: 240_000 });

async function newHero(page: Page, name: string): Promise<void> {
  await startNetHack(page, name);
  await waitForContext(page, 'yn');
  await page.keyboard.press('a');
  await toMap(
    page,
    () => page.keyboard.press(' '),
    () => page.keyboard.press('n'),
  );
}

/** Waits for the page to be hidden, as when another app is opened over it. */
const hide = (page: Page, state: 'hidden' | 'visible' = 'hidden') =>
  page.evaluate((to) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => to === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

const place = async (page: Page) => {
  const state = (await nethack(page))!.state!;
  return { x: state.x, y: state.y, moves: state.moves, depth: state.depth };
};

/** Searches for a while: turns go by, the hero stays. */
async function searchTo(page: Page, moves: number): Promise<void> {
  await expect(async () => {
    // (m: also with a monster next to the hero.)
    if ((await place(page)).moves < moves) for (const key of 'ms') await page.keyboard.press(key);
    expect((await place(page)).moves).toBeGreaterThanOrEqual(moves);
  }).toPass({ timeout: 60_000, intervals: [100] });
}

/** The phone ends the page; the player comes back to a new one and continues. */
async function comeBack(context: BrowserContext, old: Page, name: string): Promise<Page> {
  await old.close();
  const page = await context.newPage();
  await page.goto('?debug=1#/play/nethack');
  const start = page.locator('.ra-start');
  const again = start.getByRole('button', { name: new RegExp(`Continue ${name}`) });
  await expect(again).toBeVisible({ timeout: 120_000 });
  await again.click();
  return page;
}

/** The continued game, on its map (NetHack recovers a game that was in progress without asking). */
const played = (page: Page) =>
  toMap(
    page,
    () => page.keyboard.press(' '),
    () => page.keyboard.press('n'),
  );

for (const [where, open, context] of [
  ['on the map', null, 'map'],
  ['in the pack', 'i', 'menu'],
  ['at a question', 'S', 'yn'],
] as const) {
  test(`NetHack: hidden and then closed ${where}, the game goes on from there`, async ({
    page,
    context: browser,
  }) => {
    await newHero(page, 'Keeper');
    await searchTo(page, 6);
    const before = await place(page);
    if (open) {
      await page.waitForTimeout(600);
      await page.keyboard.press(open);
      await waitForContext(page, context);
    }
    await hide(page);
    // (Being hidden, the game is stored; the phone gives a page some seconds.)
    await page.waitForTimeout(1500);
    const next = await comeBack(browser, page, 'Keeper');
    await played(next);
    expect(await place(next)).toEqual(before);
    // Saved the usual way, nothing is left to recover.
    await next.keyboard.press('S');
    await waitForContext(next, 'yn');
    await next.keyboard.press('y');
    const start = next.locator('.ra-start');
    await expect(start).toBeVisible({ timeout: 60_000 });
    await start.getByRole('button', { name: /Continue Keeper/ }).click();
    await played(next);
    expect(await place(next)).toEqual(before);
  });
}

test('NetHack: hidden and shown again, the game is as it was; left by the way out, it is kept', async ({
  page,
}) => {
  await newHero(page, 'Leaver');
  await searchTo(page, 4);
  await page.keyboard.press('i');
  await waitForContext(page, 'menu');
  await hide(page);
  await page.waitForTimeout(800);
  await hide(page, 'visible');
  expect((await nethack(page))!.context).toBe('menu');
  await page.keyboard.press('Escape');
  await waitForContext(page, 'map');
  const before = await place(page);

  // Leaving asks nothing: nothing is lost.
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/nethack$/, { timeout: 30_000 });
  await page.goto('?debug=1#/play/nethack');
  await page
    .locator('.ra-start')
    .getByRole('button', { name: /Continue Leaver/ })
    .click({ timeout: 120_000 });
  await played(page);
  expect(await place(page)).toEqual(before);
});

test('NetHack: a continued save is not lost when the page dies at once', async ({ page, context }) => {
  await newHero(page, 'Sudden');
  await searchTo(page, 3);
  const before = await place(page);
  await page.keyboard.press('S');
  await waitForContext(page, 'yn');
  await page.keyboard.press('y');
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  // NetHack deletes the save as it restores it; the page then goes without being hidden first.
  await page
    .locator('.ra-start')
    .getByRole('button', { name: /Continue Sudden/ })
    .click();
  await played(page);
  await page.waitForTimeout(500);
  const next = await comeBack(context, page, 'Sudden');
  await played(next);
  expect(await place(next)).toEqual(before);
});

test('NetHack: a kept game that cannot be opened is said to be so, and left as it is', async ({
  page,
  context,
}) => {
  await newHero(page, 'Broken');
  await searchTo(page, 3);
  await page.waitForTimeout(1000);
  await page.goto('about:blank');
  // Its files cut short, as by a full disk.
  const lab = await context.newPage();
  await lab.goto('?debug=1#/');
  const files = await lab.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('/locks');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction('FILE_DATA', 'readwrite').objectStore('FILE_DATA');
          let cut = 0;
          const each = store.openCursor();
          each.onsuccess = () => {
            const cursor = each.result;
            const file = cursor?.value as { contents?: Uint8Array } | undefined;
            if (cursor && file?.contents && /Broken\.\d+$/.test(String(cursor.key))) {
              cut++;
              cursor.update({ ...file, contents: file.contents.slice(0, file.contents.length >> 2) });
            }
            cursor?.continue();
          };
          store.transaction.oncomplete = () => {
            open.result.close();
            resolve(cut);
          };
        };
      }),
  );
  expect(files).toBeGreaterThan(0);
  const next = await comeBack(context, page, 'Broken');
  const start = next.locator('.ra-start');
  await expect(start.getByRole('status')).toContainText("Broken's game could not be opened", {
    timeout: 60_000,
  });
  await expect(start.getByRole('button', { name: /Continue Broken/ })).toBeVisible();
  // Another character can be played.
  await start.getByRole('button', { name: 'Random name' }).click();
  await start.getByRole('button', { name: 'Start' }).click();
  await waitForContext(next, 'yn');
});
