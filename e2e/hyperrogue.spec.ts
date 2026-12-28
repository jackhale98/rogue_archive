import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hyperContext, hyperDebug, openHyperRogue, turns, waitForContext } from './hyperrogue-helpers.ts';

test.describe.configure({ timeout: 300_000 });

const fixture = (name: string) =>
  fileURLToPath(new URL(`../games/hyperrogue/tests/fixtures/${name}`, import.meta.url));

/** The score file as this browser keeps it: its achievements, and the turns of each game in it. */
async function scoreFile(page: Page): Promise<{ achievements: number; games: number[] }> {
  const text = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('/hyperrogue');
        open.onerror = () => reject(new Error('no database'));
        open.onsuccess = () => {
          const get = open.result
            .transaction('FILE_DATA')
            .objectStore('FILE_DATA')
            .get('/hyperrogue/hyperrogue.log');
          get.onerror = () => reject(new Error('unreadable'));
          get.onsuccess = () => {
            open.result.close();
            const file = get.result as { contents: Uint8Array } | undefined;
            resolve(file ? new TextDecoder().decode(file.contents) : '');
          };
        };
      }),
  );
  return {
    achievements: text.match(/^ACHIEVEMENT /gm)?.length ?? 0,
    games: [...text.matchAll(/^Played on: .*\((\d+) turns\)$/gm)].map((match) => Number(match[1])),
  };
}

/** The phone's app switcher, as the page sees it. */
const setVisibility = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((visibility) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

/** Menu → Save files for desktop: imports score files, joined. */
async function importLog(page: Page, ...paths: string[]): Promise<void> {
  await page.getByRole('button', { name: 'Menu' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Save files for desktop…' }).click();
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'hyperrogue.log',
    mimeType: 'text/plain',
    buffer: Buffer.concat(paths.map((path) => readFileSync(path))),
  });
  await expect(dialog.getByText(/Import the save file/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog.getByText(/Imported 1 file/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Back to game' }).click();
}

test('HyperRogue: starts in the Icy Land, moves, quest screen, message log', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHyperRogue(page);
  const start = await hyperDebug(page);
  expect(start?.land).toBe('Icy Land');
  expect(start?.messages).toContain('Welcome to HyperRogue!');

  // vi keys move in a screen direction; some directions are blocked by ice walls.
  await page
    .locator('canvas.hr-canvas')
    .click({ position: { x: 5, y: 5 } })
    .catch(() => undefined);
  const before = await turns(page);
  for (const key of ['l', 'h', 'k', 'j', 'y', 'u', 'b', 'n']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
    if ((await turns(page)) > before) break;
  }
  expect(await turns(page)).toBeGreaterThan(before);

  // Esc opens the quest screen (a dialog); Esc again returns to the map.
  await page.keyboard.press('Escape');
  await waitForContext(page, 'dialog');
  await page.keyboard.press('Escape');
  await waitForContext(page, 'map');

  // The shell's message log reads the game's own log.
  await page.getByRole('button', { name: 'Message log' }).click();
  const log = page.getByRole('dialog', { name: 'Messages' });
  await expect(log).toContainText('Welcome to HyperRogue!');
  await log.getByRole('button', { name: 'Back to game' }).click();
  expect(errors).toEqual([]);
});

test('HyperRogue: a desktop score file imports and is kept across reloads', async ({ page }) => {
  await openHyperRogue(page);

  // A score file recorded by this port (a game with two Ice Diamonds; the
  // same format as desktop HyperRogue's hyperrogue.log).
  await importLog(page, fixture('hyperrogue.log'));

  // A fresh page reads it from IndexedDB; HyperRogue reads it at start-up
  // (its records, achievements and, with an Orb of Safety, a saved game) and
  // leaves it intact.
  await page.reload();
  await openHyperRogue(page);
  const log = await page.evaluate(async () => {
    const adapter = (
      window as unknown as {
        __rogueArchive: { adapter: { exportSaves(): Promise<{ path: string; bytes: Uint8Array }[]> } };
      }
    ).__rogueArchive.adapter;
    const file = (await adapter.exportSaves()).find((f) => f.path === 'hyperrogue.log');
    return file ? new TextDecoder().decode(file.bytes) : '';
  });
  expect(log).toContain('2x Ice Diamond');
  expect(log).toContain('HyperRogue: game statistics (version 13.1p)');
  expect(await hyperContext(page)).toBe('map');
});

test('HyperRogue: a game kept with an Orb of Safety goes on; going away and back loses no scores', async ({
  page,
}) => {
  await openHyperRogue(page);
  await page.keyboard.press('.');
  await expect.poll(() => turns(page), { timeout: 20_000 }).toBeGreaterThan(0);
  // Without the orb, leaving ends the game.
  await page.getByRole('link', { name: 'Back to library' }).click();
  const leave = page.getByRole('dialog', { name: /Leave/ });
  await expect(leave).toContainText('leaving ends this game');
  await leave.getByRole('button', { name: 'Keep playing' }).click();

  // An older game's score (54 turns), then one this port kept: 12 turns, the orb powered for 7 more.
  await importLog(page, fixture('hyperrogue.log'), fixture('orb-of-safety.log'));
  await page.reload();
  await openHyperRogue(page);
  await expect.poll(async () => (await hyperDebug(page))?.messages).toContain('Game loaded.');
  expect((await hyperDebug(page))?.state).toMatchObject({ turns: 12, keeps: true });

  // Each time the page goes to the background the game saves again, over its last save only.
  for (let i = 0; i < 3; i++) {
    await setVisibility(page, 'hidden');
    await expect.poll(() => scoreFile(page)).toEqual({ achievements: 1, games: [54, 12, 12] });
    await setVisibility(page, 'visible');
  }
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(leave).toContainText('leaving now keeps this game');
  await leave.getByRole('button', { name: 'Leave and keep this game' }).click();
  await page.waitForURL(/#\/games\/hyperrogue$/, { timeout: 30_000 });
  await openHyperRogue(page);
  await expect.poll(() => turns(page), { timeout: 20_000 }).toBe(12);
});
