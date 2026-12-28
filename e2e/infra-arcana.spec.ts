import { expect, test } from '@playwright/test';
import {
  comeBack,
  command,
  gameScreen,
  infraArcana,
  newCharacter,
  openInfraArcana,
  press,
  squareAt,
  squareToClient,
  waitForGameScreen,
  walkToStairs,
} from './infra-arcana-helpers.ts';

test.describe.configure({ timeout: 240_000 });

test('Infra Arcana: a character by keyboard, the inventory, looking, a walk, and the messages', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await newCharacter(page, 'Ada');
  const start = (await infraArcana(page))!;
  expect(start.ask!.hud).toMatchObject({ name: 'Ada', depth: 0 });
  // The game's own screen: the map, and its panel beside it.
  expect(start.text).toContain('War Veteran');
  expect(await squareAt(page, ...start.ask!.at!)).toBe('@');

  await press(page, 'i');
  await waitForGameScreen(page, 'inventory');
  await expect.poll(async () => (await infraArcana(page))!.text).toMatch(/Machete[^]*M1911 Colt/);
  await page.screenshot({ path: test.info().outputPath('inventory.png') });
  await press(page, 'Escape');

  await press(page, 'v');
  await waitForGameScreen(page, 'marker');
  await press(page, 'ArrowRight');
  const [x, y] = start.ask!.at!;
  expect((await infraArcana(page))!.ask!.mark).toEqual([x + 1, y]);
  await press(page, 'Escape');
  await waitForGameScreen(page, 'map');

  // A click beside the character is a step there.
  const beside = await squareToClient(page, x + 1, y);
  await page.mouse.click(beside.x, beside.y);
  await expect.poll(async () => (await infraArcana(page))!.ask!.at).toEqual([x + 1, y]);
  await page.screenshot({ path: test.info().outputPath('map.png') });

  await page.getByRole('button', { name: 'Message log' }).click();
  const log = page.getByRole('dialog', { name: 'Messages' });
  await expect(log).toContainText('The story so far');
  await log.getByRole('button', { name: 'Back to game' }).click();
  expect(errors).toEqual([]);
});

test('Infra Arcana: saved on the stairs, resurrected on the next level; quitting ends the game', async ({
  page,
  context,
}) => {
  await newCharacter(page, 'Harold');
  await walkToStairs(page);
  // The game's own question on the stairs: Descend, or Save and quit.
  expect((await infraArcana(page))!.text).toContain('(S)ave and quit');
  await page.keyboard.press('s');
  await waitForGameScreen(page, 'main');
  expect((await infraArcana(page))!.ask!.saved).toBe(true);

  // The page goes as soon as the main menu is there: by then the save is stored.
  let next = await comeBack(context, page, 'main');
  await next.locator('canvas').first().focus();
  await press(next, 'r');
  await expect.poll(async () => (await infraArcana(next))!.ask?.hud?.depth).toBe(1);
  if ((await gameScreen(next)) !== 'map') await press(next, 'Space');
  await waitForGameScreen(next, 'map');
  expect((await infraArcana(next))!.ask!.hud!.name).toBe('Harold');

  // The game menu, Quit, Yes: the character is gone, with its save and its level.
  await command(next, 'quit');
  await waitForGameScreen(next, 'menu');
  await next.keyboard.press('y');
  await waitForGameScreen(next, 'main');
  next = await comeBack(context, next, 'main');
  expect((await infraArcana(next))!.ask!.saved).toBe(false);
  await next.locator('canvas').first().focus();
  // The game keeps no score of a character who quit.
  await press(next, 'g');
  await waitForGameScreen(next, 'note');
});

for (const [where, open, screen] of [
  ['on the map', null, 'map'],
  ['in the inventory', 'i', 'inventory'],
  ['at a marker', 'v', 'marker'],
  ['at a question', 'k', 'map: dir'],
] as const) {
  test(`Infra Arcana: a page that vanishes ${where} loses nothing`, async ({ page, context }) => {
    await newCharacter(page, 'Clara');
    for (let i = 0; i < 6; i++) await command(page, i % 2 ? 'move-w' : 'move-e');
    if (open) await press(page, open);
    await waitForGameScreen(page, screen);
    const before = (await infraArcana(page))!;
    // Nothing is said: the game is stored a moment after each turn.
    await page.waitForTimeout(2_500);
    const next = await comeBack(context, page, screen);
    const after = (await infraArcana(next))!;
    expect(after.ask!.hud).toEqual(before.ask!.hud);
    expect(after.ask!.at).toEqual(before.ask!.at);
    expect(after.text).toBe(before.text);
    // ... and it goes on from there.
    await next.locator('canvas').first().focus();
    if (open) await press(next, 'Escape');
    await press(next, 's');
    expect((await infraArcana(next))!.ask!.hud!.turn).toBeGreaterThan(before.ask!.hud!.turn);
  });
}

test('Infra Arcana: the level in progress can be carried to another browser', async ({
  page,
  browser,
  baseURL,
}) => {
  await newCharacter(page, 'Silas');
  await command(page, 'move-e');
  const before = (await infraArcana(page))!;
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog');
  const downloading = page.waitForEvent('download');
  await menu.getByRole('button', { name: 'Export saves' }).click();
  const file = test.info().outputPath('saves.roguearchive');
  await (await downloading).saveAs(file);

  const other = await (await browser.newContext({ baseURL })).newPage();
  await openInfraArcana(other);
  await other.getByRole('button', { name: 'Menu', exact: true }).click();
  const dialog = other.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles(file);
  await dialog.getByRole('button', { name: /^(Replace and import|Import)$/ }).click();
  await expect(dialog.getByText(/Imported \d+ file/)).toBeVisible();
  // The game starts again with what was imported, and keeps it.
  await waitForGameScreen(other, 'map');
  await other.reload();
  await waitForGameScreen(other, 'map', 120_000);
  const after = (await infraArcana(other))!;
  expect(after.ask!.hud).toEqual(before.ask!.hud);
  expect(after.ask!.at).toEqual(before.ask!.at);
  await other.context().close();
});

test('Infra Arcana: says so when the browser cannot store the game, and plays on', async ({ page }) => {
  await newCharacter(page, 'Mabel');
  // The browser's storage is full.
  const worker = page.workers().find((candidate) => /infra-arcana|worker/.test(candidate.url()))!;
  await worker.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    Object.assign(globalThis, { restorePut: () => (IDBObjectStore.prototype.put = put) });
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The disk is full.', 'QuotaExceededError');
    };
  });
  await expect(async () => {
    await command(page, 'move-e');
    await command(page, 'move-w');
    expect((await infraArcana(page))!.problem).not.toBeNull();
  }).toPass({ timeout: 30_000 });
  await expect(page.locator('.ia-notice')).toContainText('The disk is full');
  await page.screenshot({ path: test.info().outputPath('storage-full.png') });
  await command(page, 'move-e');
  expect(await gameScreen(page)).toBe('map');
  // There is room again: the game is stored again.
  await worker.evaluate(() => (globalThis as unknown as { restorePut(): void }).restorePut());
  await command(page, 'move-w');
  await expect.poll(async () => (await infraArcana(page))!.problem, { timeout: 30_000 }).toBeNull();
  await expect(page.locator('.ia-notice')).toBeHidden();
});
