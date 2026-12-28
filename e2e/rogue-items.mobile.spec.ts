import { expect, test, type Page } from '@playwright/test';
import { settle, startRogue, waitForContext } from './rogue-helpers.ts';

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });

interface ItemsDebug {
  rowText(y: number): string;
  cellToClient(x: number, y: number): { x: number; y: number } | null;
  screen: { kind: string; pack?: { key: string; name: string; type: string; count: number }[] } | null;
}

/** The pack as Rogue describes it at the last command. */
const pack = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __rogueArchive: { adapter: { debug: ItemsDebug } } }).__rogueArchive.adapter
        .debug.screen?.pack ?? [],
  );

const item = async (page: Page, name: string) =>
  (await pack(page)).find((entry) => entry.name.includes(name));

const dialog = (page: Page) => page.locator('dialog.game-sheet[open]');
const dock = (page: Page) => page.getByRole('group', { name: 'Actions' });
const pad = (page: Page) => page.getByRole('group', { name: 'Movement' });

async function openPack(page: Page) {
  await settle(page);
  await dock(page)
    .getByRole('button', { name: /^(Pack|Eat)/ })
    .tap();
  await expect(dialog(page)).toContainText('Pack');
}

test("Rogue phone: the pack as a dialog; an item's actions answer the game's questions", async ({ page }) => {
  await startRogue(page, 'Pockets');
  await openPack(page);
  await expect(dialog(page).getByRole('button', { name: /ring mail/ })).toContainText('being worn');

  // Arrows: throw one. Rogue asks which way (the pad answers), then what (answered already).
  const before = (await item(page, 'arrows'))!;
  await dialog(page)
    .getByRole('button', { name: /arrows/ })
    .tap();
  await dialog(page)
    .getByRole('button', { name: /^Throw/ })
    .tap();
  await waitForContext(page, 'direction');
  await pad(page)
    .getByRole('button', { name: /Move up/ })
    .first()
    .tap();
  await settle(page);
  expect((await item(page, 'arrow'))?.count).toBe(before.count - 1);

  // Back to the pack from an item, then closed.
  await openPack(page);
  await dialog(page).getByRole('button', { name: /mace/ }).tap();
  await expect(dialog(page).getByRole('button', { name: /^Wield/ })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Back to the pack' }).tap();
  await dialog(page).getByRole('button', { name: 'Close' }).tap();
  await expect(dialog(page)).toHaveCount(0);
  await waitForContext(page, 'map');

  // Food: Eat leads, and eating needs no further taps.
  await openPack(page);
  await dialog(page).getByRole('button', { name: /food/ }).tap();
  await dialog(page).getByRole('button', { name: /^Eat/ }).tap();
  await settle(page);
  expect(await item(page, 'food')).toBeUndefined();
});

test('Rogue phone: questions, options, discoveries and help as dialogs', async ({ page }) => {
  await startRogue(page, 'Dialogs');
  const more = async (command: RegExp) => {
    await settle(page);
    await page.waitForTimeout(250);
    await dock(page).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog').getByRole('button', { name: command }).tap();
  };

  // Wield: the weapons, what is in hand not offered again.
  await more(/^Wield/);
  await expect(dialog(page)).toContainText('Wield what?');
  await expect(dialog(page).getByRole('button', { name: /mace/ })).toBeDisabled();
  await dialog(page).getByRole('button', { name: /bow/ }).tap();
  await settle(page);
  expect((await pack(page)).find((entry) => entry.name.includes('bow'))).toMatchObject({ used: 'weapon' });

  // Nothing to read: said, not asked.
  await more(/^Read a scroll/);
  await expect(dialog(page)).toContainText('You have nothing to read.');
  await dialog(page).getByRole('button', { name: 'Close' }).tap();

  // Naming a thing: the item, then typed text.
  await more(/^Call/);
  await dialog(page).getByRole('button', { name: /bow/ }).tap();
  await dialog(page).getByLabel('What do you want to call it?').fill('twang');
  await dialog(page)
    .getByRole('button', { name: /^Name it/ })
    .tap();
  await settle(page);
  expect((await item(page, 'bow'))?.name).toContain('called twang');

  // Options: all at once, instead of one line at a time.
  await more(/^Options/);
  await dialog(page)
    .getByRole('button', { name: /Follow turnings/ })
    .tap();
  await expect(dialog(page).getByRole('button', { name: /Follow turnings/ })).toContainText('On');
  await dialog(page)
    .getByRole('button', { name: /^Fruit/ })
    .tap();
  await dialog(page).getByLabel('Fruit').fill('fig');
  await dialog(page).getByRole('button', { name: /^Set/ }).tap();
  await dialog(page).getByRole('button', { name: /^Done/ }).tap();
  await expect(dialog(page)).toHaveCount(0);
  await more(/^Options/);
  await expect(dialog(page).getByRole('button', { name: /Follow turnings/ })).toContainText('On');
  await expect(dialog(page).getByRole('button', { name: /^Fruit/ })).toContainText('fig');
  await expect(dialog(page).getByRole('button', { name: /Terse/ })).toContainText('Off');
  await dialog(page).getByRole('button', { name: 'Cancel' }).tap();

  await more(/^What you have discovered/);
  await expect(dialog(page)).toContainText("You haven't discovered anything yet.");
  await dialog(page).getByRole('button', { name: 'Close' }).tap();

  // Look: what is on the map, by name.
  await settle(page);
  await dock(page).getByRole('button', { name: /^Look/ }).tap();
  await expect(dialog(page)).toContainText('On the map');
  await expect(dialog(page)).toContainText('You');
  await dialog(page).getByRole('button', { name: 'Close' }).tap();

  // Help: Rogue's commands, and a tap uses one.
  await more(/^Help/);
  await dialog(page)
    .getByRole('button', { name: /Print version number/ })
    .tap();
  await expect(page.locator('.rogue-band')).toContainText('ersion 5.4.4');
});

test('Rogue phone: with Menus as the game draws them, the dock answers every question', async ({ page }) => {
  await startRogue(page, 'Drawn');
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByLabel('Menus').selectOption('never');
  await page.keyboard.press('Escape');
  const button = (name: RegExp) => dock(page).getByRole('button', { name });
  const command = async (key: string, context: string) => {
    await settle(page);
    await page.keyboard.press(key);
    await waitForContext(page, context);
  };

  // The list Rogue draws, lifted over the map: a tapped line offers what can be done with it.
  await command('i', 'menu');
  const food = () =>
    page.evaluate(() => {
      const d = (window as unknown as { __rogueArchive: { adapter: { debug: ItemsDebug } } }).__rogueArchive
        .adapter.debug;
      for (let y = 0; y < 24; y++) if (/[a-z]\) Some food/.test(d.rowText(y))) return d.cellToClient(3, y);
      return null;
    });
  // (The list moves as the dock takes its place under it.)
  let at = await food();
  await expect
    .poll(async () => {
      const before = at;
      at = await food();
      return at !== null && at.x === before?.x && at.y === before.y;
    })
    .toBe(true);
  await page.touchscreen.tap(at!.x, at!.y);
  await expect(button(/^Eat a\)/)).toHaveClass(/dock-button--primary/);
  await button(/^Close/).tap();

  // Options one line at a time, with a way through and a way out.
  await command('o', 'options');
  await button(/^True/).tap();
  for (let i = 0; i < 6; i++) await button(/^Next/).tap();
  await waitForContext(page, 'text');
  await button(/^(OK|Enter)/).tap();
  await button(/^Cancel/).tap();
  await waitForContext(page, 'menu');
  await button(/^Close/).tap();

  await command('D', 'discoveries');
  await button(/^Potions/).tap();
  await settle(page);
  await command('?', 'help');
  await button(/^All commands/).tap();
  await waitForContext(page, 'menu');
  await button(/^Close/).tap();
  await command('e', 'item');
  await button(/food/).tap();
  await settle(page);
});
