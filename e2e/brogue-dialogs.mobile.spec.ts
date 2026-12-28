/**
 * Brogue's menus, questions and pages as dialogs, which phones show by default: made
 * from what the engine itself says it is asking (port/rogue-archive-screens.c).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { gameContext, openBrogue, player, waitForScreenText, waitInGame } from './helpers.ts';

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });

const RECORDINGS = join(import.meta.dirname, '../games/brogue-ce/tests/recordings');

interface Hook {
  __rogueArchive: {
    adapter: {
      importSaves(files: { path: string; bytes: Uint8Array; modifiedAt: number }[]): Promise<void>;
      sendInput(input: object): void;
      exitWith(option: string): Promise<void>;
      persist(): Promise<void>;
    };
  };
}

const dialog = (page: Page) => page.locator('dialog.game-sheet[open]');
const title = (page: Page) => page.locator('.brogue-title');
const dock = (page: Page) => page.getByRole('group', { name: 'Actions' });
const context = (page: Page, is: string) =>
  expect.poll(() => gameContext(page), { timeout: 30_000 }).toBe(is);

/** Taps a button of the open dialog. */
const answer = (page: Page, name: string | RegExp) =>
  dialog(page).getByRole('button', { name }).first().tap();

async function newGame(page: Page) {
  await openBrogue(page);
  await title(page).getByRole('button', { name: 'New game', exact: true }).tap();
  await waitInGame(page);
}

/** Puts a save among the player's and goes on with it: the newest game leads on the title screen. */
async function continueFixture(page: Page, file: string) {
  const bytes = [...readFileSync(join(RECORDINGS, file))];
  await openBrogue(page);
  await page.evaluate(
    (content) =>
      (window as unknown as Hook).__rogueArchive.adapter.importSaves([
        { path: 'Fixture.broguesave', bytes: new Uint8Array(content), modifiedAt: Date.now() },
      ]),
    bytes,
  );
  await title(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  await waitInGame(page);
}

const saveAndLeave = (page: Page) =>
  page.evaluate(() => (window as unknown as Hook).__rogueArchive.adapter.exitWith('save'));

test('Brogue phone: the pack, an item and its actions, and a question', async ({ page }) => {
  await newGame(page);
  await dock(page).getByRole('button', { name: 'Pack (i)' }).tap();
  await expect(dialog(page)).toContainText('Room for');
  await expect(dialog(page).getByRole('button', { name: /dagger/i })).toContainText('in hand');
  // The food: what it is, and what can be done with it, Eat first.
  await answer(page, /food/i);
  await expect(dialog(page)).toContainText('A ration of food');
  await expect(dialog(page).getByRole('button', { name: /^(Eat|Throw|Drop|Back)/ })).toHaveCount(4);
  await answer(page, /^Eat/);
  // A new character is far from hungry, so Brogue asks first.
  await expect(dialog(page)).toContainText("You're not hungry enough");
  await answer(page, 'Keep it');
  await context(page, 'map');
  await expect(dialog(page)).toHaveCount(0);
});

test('Brogue phone: throwing asks for an item, darts first; looking at one does not use it', async ({
  page,
}) => {
  await newGame(page);
  await page.keyboard.press('t');
  await expect(dialog(page)).toContainText('Throw what?');
  await expect(dialog(page)).toContainText('For throwing');
  // "Look at an item" is Brogue's Shift and the letter.
  await answer(page, 'Look at an item');
  await expect(dialog(page)).toContainText('Look at what?');
  await answer(page, /food/i);
  await context(page, 'item');
  await expect(dialog(page)).toContainText('A ration of food');
  await answer(page, 'Back');
  for (let i = 0; i < 5 && (await gameContext(page)) !== 'map'; i++) {
    await answer(page, /^(Back|Cancel|Close)/);
    await page.waitForTimeout(400);
  }
  await context(page, 'map');
  await page.keyboard.press('t');
  await expect(dialog(page)).toContainText('Throw what?');
  await answer(page, /darts/);
  // Aiming needs the map: no dialog, and the button says what it does.
  await context(page, 'targeting');
  await expect(dialog(page)).toHaveCount(0);
  await expect(dock(page).getByRole('button', { name: 'Throw (Enter)' })).toBeVisible();
  await dock(page).getByRole('button', { name: 'Cancel (Esc)' }).tap();
  await context(page, 'map');
});

test('Brogue phone: the command list runs a command; feats and discoveries are lists', async ({ page }) => {
  await newGame(page);
  await page.keyboard.press('?');
  await expect(dialog(page)).toContainText('Tap one to use it.');
  await answer(page, /^Discoveries/);
  await expect(dialog(page)).toContainText('Not found yet');
  await answer(page, 'Close');
  await context(page, 'map');
  await page.keyboard.press('F');
  await expect(dialog(page)).toContainText('Feats');
  await answer(page, 'Close');
  await context(page, 'map');
});

test('Brogue phone: save under a name, then continue it from the title screen', async ({ page }) => {
  await newGame(page);
  await dock(page)
    .getByRole('button', { name: 'Search (s)' })
    .or(dock(page).getByRole('button', { name: /^Throw/ }))
    .first()
    .waitFor();
  await page.keyboard.press('s');
  await page.waitForTimeout(300);
  const before = await player(page);
  await page.keyboard.press('Shift+S');
  await expect(dialog(page)).toContainText('Save this game and exit?');
  await answer(page, /^Save/);
  await expect(dialog(page)).toContainText('Name this save');
  await dialog(page).getByRole('textbox').fill('On the bus');
  await answer(page, 'Save');
  await waitForScreenText(page, 'Saved.');
  await dock(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  // The newest game leads, with where it stands.
  const next = title(page).getByRole('button', { name: /^Continue/ });
  await expect(next).toContainText('Depth 1');
  await title(page).getByRole('button', { name: 'Load saved game' }).tap();
  await expect(dialog(page)).toContainText('On the bus');
  await answer(page, 'Back');
  await expect(dialog(page)).toHaveCount(0);
  await next.tap();
  await waitInGame(page);
  await expect.poll(() => player(page)).toMatchObject({ x: before.x, y: before.y });
});

test('Brogue phone: leaving from a page or the pack saves the game', async ({ page }) => {
  await newGame(page);
  for (const [key, is] of [
    ['?', 'page'],
    ['i', 'menu'],
  ] as const) {
    await page.keyboard.press('s');
    await page.waitForTimeout(400);
    await page.keyboard.press(key);
    await context(page, is);
    await saveAndLeave(page);
    await context(page, 'title');
    await title(page)
      .getByRole('button', { name: /^Continue/ })
      .tap();
    await waitInGame(page);
  }
});

test('Brogue phone: a scroll that insists on an item has no way back, and leaving still keeps the game', async ({
  page,
}) => {
  await openBrogue(page);
  await title(page).getByRole('button', { name: 'Change mode' }).tap();
  await answer(page, /^Wizard/);
  await expect(dialog(page)).toHaveCount(0);
  await title(page).getByRole('button', { name: 'New game', exact: true }).tap();
  await waitInGame(page);
  // (A game without a turn played is not worth continuing.)
  await page.keyboard.press('s');
  await page.waitForTimeout(400);
  await context(page, 'map');
  // Wizard mode makes the scroll.
  await page.keyboard.press('Shift+C');
  await answer(page, /item/i);
  await answer(page, /scroll/i);
  await answer(page, /enchanting/i);
  await expect(dialog(page)).toContainText('Identify the item?');
  await answer(page, 'Identify');
  await expect(async () => {
    if ((await gameContext(page)) !== 'map') await page.keyboard.press('Space');
    expect(await gameContext(page)).toBe('map');
  }).toPass();
  await page.keyboard.press('a');
  await answer(page, /enchanting/i);
  await dock(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  await expect(dialog(page)).toContainText('Enchant what?');
  await expect(dialog(page).getByRole('button', { name: /^(Back|Cancel|Close)/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toContainText('Enchant what?');
  // Leaving here can't finish the turn: the game is kept as it was before the scroll.
  await saveAndLeave(page);
  await page.evaluate(() => (window as unknown as Hook).__rogueArchive.adapter.persist());
  await page.reload();
  await waitForScreenText(page, 'New Game');
  await title(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  await waitInGame(page);
  await dock(page).getByRole('button', { name: 'Pack (i)' }).tap();
  await expect(dialog(page)).toContainText('leather armor');
});

test('Brogue phone: a save of another variant loads from any title screen', async ({ page }) => {
  await openBrogue(page);
  await title(page).getByRole('button', { name: 'Change variant' }).tap();
  await answer(page, /^Rapid Brogue/);
  await expect(dialog(page)).toHaveCount(0);
  await title(page).getByRole('button', { name: 'New game', exact: true }).tap();
  await waitInGame(page);
  await page.keyboard.press('s');
  await page.waitForTimeout(400);
  await saveAndLeave(page);
  // A reload starts in plain Brogue again; the save says which game it is of.
  await page.reload();
  await waitForScreenText(page, 'New Game');
  await title(page).getByRole('button', { name: 'Load saved game' }).tap();
  await expect(dialog(page)).toContainText('Rapid Brogue');
  await answer(page, /RB 1\.7\.1/);
  await waitInGame(page);
  await waitForScreenText(page, 'from the 6th floor');
});

test('Brogue phone: a captive beside the player can be freed from the dock', async ({ page }) => {
  await continueFixture(page, 'beside-captive.broguesave');
  await dock(page)
    .getByRole('button', { name: /^Free monkey/ })
    .tap();
  await expect(dialog(page)).toContainText('Free the captive monkey?');
  await answer(page, /^Free/);
  await expect(page.locator('.brogue-hud')).toContainText(/free|shackles|grateful/i, { timeout: 20_000 });
});

test('Brogue phone: a key is taken to the door it opens', async ({ page }) => {
  await continueFixture(page, 'with-vault-key.broguesave');
  const before = await player(page);
  await dock(page)
    .getByRole('button', { name: /^Use key/ })
    .tap();
  await expect.poll(async () => (await player(page)).x, { timeout: 20_000 }).not.toBe(before.x);
});

test('Brogue phone: dying shows how, the pack, the scores and the recording to keep', async ({ page }) => {
  await continueFixture(page, 'dying-in-caustic-gas.broguesave');
  await expect(async () => {
    if (!(await dialog(page).count())) await page.keyboard.press('z');
    await expect(dialog(page)).toContainText('You die...', { timeout: 300 });
  }).toPass({ timeout: 40_000 });
  await expect(dialog(page)).toContainText('on depth 2');
  await answer(page, /^Look at your pack/);
  // Everything is identified now, but nothing can be used.
  await answer(page, /dagger/i);
  await expect(dialog(page)).toContainText('sneak attack');
  await expect(dialog(page).getByRole('button', { name: /^(Throw|Drop|Remove)/ })).toHaveCount(0);
  await answer(page, 'Back');
  await answer(page, 'Close');
  await expect(dialog(page)).toContainText('You die...');
  await answer(page, 'Continue');
  await expect(dialog(page)).toContainText('High scores', { timeout: 20_000 });
  await answer(page, 'Continue');
  await expect(dialog(page)).toContainText('Keep a recording of this game?');
  await answer(page, 'Save');
  await expect(title(page).getByRole('button', { name: 'New game', exact: true })).toBeVisible();
  // It is among the recordings, and the dead are in the statistics.
  await title(page).getByRole('button', { name: 'View recording' }).tap();
  await expect(dialog(page)).toContainText('Died at depth 2');
  await answer(page, 'Back');
  await title(page).getByRole('button', { name: 'Game stats' }).tap();
  await expect(dialog(page)).toContainText('Games played');
  await answer(page, 'Close');
});

test('Brogue phone: a key typed the moment the title menu closes is the game’s', async ({ page }) => {
  await openBrogue(page);
  await page.evaluate(() => {
    const w = window as unknown as Hook & { focusAtClose?: string };
    const menu = document.querySelector<HTMLElement>('.brogue-title')!;
    // Runs right after the menu is hidden, before the browser itself moves the focus.
    new MutationObserver(() => {
      if (menu.hidden) w.focusAtClose ??= document.activeElement?.tagName;
    }).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
  });
  await title(page).getByRole('button', { name: 'New game', exact: true }).tap();
  await waitInGame(page);
  // On a button, the shell would take the key for the button's.
  expect(await page.evaluate(() => (window as unknown as { focusAtClose?: string }).focusAtClose)).toBe(
    'BODY',
  );
});
