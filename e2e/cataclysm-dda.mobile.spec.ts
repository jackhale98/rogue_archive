import { expect, test, type Page } from '@playwright/test';
import { cddaDebug, openCataclysm, waitForContext, waitForInputContext } from './cataclysm-dda-helpers.ts';
import { engineMemories } from './memory.ts';

test.describe.configure({ timeout: 900_000 });

const dock = (page: Page) => page.getByRole('group', { name: 'Actions' });
const sheet = (page: Page) => page.getByRole('dialog');

/** New Game → its Play Now! entry, by touch, answering whatever is asked on the way. */
async function playNowByTouch(page: Page): Promise<void> {
  await dock(page)
    .getByRole('button', { name: /^New Game/ })
    .tap();
  await sheet(page)
    .getByRole('button', { name: /^Play Now! \(Default Scenario\)/ })
    .tap();
  await expect
    .poll(
      async () => {
        const d = await cddaDebug(page);
        if (d?.context === 'map') return 'map';
        // The game's report of an error in itself (one game in a hundred or so): its text is worth
        // knowing, and Continue goes on.
        if (d?.context === 'key') console.log(`Cataclysm: DDA asks for a key:\n${d.screen.trim()}`);
        const answer = sheet(page)
          .getByRole('button', { name: /^(Yes|Continue|OK)\b/ })
          .first();
        if (d?.waiting && (await answer.isVisible().catch(() => false))) await answer.tap();
        return d?.inputContext ?? null;
      },
      { timeout: 600_000, intervals: [2_000], message: 'waiting for the map after Play Now! by touch' },
    )
    .toBe('map');
}

/** Whether the game has turns it has not saved (upstream sets this after each turn). */
const unsaved = (page: Page) =>
  page.evaluate(() => !!(window as unknown as { game_unsaved?: boolean }).game_unsaved);

const player = async (page: Page) => {
  const { name, absX, absY, absZ } = (await cddaDebug(page))!.player!;
  return { name, absX, absY, absZ };
};

test('Cataclysm: DDA phone: a game by touch, from the game’s own menus', async ({ page }) => {
  await openCataclysm(page);
  // The main menu's tabs as buttons; without a saved game, New Game leads.
  for (const name of [/^World/, /^Settings/, /^Help/, /^Credits/, /^New Game/])
    await expect(dock(page).getByRole('button', { name })).toBeVisible();
  await expect(dock(page).getByRole('button', { name: /^Load/ })).toHaveCount(0);
  await playNowByTouch(page);

  for (const name of [/^Inventory/, /^Look/, /^Actions/, /^More/])
    await expect(dock(page).getByRole('button', { name })).toBeVisible();
  // The status, over the map; pressing it shows the game's own sidebar.
  const status = page.getByRole('button', { name: /^Status: / });
  await expect(status).toContainText('Wield');
  await status.tap();
  await expect(status).toContainText('Back to the map');
  await status.tap();

  // The inventory is a sheet; an item's own menu is another; Back leaves each.
  await dock(page)
    .getByRole('button', { name: /^Inventory/ })
    .tap();
  await expect(sheet(page)).toContainText('Items worn');
  await sheet(page).getByRole('listitem').getByRole('button').first().tap();
  await waitForInputContext(page, 'UILIST');
  await expect(sheet(page).getByRole('button', { name: /wield/i })).toBeVisible();
  await sheet(page).getByRole('button', { name: /^Back/ }).tap();
  await waitForInputContext(page, 'INVENTORY');
  await sheet(page).getByRole('button', { name: /^Back/ }).tap();
  await waitForContext(page, 'map');
  await expect(sheet(page)).toHaveCount(0);

  // Looking describes what is under the cursor, over the map.
  await dock(page).getByRole('button', { name: /^Look/ }).tap();
  await waitForInputContext(page, 'LOOK');
  await expect(page.locator('.cdda-messages')).toContainText('Concealment');
  await dock(page).getByRole('button', { name: /^Back/ }).tap();
  await waitForContext(page, 'map');

  // The pad walks (or waits, where all sides are blocked, with its centre).
  const pad = page.getByRole('group', { name: 'Movement' });
  await pad.getByRole('button', { name: /^Pause/ }).tap();
  await expect.poll(() => unsaved(page)).toBe(true);

  // Hidden (another app, another tab), the game saves by itself.
  const setHidden = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (value ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  await expect.poll(() => unsaved(page), { timeout: 30_000 }).toBe(false);
  await setHidden(false);
  await waitForContext(page, 'map');

  // Save and leave from the shell, then continue from the main menu.
  await pad.getByRole('button', { name: /^Pause/ }).tap();
  await expect.poll(() => unsaved(page)).toBe(true);
  const before = await player(page);
  await page.getByRole('link', { name: 'Back to library' }).tap();
  await sheet(page).getByRole('button', { name: 'Save and leave' }).tap();
  await expect(page).toHaveURL(/#\/(games\/cataclysm-dda)?$/, { timeout: 60_000 });
  // Nothing of the game stays: a phone has no room for a second one.
  await expect.poll(() => engineMemories(page), { timeout: 30_000 }).toEqual([]);

  await openCataclysm(page);
  await dock(page).getByRole('button', { name: /^Load/ }).tap();
  // The world has one character: the game still asks which.
  await sheet(page)
    .getByRole('button', { name: new RegExp(before.name) })
    .tap();
  await waitForContext(page, 'map', 300_000);
  expect(await player(page)).toEqual(before);
});

test('Cataclysm: DDA phone: the Display setting plays in text (less memory)', async ({ page }) => {
  // The game's menu (the gear) holds its settings; Display applies the next time the game starts.
  await openCataclysm(page);
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByRole('dialog').getByLabel('Display').selectOption('text');
  // Settings are stored in IndexedDB: let the write land before the game starts again.
  await page.waitForTimeout(500);
  await page.reload();
  await openCataclysm(page);
  await playNowByTouch(page);
  // In text mode the map is drawn as characters (curses text): the player is an @.
  await expect.poll(async () => (await cddaDebug(page))?.screen ?? '').toContain('@');

  // A character who has not moved yet is kept too.
  const { name } = await player(page);
  await page.getByRole('link', { name: 'Back to library' }).tap();
  await sheet(page).getByRole('button', { name: 'Save and leave' }).tap();
  await expect(page).toHaveURL(/#\/(games\/cataclysm-dda)?$/, { timeout: 60_000 });
  await openCataclysm(page);
  await dock(page).getByRole('button', { name: /^Load/ }).tap();
  await expect(sheet(page).getByRole('button', { name: new RegExp(name) })).toBeVisible();
});

test('Cataclysm: DDA phone: the game’s report of an error can be read, continued and silenced', async ({
  page,
}) => {
  // The game reads its pickup rules at start: a damaged file is an error it reports, with Space or I to go on.
  await openCataclysm(page);
  const damage = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          __rogueArchive: {
            adapter: {
              importSaves(files: { path: string; bytes: Uint8Array; modifiedAt: number }[]): Promise<void>;
            };
          };
        }
      ).__rogueArchive.adapter.importSaves(
        ['auto_pickup.json', 'safemode.json'].map((name) => ({
          path: `config/${name}`,
          bytes: new TextEncoder().encode('{ damaged'),
          modifiedAt: 0,
        })),
      ),
    );
  await damage();
  await page.reload();
  await page.goto('?debug=1#/play/cataclysm-dda');
  const report = page.getByRole('dialog', { name: 'Cataclysm reports an error' });
  await expect(report).toContainText('auto_pickup.json', { timeout: 240_000 });
  await expect(report.getByRole('button', { name: /^Don't show this one again/ })).toBeVisible();
  await report.getByRole('button', { name: /^Continue/ }).tap();
  await expect(report).toContainText('safemode.json', { timeout: 30_000 });
  await report.getByRole('button', { name: /^Don't show this one again/ }).tap();
  await waitForContext(page, 'title', 240_000);
  await expect(report).toHaveCount(0);

  // As the game draws it: the same two answers in the dock.
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: /^Menus/ })
    .selectOption({ label: 'As the game draws them' });
  await page.waitForTimeout(500);
  await damage();
  await page.reload();
  await page.goto('?debug=1#/play/cataclysm-dda');
  await waitForContext(page, 'key', 240_000);
  await expect(dock(page).getByRole('button', { name: /^Don't show again/ })).toBeVisible();
  await dock(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  await expect.poll(async () => (await cddaDebug(page))?.screen ?? '').toContain('safemode.json');
  await dock(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  await waitForContext(page, 'title', 240_000);
});
