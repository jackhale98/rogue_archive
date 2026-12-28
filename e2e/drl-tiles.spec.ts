import { expect, test, type Page } from '@playwright/test';
import {
  chooseDisplay,
  drl,
  newGame,
  openDrl,
  screenText,
  toMainMenu,
  waitForContext,
  waitForText,
} from './drl-helpers.ts';

/** DRL's mouse: a click where it draws a text. */
async function clickText(page: Page, text: string): Promise<void> {
  const at = await page.evaluate((text) => {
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
  await page.mouse.click(at!.x, at!.y);
}

// DRL's graphical mode (the Tiles display): WebGL 2 on the page. Headless
// Chromium draws it in software, slowly; the checks read DRL's text (its GL
// console's cells), not the picture.
test.describe('DRL, Tiles display', () => {
  test('choose Tiles, a new game, the inventory, Save & Quit, reload and continue, back to Text', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    await openDrl(page);
    await chooseDisplay(page, 'tiles');
    const canvas = page.locator('canvas.drl-canvas');
    await canvas.focus();
    const press = (key: string) => page.keyboard.press(key);
    // DRL's mouse: a click on an entry of its menus chooses it (here the challenge games).
    await toMainMenu(page, press);
    await waitForText(page, /New game/);
    await press('Enter');
    await waitForText(page, /Challenge game/);
    await clickText(page, 'Challenge game');
    await waitForText(page, /Angel Game/);
    await press('Escape');
    await waitForText(page, /New game/);
    await newGame(page, 'Sprites', press);

    const state = await drl(page);
    expect(state?.inGame).toBe(true);
    expect(state?.state?.name).toBe('Sprites');
    expect(state?.state?.health).toBe(100);
    expect(state?.views).toEqual(['tiles']);
    // DRL's window is the game's area, in canvas pixels; the canvas has a picture.
    const size = await page.evaluate(() =>
      (
        window as unknown as {
          __rogueArchive: { adapter: { debug: { tilesWindow(): { width: number; height: number } } } };
        }
      ).__rogueArchive.adapter.debug.tilesWindow(),
    );
    expect(size.width).toBeGreaterThanOrEqual(800);
    expect((await canvas.screenshot()).length).toBeGreaterThan(5000);

    // Walk (some directions are walls), DRL's inventory, back to the map.
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
      await press(key);
      await page.waitForTimeout(300);
    }
    // Keys reach DRL a frame or two later than in the console (held across its
    // frames): wait for each screen rather than pressing again.
    await waitForContext(page, 'map');
    await press('i');
    await waitForText(page, /Inventory/);
    await waitForContext(page, 'menu');
    await press('Escape');
    await waitForContext(page, 'map');
    await page.waitForTimeout(1000);
    await waitForContext(page, 'map');

    // DRL's game menu: Save & Quit (its last entry) ends at the main menu.
    await press('Escape');
    await waitForText(page, /Save & Quit/);
    // The menu fades in, taking no keys meanwhile: a click on the entry until it is taken.
    await expect(async () => {
      if (/Save & Quit/.test(await screenText(page))) await clickText(page, 'Save & Quit');
      await page.waitForTimeout(1500);
      expect(await screenText(page)).toMatch(/Continue game/);
    }).toPass({ timeout: 60_000 });
    await waitForText(page, /Continue game/, 60_000);
    await expect.poll(async () => (await drl(page))?.hasSave, { timeout: 15_000 }).toBe(true);

    // The save survives a reload, and DRL continues it in Tiles.
    await page.reload();
    await waitForText(page, /Press <Enter> to continue|Continue game/, 120_000);
    await page.locator('canvas.drl-canvas').focus();
    await toMainMenu(page, press);
    await waitForText(page, /Continue game/);
    await press('Enter');
    for (let i = 0; i < 8 && (await drl(page))?.context !== 'map'; i++) {
      await page.waitForTimeout(1000);
      if ((await drl(page))?.context !== 'map') await press('Escape');
    }
    await waitForContext(page, 'map');
    expect((await drl(page))?.state?.name).toBe('Sprites');

    // Back to Text: the console screen again, with the same DRL folder.
    await chooseDisplay(page, 'text');
    expect((await drl(page))?.views).not.toEqual(['tiles']);
  });
});
