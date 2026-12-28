import { expect, test, type Page } from '@playwright/test';
import {
  chooseDisplay,
  continueByTaps,
  drl,
  hide,
  moment,
  newGameByTaps,
  openDrl,
  readOn,
  sheet,
  sheetTitle,
  startByTaps,
  tapSheet,
  waitForContext,
  waitForSheet,
  waitForText,
} from './drl-helpers.ts';
import { expectNoEngineLeft, noteEngines } from './memory.ts';

test.describe.configure({ timeout: 240_000 });
// A tap that cannot happen fails at that step instead of at the test timeout.
test.use({ actionTimeout: 15_000 });

const dockOf = (page: Page) => page.getByRole('group', { name: 'Actions' });
const padOf = (page: Page) => page.getByRole('group', { name: 'Movement' });
const tapDock = (page: Page, name: RegExp) => dockOf(page).getByRole('button', { name }).first().tap();

/** Four steps, walls permitting; back between turns. */
async function walk(page: Page): Promise<void> {
  for (const name of [/^Move right \(/, /^Move down \(/, /^Move left \(/, /^Move up \(/]) {
    await padOf(page).getByRole('button', { name }).first().tap();
    await page.waitForTimeout(250);
  }
  await waitForContext(page, 'map');
}

/** DRL's game menu, from the dock's More (the command palette). */
async function openGameMenu(page: Page): Promise<void> {
  await tapDock(page, /^More/);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Game menu/ })
    .first()
    .tap();
  await waitForSheet(page, /^Game menu$/);
}

/** Where DRL draws a text on the page, or null. */
const textAt = (page: Page, text: string) =>
  page.evaluate((text) => {
    const d = (
      window as unknown as {
        __rogueArchive: {
          adapter: {
            debug: {
              screenText(): string;
              cellToClient(x: number, y: number): { x: number; y: number } | null;
            };
          };
        };
      }
    ).__rogueArchive.adapter.debug;
    const rows = d.screenText().split('\n');
    const y = rows.findIndex((row) => row.includes(text));
    return y < 0 ? null : d.cellToClient(rows[y]!.indexOf(text) + 2, y);
  }, text);

async function tapText(page: Page, text: string): Promise<void> {
  await waitForText(page, new RegExp(text));
  const at = await textAt(page, text);
  await page.touchscreen.tap(at!.x, at!.y);
}

/** The Menus setting, through the shell's menu. */
async function chooseMenus(page: Page, value: 'auto' | 'never'): Promise<void> {
  await page.getByRole('button', { name: 'Menu', exact: true }).last().tap();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: /^Menus/ }).selectOption(value);
  await dialog.getByRole('button', { name: 'Back to game' }).tap();
}

test('DRL phone: a game started by taps, status band, pad, dock, items and quick slots, Save & Quit by taps', async ({
  page,
}) => {
  await newGameByTaps(page, 'Thumbs');

  // The status band from DRL's HUD; the map zoomed around the player.
  const band = page.locator('.drl-band');
  await expect(band).toContainText('100%');
  await expect(band).toContainText('pistol');
  await expect(band).toContainText('Phobos Base Entry');
  expect((await drl(page))?.views).toEqual(['map']);
  const dock = dockOf(page);
  // Nobody in view and the pistol loaded: Run leads, nothing to reload.
  await expect(dock.getByRole('button').first()).toHaveAccessibleName(/^Run/);
  for (const name of [/^Fire/, /^Items/, /^Look/, /^More/])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  await expect(dock.getByRole('button', { name: /^Reload/ })).toHaveCount(0);
  await expect(dock.getByRole('button', { name: /^Quick/ })).toHaveCount(0);
  await walk(page);

  // The items as a list; an item's own card, with what DRL does with it; a quick slot.
  await tapDock(page, /^Items/);
  await tapSheet(page, /^Inventory$/, /^small med-pack/);
  await waitForSheet(page, /^small med-pack$/);
  for (const name of [/^Use/, /^Drop/, /^Quick slot/, /^Back/])
    await expect(sheet(page).getByRole('button', { name })).toBeVisible();
  await sheet(page)
    .getByRole('button', { name: /^Quick slot/ })
    .tap();
  await tapSheet(page, /^Quick slot$/, /^\(empty\)/);
  await waitForSheet(page, /^Inventory$/);
  // DRL's other screens of the player, from its buttons.
  for (const panel of ['Equipment', 'Character', 'Traits']) {
    await sheet(page)
      .getByRole('button', { name: new RegExp(`^${panel}`) })
      .last()
      .tap();
    await waitForSheet(page, new RegExp(`^${panel}`));
  }
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).tap();
  await waitForContext(page, 'map');
  await expect(sheet(page)).toHaveCount(0);

  // The slot is one tap away now.
  await tapDock(page, /^Quick/);
  await tapSheet(page, /^Quick slots$/, /small med-pack/);
  await waitForText(page, /You use a small med-pack/);
  await waitForContext(page, 'map');

  // Looking around is not aiming: no Fire.
  await tapDock(page, /^Look/);
  await waitForContext(page, 'look');
  await expect(dock.getByRole('button', { name: /^Fire/ })).toHaveCount(0);
  await tapDock(page, /^Done/);
  await waitForContext(page, 'map');

  // DRL's game menu: Save & Quit ends at the main menu, with the game to continue.
  await openGameMenu(page);
  await sheet(page)
    .getByRole('button', { name: /^Save & Quit/ })
    .tap();
  await waitForSheet(page, /^DRL$/, 30_000);
  await expect(sheet(page).getByRole('button', { name: /^Continue game/ })).toBeVisible();
  await expect.poll(async () => (await drl(page))?.hasSave, { timeout: 15_000 }).toBe(true);
  await tapSheet(page, /^DRL$/, /^Continue game/);
  await waitForContext(page, 'map');
  expect((await drl(page))?.state?.name).toBe('Thumbs');
});

test('DRL phone: Save and leave from a full screen; a page closed in the background; an abandoned run', async ({
  page,
  context,
}) => {
  await newGameByTaps(page, 'Keeper');
  await walk(page);

  // Leaving with DRL's inventory open, drawn by DRL: the same question, and the game is saved.
  await chooseMenus(page, 'never');
  await tapDock(page, /^Items/);
  await waitForContext(page, 'menu');
  await page.getByRole('link', { name: 'Back to library' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Save and leave' }).tap();
  await expect(page).toHaveURL(/#\/games\/drl$/, { timeout: 30_000 });
  await openDrl(page);
  await chooseMenus(page, 'auto');
  await continueByTaps(page);
  await walk(page);

  // To another app and back: the game goes on where it was, in its list too.
  await tapDock(page, /^Items/);
  await waitForSheet(page, /^Inventory$/);
  await hide(page, true);
  await page.waitForTimeout(1000);
  await hide(page, false);
  await waitForSheet(page, /^Inventory$/);
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).tap();
  await walk(page);
  const before = await moment(page);

  // The browser closes the page behind the other app: the game is where it was.
  await hide(page, true);
  await page.waitForTimeout(1500);
  await page.close({ runBeforeUnload: false });
  const again = await context.newPage();
  again.setDefaultTimeout(15_000);
  await openDrl(again);
  await continueByTaps(again);
  expect(await moment(again)).toEqual(before);

  // A run that ends takes that save with it: DRL's question, then its main menu.
  await openGameMenu(again);
  await sheet(again)
    .getByRole('button', { name: /^Abandon run/ })
    .tap();
  await tapSheet(again, /^Abandon this run\?$/, /^Abandon run/);
  await waitForSheet(again, /^DRL$/);
  await expect(sheet(again).getByRole('button', { name: /^New game/ })).toBeVisible();
  await again.waitForTimeout(500);
  await again.reload();
  await readOn(again, async () => (await sheetTitle(again)) === 'DRL');
  await waitForSheet(again, /^DRL$/);
  await expect(sheet(again).getByRole('button', { name: /^Continue game/ })).toHaveCount(0);
});

test('DRL phone, menus as the game draws them: taps on its entries, its texts and its game menu', async ({
  page,
}) => {
  await newGameByTaps(page, 'Drawn');
  await chooseMenus(page, 'never');
  const pad = padOf(page);

  // The inventory fits the screen; a tap uses the entry, the pad moves through them.
  await tapDock(page, /^Items/);
  await waitForContext(page, 'menu');
  expect((await drl(page))?.views).toEqual(['screen']);
  await expect(pad.getByRole('button', { name: /^OK/ })).toBeVisible();
  await tapText(page, 'small med-pack');
  await waitForText(page, /You use a small med-pack/);
  await waitForContext(page, 'map');

  // DRL's game menu is lifted over the map; a tap opens the messages, another key closes them.
  await tapDock(page, /^More/);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Game menu/ })
    .first()
    .tap();
  await waitForContext(page, 'menu');
  expect((await drl(page))?.views).toEqual(['map', 'sheet']);
  await tapText(page, 'Message history');
  await waitForText(page, /Past messages/);
  await waitForContext(page, 'read');
  await tapDock(page, /^Close/);
  await waitForContext(page, 'map');
});

test('DRL phone, Tiles display: a game by taps, taps on its own menus, band, pad, dock, leaving, back to Text', async ({
  page,
}) => {
  test.setTimeout(360_000);
  await noteEngines(page);
  await openDrl(page);
  await chooseDisplay(page, 'tiles', true);
  const dock = dockOf(page);

  // DRL's own menus take its mouse: a tap on an entry chooses it (the challenge games), Back returns.
  await readOn(page, async () => (await drl(page))?.context === 'title');
  await chooseMenus(page, 'never');
  await tapDock(page, /^Select/);
  await waitForText(page, /Regular game/);
  // A page of DRL's own is shown whole, above the dock.
  const area = await page.locator('canvas.drl-canvas').boundingBox();
  const button = await dock.getByRole('button').first().boundingBox();
  expect(area!.y + area!.height).toBeLessThanOrEqual(button!.y + 1);
  await tapText(page, 'Challenge game');
  await waitForText(page, /Angel Game/);
  await tapDock(page, /^Back/);
  await waitForText(page, /New game/);
  await chooseMenus(page, 'auto');
  await startByTaps(page, 'Pixels');

  // DRL's own picture fills the screen; the status band reads its HUD.
  expect((await drl(page))?.views).toEqual(['tiles']);
  const band = page.locator('.drl-band');
  await expect(band).toContainText('100%');
  await expect(band).toContainText('pistol');
  for (const name of [/^Fire/, /^Items/, /^More/])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  await walk(page);
  await tapDock(page, /^Items/);
  await waitForSheet(page, /^Inventory$/);
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).tap();
  await waitForContext(page, 'map');

  // Save & Quit, from DRL's game menu, and Continue game.
  await openGameMenu(page);
  await sheet(page)
    .getByRole('button', { name: /^Save & Quit/ })
    .tap();
  await waitForSheet(page, /^DRL$/, 60_000);
  await expect.poll(async () => (await drl(page))?.hasSave, { timeout: 15_000 }).toBe(true);
  await tapSheet(page, /^DRL$/, /^Continue game/);
  await waitForContext(page, 'map');
  expect((await drl(page))?.state?.name).toBe('Pixels');

  // The shell's Save and leave, which asks DRL for the same.
  await page.getByRole('link', { name: 'Back to library' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Save and leave' }).tap();
  await expect(page).toHaveURL(/#\/games\/drl$/, { timeout: 60_000 });
  // Nothing of the page's own keeps the engine that was left, and its memory.
  await page.evaluate(() => {
    (window as unknown as { __rogueArchive?: unknown }).__rogueArchive = undefined;
  });
  await expectNoEngineLeft(page);
  await openDrl(page);
  await readOn(page, async () => (await sheetTitle(page)) === 'DRL');
  await expect(sheet(page).getByRole('button', { name: /^Continue game/ })).toBeVisible();

  // Back to Text.
  await chooseDisplay(page, 'text', true);
  expect((await drl(page))?.views).not.toEqual(['tiles']);
});
