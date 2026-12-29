import { expect, test, type Page } from '@playwright/test';
import {
  andWait,
  comeBack,
  command,
  intoTheVillage,
  ivan,
  newGame,
  openIvan,
  press,
  squareAt,
  untilKept,
  waitForAsk,
  walk,
} from './ivan-helpers.ts';

test.describe.configure({ timeout: 180_000 });

/** How many different colours the canvas shows: a black one has one. */
const colours = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.ivan-canvas')!;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return new Set(new Uint32Array(data.buffer)).size;
  });

test('IVAN: a new game, a walk, save and leave, reload, and the game goes on', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const menu = await openIvan(page);
  expect(menu.ask!.ask.items).toEqual(['Start Game', 'Continue Game', 'Configuration', 'Highscores', 'Quit']);
  let now = await newGame(page, 'Ada');
  expect(now.ask!.status).toMatchObject({ name: 'Ada', turn: 0 });
  expect(now.ask!.view!.wilderness).toBe(true);
  expect(now.messages.join(' ')).toContain('You commence your journey to Attnam');
  await expect.poll(() => colours(page)).toBeGreaterThan(100);

  await intoTheVillage(page);
  for (let i = 0; i < 3; i++) await walk(page);
  await page.screenshot({ path: test.info().outputPath('village.png') });

  // The inventory is a list, drawn by the game itself on a desktop.
  const bag = await press(page, 'i');
  expect(bag.ask!.ask).toMatchObject({ kind: 'list' });
  expect(bag.ask!.ask.entries!.map((entry) => entry.text).join(' ')).toMatch(/encrypted scroll/);
  await expect(page.locator('dialog.game-sheet[open]')).toHaveCount(0);
  now = await press(page, 'Escape');
  const { player } = now.ask!.view!;
  const { turn } = now.ask!.status!;

  // The game's own save and quit, back to its menu.
  const question = await press(page, 'S');
  expect(question.ask!.ask).toMatchObject({ kind: 'yesno' });
  await page.keyboard.press('y');
  await waitForAsk(page, 'menu');

  // The page is gone as soon as the menu is there: the save is stored by then.
  // Who left the game with its own command finds its menu, and the game there.
  await page.reload();
  await waitForAsk(page, 'menu', 90_000);
  await page.locator('canvas').first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const saves = await waitForAsk(page, 'list');
  expect(saves.ask!.ask.entries).toHaveLength(1);
  expect(saves.ask!.ask.entries![0]!.text).toContain('Ada_');
  await page.keyboard.press('Enter');
  now = await waitForAsk(page, 'command');
  expect(now.messages.join(' ')).toContain('Game loaded successfully');
  expect(now.ask!.status).toMatchObject({ name: 'Ada', place: 'New Attnam', turn });
  expect(now.ask!.view!.player).toEqual(player);
  await walk(page);
  await page.screenshot({ path: test.info().outputPath('continued.png') });
  expect((await ivan(page))!.problem).toBeNull();
  expect(errors).toEqual([]);
});

test('IVAN: a page closed in the middle of a level goes on there, again and again', async ({
  page,
  context,
}) => {
  await openIvan(page);
  await newGame(page, 'Ben');
  await intoTheVillage(page);
  let at = page;
  for (let i = 0; i < 3; i++) {
    await walk(at);
    // Nobody saves: the game is kept by itself.
    const before = await untilKept(at);
    at = await comeBack(context, at);
    const after = (await ivan(at))!;
    expect(after.ask!.status).toMatchObject({
      name: 'Ben',
      place: 'New Attnam',
      turn: before.ask!.status!.turn,
    });
    expect(after.ask!.view!.player).toEqual(before.ask!.view!.player);
  }
});

test('IVAN: a kept game that did not open the last time is offered, not opened by itself', async ({
  page,
  context,
}) => {
  await openIvan(page);
  await newGame(page, 'Cleo');
  await untilKept(page);
  let next = await comeBack(context, page);
  const { kept } = (await ivan(next))!.saved;
  expect(kept).toMatch(/^Cleo_/);
  // As it is left by a page that ends while the game is being loaded.
  await next.evaluate((name) => localStorage.setItem('ivan:opening', name!), kept);
  next = await comeBack(context, next, 'menu');
  // Only once: whoever tries again gets the game.
  next = await comeBack(context, next);
  expect((await ivan(next))!.ask!.status!.name).toBe('Cleo');
});

test('IVAN: commands work as the touch controls send them', async ({ page }) => {
  await openIvan(page);
  await newGame(page, 'Cleo');
  expect((await command(page, 'equipment')).ask!.ask.kind).toBe('list');
  expect((await command(page, 'escape')).ask!.ask.kind).toBe('command');
  await intoTheVillage(page);
  expect((await command(page, 'kick')).ask!.ask.kind).toBe('direction');
  await command(page, 'escape');
  // One command for the page, two keys for the game.
  await command(page, 'to-place');
  const { ask } = await waitForAsk(page, 'position');
  expect(ask!.ask.topic).toMatch(/location/);
  // A click moves the cursor there ...
  const [x, y] = ask!.view!.player;
  const click = async (toX: number, toY: number) => {
    const { x, y } = await squareAt(page, toX, toY);
    return andWait(page, () => page.mouse.click(x, y));
  };
  expect((await click(x + 2, y + 1)).ask!.view!.cursor).toEqual([x + 2, y + 1]);
  await command(page, 'escape');
  // ... and on the map a step, where the way is free.
  let at = [x, y];
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
  ] as const) {
    let now = await click(x + dx, y + dy);
    if (now.ask!.ask.kind !== 'command') now = await command(page, 'escape');
    at = [...now.ask!.view!.player];
    if (String(at) === String([x + dx, y + dy])) break;
  }
  expect(at).not.toEqual([x, y]);
});

test('IVAN: the game in progress can be carried to another browser', async ({ page, browser, baseURL }) => {
  await openIvan(page);
  await newGame(page, 'Fay');
  await intoTheVillage(page);
  const before = await walk(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Export saves' }).click();
  const file = test.info().outputPath('saves.roguearchive');
  await (await downloading).saveAs(file);

  const other = await (await browser.newContext({ baseURL })).newPage();
  await openIvan(other);
  await other.getByRole('button', { name: 'Menu', exact: true }).click();
  const dialog = other.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles(file);
  await dialog.getByRole('button', { name: /^(Replace and import|Import)$/ }).click();
  await expect(dialog.getByText(/Imported \d+ file/)).toBeVisible();
  // The main menu has it at once.
  await expect.poll(async () => (await ivan(other))!.saved.games).toBe(1);
  await other.reload();
  const after = await waitForAsk(other, 'command', 90_000);
  expect(after.ask!.status).toEqual(before.ask!.status);
  expect(after.ask!.view!.player).toEqual(before.ask!.view!.player);
  await other.context().close();
});

test('IVAN: says so when the browser cannot store the game, and plays on', async ({ page }) => {
  await openIvan(page);
  await newGame(page, 'Gil');
  await intoTheVillage(page);
  // The browser's storage is full.
  const worker = page.workers().at(-1)!;
  await worker.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    Object.assign(globalThis, { restorePut: () => (IDBObjectStore.prototype.put = put) });
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The disk is full.', 'QuotaExceededError');
    };
  });
  await walk(page);
  await expect(page.locator('.ivan-notice')).toContainText('The disk is full');
  await page.screenshot({ path: test.info().outputPath('storage-full.png') });
  await walk(page);
  // There is room again: the game is stored again.
  await worker.evaluate(() => (globalThis as unknown as { restorePut(): void }).restorePut());
  await walk(page);
  await untilKept(page);
  await expect(page.locator('.ivan-notice')).toBeHidden();
});

test('IVAN: an error in the engine is told, and is not the end of the game', async ({ page, context }) => {
  await openIvan(page);
  await newGame(page, 'Dora');
  await untilKept(page);
  // The next time the engine asks for the time, it gets an error in the middle of what it does.
  const worker = page.workers().at(-1)!;
  await worker.evaluate(() => {
    performance.now = () => {
      throw new WebAssembly.RuntimeError('unreachable');
    };
  });
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('Something went wrong')).toBeVisible();
  await expect(page.getByText(/goes on where it was last kept/)).toBeVisible();

  const next = await comeBack(context, page);
  expect((await ivan(next))!.ask!.status!.name).toBe('Dora');
});
