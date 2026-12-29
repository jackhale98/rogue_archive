import { expect, test, type Page } from '@playwright/test';
import {
  andWait,
  comeBack,
  command,
  levelText,
  newGame,
  openUmoria,
  press,
  roguelikeKeys,
  screenText,
  send,
  squareAt,
  umoria,
  untilKept,
  rollWith,
  waitForContext,
  walk,
  wizard,
} from './umoria-helpers.ts';

test.describe.configure({ timeout: 180_000 });

/** How many different colours the canvas shows: a black one has one. */
const colours = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.play canvas')!;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return new Set(new Uint32Array(data.buffer)).size;
  });

test('Umoria: a new character, a walk, save and leave, reload, and the game goes on', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openUmoria(page);
  await rollWith(page, 5);
  await page.locator('.ra-start__input').fill('Ada');
  await page.keyboard.press('Enter');
  await waitForContext(page, 'splash');
  expect(await screenText(page)).toContain('D U N G E O N S   O F');
  await expect.poll(() => colours(page)).toBeGreaterThan(5);
  // The game's own questions, on its own screen.
  let now = await press(page, 'Space');
  expect(now.ask!.ask).toMatchObject({ kind: 'create', step: 'race' });
  expect(await screenText(page)).toContain('b) Half-Elf');
  await expect(page.locator('dialog.game-sheet[open]')).toHaveCount(0);
  await press(page, 'b');
  await press(page, 'f');
  await press(page, 'Escape');
  now = await press(page, 'b');
  expect(now.ask!.ask).toMatchObject({ kind: 'create', step: 'ready', person: { name: 'Ada' } });
  now = await press(page, 'Space');
  // The original waits after a line of messages, and so does this screen.
  expect(now.ask!.ask).toMatchObject({ kind: 'more', text: 'You can learn some new spells now.' });
  now = await press(page, 'Space');
  expect(now.ask!.status).toMatchObject({ name: 'Ada', race: 'Half-Elf', class: 'Mage', depth: 0 });
  expect(await screenText(page)).toContain('Town level');

  for (let i = 0; i < 3; i++) await walk(page);
  await page.screenshot({ path: test.info().outputPath('town.png') });
  now = await press(page, 'i');
  expect(now.ask!.ask).toMatchObject({ kind: 'gear', shows: 'pack' });
  expect(await screenText(page)).toContain('Beginners-Magick');
  now = await press(page, 'Escape');
  const { at } = now.ask!.scene!;

  // The game's own save and quit, back to the start screen.
  now = await press(page, 'Control+x');
  expect(now.ask!.ask).toMatchObject({ kind: 'more' });
  now = await press(page, 'Space');
  expect(now.ask!.ask).toMatchObject({ kind: 'scores' });
  await page.keyboard.press('Space');
  await waitForContext(page, 'start');
  await expect(page.locator('.ra-start')).toContainText('Ada');

  // The page is gone as soon as the start screen is there: the save is stored by then.
  // Who left with the game's own command chooses who plays.
  await page.reload();
  await waitForContext(page, 'start', 90_000);
  await page
    .locator('.ra-start')
    .getByRole('button', { name: /Ada|Continue/ })
    .first()
    .click();
  now = await waitForContext(page, 'map');
  expect(now.ask!.status).toMatchObject({ name: 'Ada', race: 'Half-Elf', class: 'Mage' });
  expect(now.ask!.scene!.at).toEqual(at);
  await walk(page);
  expect((await umoria(page))!.problem).toBeNull();
  expect(errors).toEqual([]);
});

test('Umoria: a page closed in the middle of a level goes on there, again and again', async ({
  page,
  context,
}) => {
  await openUmoria(page);
  await newGame(page, 'Ben', { seed: 5 });
  await wizard(page, { depth: 3 });
  let at = page;
  for (let i = 0; i < 3; i++) {
    await walk(at);
    // Nobody saves: the game is kept by itself.
    const before = await untilKept(at);
    // (Without the creatures: some can only be seen at times.)
    const map = async () => (await levelText(at)).map((row) => row.replace(/[a-z]/gi, '.'));
    const level = await map();
    at = await comeBack(context, at);
    const after = (await umoria(at))!;
    expect(after.ask!.status).toMatchObject({ name: 'Ben', depth: 3, hp: before.ask!.status!.hp });
    expect(after.ask!.scene!.at).toEqual(before.ask!.scene!.at);
    expect(await map()).toEqual(level);
  }
});

test('Umoria: a game that did not open the last time is offered, not opened by itself', async ({
  page,
  context,
}) => {
  await openUmoria(page);
  await newGame(page, 'Cleo');
  await untilKept(page);
  // As a page leaves it that ends while the game is being opened.
  await page.evaluate(() => localStorage.removeItem('umoria:playing'));
  const next = await comeBack(context, page, 'start');
  await next
    .locator('.ra-start')
    .getByRole('button', { name: /Cleo|Continue/ })
    .first()
    .click();
  expect((await waitForContext(next, 'map')).ask!.status!.name).toBe('Cleo');
});

test('Umoria: both key sets, commands and the mouse', async ({ page }) => {
  await openUmoria(page);
  await newGame(page, 'Dora', { class: 'a', seed: 7 });
  // The commands of the page send the key of the set in use.
  expect((await command(page, 'equipment')).ask!.messages.join()).toContain('not using any equipment');
  expect((await command(page, 'wear')).ask!.ask).toMatchObject({ kind: 'item', list: 'pack' });
  let now = await command(page, 'escape');
  const [x, y] = now.ask!.scene!.at;
  await roguelikeKeys(page, true);
  now = await press(page, 'l');
  expect(now.ask!.scene!.at).toEqual([x + 1, y]);
  now = await press(page, 'h');
  expect(now.ask!.scene!.at).toEqual([x, y]);
  expect((await command(page, 'wear')).ask!.ask).toMatchObject({ kind: 'item', list: 'pack' });
  await command(page, 'escape');
  await roguelikeKeys(page, false);

  // A click beside the character is a step, farther away a walk.
  const click = async (toX: number, toY: number) => {
    const at = await squareAt(page, toX, toY);
    await andWait(page, () => page.mouse.click(at.x, at.y));
    await expect.poll(async () => (await umoria(page))!.walking).toBe(false);
    return (await umoria(page))!.ask!.scene!.at;
  };
  expect(await click(x + 1, y)).toEqual([x + 1, y]);
  expect(await click(x + 4, y + 1)).toEqual([x + 4, y + 1]);

  // Shift and an arrow run.
  await andWait(page, () => page.keyboard.press('Shift+ArrowRight'));
  await expect.poll(async () => (await umoria(page))!.ask!.scene!.at[0]).toBeGreaterThan(x + 4);
});

test('Umoria: a shop as the original shows it, and a bargain with the keyboard', async ({ page }) => {
  await openUmoria(page);
  await newGame(page, 'Finn', { class: 'a', seed: 7 });
  const rows = await levelText(page);
  const y = rows.findIndex((row) => row.includes('1'));
  const x = rows[y]!.indexOf('1');
  // The walk there stops whenever somebody comes near.
  for (let i = 0; i < 20 && (await umoria(page))!.context === 'map'; i++) {
    const door = await squareAt(page, x, y);
    await andWait(page, () => page.mouse.click(door.x, door.y));
    await expect.poll(async () => (await umoria(page))!.walking).toBe(false);
    if ((await umoria(page))!.context === 'more') await press(page, 'Space');
  }
  let now = await waitForContext(page, 'store');
  expect(await screenText(page)).toContain('General Store');
  await page.screenshot({ path: test.info().outputPath('store.png') });
  await expect(page.locator('dialog.game-sheet[open]')).toHaveCount(0);
  const { gold } = now.ask!.status!;
  await press(page, 'p');
  now = await press(page, 'a');
  for (let i = 0; i < 4 && now.ask!.ask.kind !== 'haggle' && now.context !== 'store'; i++)
    now = await press(page, now.ask!.ask.kind === 'text' ? 'Enter' : 'Space');
  // Offer what is asked: the shopkeeper agrees at once.
  if (now.ask!.ask.kind === 'haggle') {
    await page.keyboard.type(String(now.ask!.ask.price));
    now = await press(page, 'Enter');
  }
  for (let i = 0; i < 4 && now.context !== 'store'; i++) now = await press(page, 'Space');
  expect(now.context).toBe('store');
  expect(now.ask!.status!.gold).toBeLessThan(gold);
  await press(page, 'Escape');
  await waitForContext(page, 'map');
});

test('Umoria: the game in progress can be carried to another browser', async ({ page, browser, baseURL }) => {
  await openUmoria(page);
  await newGame(page, 'Fay', { seed: 5 });
  await walk(page);
  const before = await untilKept(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Export saves' }).click();
  const file = test.info().outputPath('saves.roguearchive');
  await (await downloading).saveAs(file);

  const other = await (await browser.newContext({ baseURL })).newPage();
  await openUmoria(other);
  await other.getByRole('button', { name: 'Menu', exact: true }).click();
  const dialog = other.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles(file);
  await dialog.getByRole('button', { name: /^(Replace and import|Import)$/ }).click();
  await expect(dialog.getByText(/Imported \d+ file/)).toBeVisible();
  await expect.poll(async () => (await umoria(other))!.saves.map(({ name }) => name)).toEqual(['Fay']);
  await other.keyboard.press('Escape');
  await other
    .locator('.ra-start')
    .getByRole('button', { name: /Fay|Continue/ })
    .first()
    .click();
  const after = await waitForContext(other, 'map');
  expect(after.ask!.status).toEqual(before.ask!.status);
  expect(after.ask!.scene!.at).toEqual(before.ask!.scene!.at);
  await other.context().close();
});

test('Umoria: says so when the browser cannot store the game, and plays on', async ({ page }) => {
  await openUmoria(page);
  await newGame(page, 'Gil', { seed: 5 });
  await untilKept(page);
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
  await expect(page.locator('.umoria-notice')).toContainText('The disk is full');
  await page.screenshot({ path: test.info().outputPath('storage-full.png') });
  await walk(page);
  // There is room again: the game is stored again.
  await worker.evaluate(() => (globalThis as unknown as { restorePut(): void }).restorePut());
  await walk(page);
  await untilKept(page);
  await expect(page.locator('.umoria-notice')).toBeHidden();
});

test('Umoria: an error in the engine is told, and is not the end of the game', async ({ page, context }) => {
  await openUmoria(page);
  await newGame(page, 'Hana', { seed: 5 });
  const before = await untilKept(page);
  // The next time the engine says what it waits for, it gets an error in the middle of what it does.
  const worker = page.workers().at(-1)!;
  await worker.evaluate(() => {
    JSON.parse = () => {
      throw new WebAssembly.RuntimeError('unreachable');
    };
  });
  await send(page, 'rest');
  await expect(page.getByText('Something went wrong')).toBeVisible();

  const next = await comeBack(context, page);
  const after = (await umoria(next))!;
  expect(after.ask!.status!.name).toBe('Hana');
  expect(after.ask!.scene!.at).toEqual(before.ask!.scene!.at);
});
