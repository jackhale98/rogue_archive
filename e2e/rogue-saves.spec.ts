import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { settle, startRogue, waitForContext } from './rogue-helpers.ts';

test.describe.configure({ timeout: 180_000 });

interface Situation {
  level: number;
  heroX: number;
  heroY: number;
  hp: number;
  gold: number;
  pack: string[];
}

interface Hooks {
  adapter: {
    setVisible(visible: boolean): void;
    persist(): Promise<void>;
    debug: {
      saves: string[];
      state: Omit<Situation, 'pack'> | null;
      screen: { kind: string; pack?: { key: string; name: string }[] } | null;
    };
  };
}

const hooks = <T>(page: Page, read: (hooks: Hooks) => T) =>
  page.evaluate(`(${read.toString()})(window.__rogueArchive)`) as Promise<T extends Promise<infer U> ? U : T>;

/** Where the hero is, how he is and what he carries. */
const situation = (page: Page) =>
  hooks(page, ({ adapter }) => {
    const { level, heroX, heroY, hp, gold } = adapter.debug.state!;
    const pack = (adapter.debug.screen?.pack ?? []).map((item) => `${item.key}) ${item.name}`);
    return { level, heroX, heroY, hp, gold, pack };
  });

/** The files in Rogue's home directory, as stored. */
const storedFiles = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('/rogue');
        open.onerror = () => reject(new Error('no storage'));
        open.onsuccess = () => {
          const keys = open.result.transaction('FILE_DATA').objectStore('FILE_DATA').getAllKeys();
          keys.onsuccess = () => {
            open.result.close();
            resolve(keys.result.map((key) => String(key).replace('/rogue/', '')));
          };
        };
      }),
  );

/** A few steps, so there is something to lose. */
async function walk(page: Page): Promise<void> {
  for (const key of ['s', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 's']) {
    await settle(page);
    await page.keyboard.press(key);
  }
  await settle(page);
}

/** The browser drops the tab: no unload handlers, nothing written after this. */
async function reopen(context: BrowserContext, page: Page): Promise<Page> {
  await page.close({ runBeforeUnload: false });
  const next = await context.newPage();
  await next.goto('?debug=1#/play/rogue');
  await expect(next.locator('.ra-start')).toBeVisible({ timeout: 120_000 });
  return next;
}

async function continueGame(page: Page, name: string): Promise<void> {
  await page
    .locator('.ra-start')
    .getByRole('button', { name: new RegExp(`Continue ${name}`) })
    .click();
  await waitForContext(page, 'map', 30_000);
}

test('Rogue: the page is hidden and dropped; the game goes on where it was', async ({ page, context }) => {
  await startRogue(page, 'Hangup');
  await page.locator('canvas').first().click();
  await walk(page);
  const before = await situation(page);
  // What the page does when it is hidden (a phone switching apps).
  await hooks(page, ({ adapter }) => adapter.setVisible(false));
  await expect.poll(() => storedFiles(page)).toContain('Hangup.save.auto');
  await hooks(page, ({ adapter }) => adapter.persist());

  // Coming back, nothing has changed.
  await hooks(page, ({ adapter }) => adapter.setVisible(true));
  expect(await situation(page)).toEqual(before);

  let next = await reopen(context, page);
  await continueGame(next, 'Hangup');
  expect(await situation(next)).toEqual(before);
  // A saved game is used up when it is continued; the game in progress is kept again at once.
  await expect.poll(() => storedFiles(next)).toContain('Hangup.save.auto');
  expect(await storedFiles(next)).not.toContain('Hangup.save');

  // Hidden at a question: the game as it was at the last command.
  await next.keyboard.press('q');
  await waitForContext(next, 'item');
  await hooks(next, ({ adapter }) => adapter.persist());
  next = await reopen(context, next);
  await continueGame(next, 'Hangup');
  expect(await situation(next)).toEqual(before);
});

test('Rogue: a tab that vanishes without a word loses only the last moments', async ({ page, context }) => {
  await startRogue(page, 'Vanish');
  await page.locator('canvas').first().click();
  await walk(page);
  const before = await situation(page);
  // Two seconds without a key: the game is written while it waits.
  await page.waitForTimeout(2500);
  const next = await reopen(context, page);
  await continueGame(next, 'Vanish');
  expect(await situation(next)).toEqual(before);
});

test('Rogue: saving with S leaves one save, and a game that is over leaves none', async ({
  page,
  context,
}) => {
  await startRogue(page, 'Ended');
  await page.locator('canvas').first().click();
  await walk(page);
  await hooks(page, ({ adapter }) => adapter.persist());
  // S asks only its own question, not whether to overwrite the kept copy.
  await page.keyboard.press('Shift+S');
  await waitForContext(page, 'yesno');
  await page.keyboard.press('y');
  const start = page.locator('.ra-start');
  await expect(start).toContainText('Game saved', { timeout: 30_000 });
  expect((await storedFiles(page)).filter((file) => file.startsWith('Ended'))).toEqual(['Ended.save']);

  await continueGame(page, 'Ended');
  await hooks(page, ({ adapter }) => adapter.persist());
  await settle(page);
  await page.keyboard.press('Shift+Q');
  await waitForContext(page, 'yesno');
  await page.keyboard.press('y');
  await waitForContext(page, 'enter');
  // From here on there is nothing to come back to, even if the page goes now.
  await hooks(page, ({ adapter }) => adapter.persist());
  await expect
    .poll(async () => (await storedFiles(page)).filter((file) => file.startsWith('Ended')))
    .toEqual([]);
  const next = await reopen(context, page);
  await expect(next.locator('.ra-start').getByRole('button', { name: /Continue/ })).toHaveCount(0);
});
