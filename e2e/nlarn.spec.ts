import { expect, test, type Page } from '@playwright/test';
import {
  andWait,
  backToMap,
  comeBack,
  command,
  mapText,
  newGame,
  nlarn,
  openNLarn,
  pack,
  press,
  rollWith,
  screenText,
  squareAt,
  travel,
  untilKept,
  waitForContext,
  walk,
  wizard,
} from './nlarn-helpers.ts';

test.describe.configure({ timeout: 180_000 });

/** How many different colours the canvas shows: a black one has one. */
const colours = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.play canvas')!;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return new Set(new Uint32Array(data.buffer)).size;
  });

const dialogs = (page: Page) => page.locator('dialog.game-sheet[open]');

test('NLarn: a new character, a walk, save and leave, reload, and the game goes on', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openNLarn(page);
  await rollWith(page, 5);
  await page.locator('.ra-start__input').fill('Ada');
  await page.keyboard.press('Enter');
  // The introduction is the port's own, as the feasibility report says.
  let now = await waitForContext(page, 'message');
  expect(now.ask!.ask).toMatchObject({ kind: 'message', about: 'welcome' });
  await expect.poll(() => colours(page)).toBeGreaterThan(5);
  // The game's own questions, on its own screen.
  now = await press(page, 'Enter');
  expect(now.ask!.ask).toMatchObject({ kind: 'yesno' });
  expect(await screenText(page)).toContain('Female');
  await expect(dialogs(page)).toHaveCount(0);
  now = await press(page, 'f');
  expect(now.ask!.ask).toMatchObject({ kind: 'menu', about: 'build' });
  expect(await screenText(page)).toContain('Tough character');
  now = await press(page, 'a');
  expect(now.context).toBe('map');
  expect(now.ask!.status).toMatchObject({ name: 'Ada', level: 1, map: 0 });
  expect(await screenText(page)).toContain('Welcome to NLarn');

  now = await walk(page);
  await page.screenshot({ path: test.info().outputPath('town.png') });
  const { at } = now.ask!.scene!;
  now = await press(page, 'i');
  expect(now.ask!.ask).toMatchObject({ kind: 'list', title: 'Inventory' });
  expect(await screenText(page)).toContain('leather armour');
  await press(page, 'Escape');

  // The game's own save and quit, back to the start screen.
  await page.keyboard.press('Control+s');
  await waitForContext(page, 'start');
  await expect(page.locator('.ra-start')).toContainText('Ada is saved');

  // The page is gone as soon as the start screen is there: the save is stored by then.
  // Who left with the game's own command chooses who plays.
  await page.reload();
  await waitForContext(page, 'start', 90_000);
  await page.locator('.ra-start').getByRole('button', { name: /Ada/ }).first().click();
  now = await waitForContext(page, 'map');
  expect(now.ask!.status).toMatchObject({ name: 'Ada', level: 1, map: 0 });
  expect(now.ask!.scene!.at).toEqual(at);
  await walk(page);
  expect((await nlarn(page))!.problem).toBeNull();
  expect(errors).toEqual([]);
});

test('NLarn: a page closed in the middle of a level goes on there, again and again', async ({
  page,
  context,
}) => {
  await openNLarn(page);
  await newGame(page, 'Ben', { seed: 5 });
  await wizard(page, { map: 3 });
  let at = page;
  for (let i = 0; i < 3; i++) {
    await walk(at);
    // Nobody saves: the game is kept by itself.
    const before = await untilKept(at);
    const level = await mapText(at);
    at = await comeBack(context, at);
    const after = (await nlarn(at))!;
    expect(after.ask!.status).toEqual(before.ask!.status);
    expect(after.ask!.scene!.at).toEqual(before.ask!.scene!.at);
    expect(after.ask!.scene!.pack).toEqual(before.ask!.scene!.pack);
    expect(await mapText(at)).toEqual(level);
  }
});

test('NLarn: a game that did not open the last time is offered, not opened by itself', async ({
  page,
  context,
}) => {
  await openNLarn(page);
  await newGame(page, 'Cleo');
  await untilKept(page);
  // As a page leaves it that ends while the game is being opened.
  await page.evaluate(() => localStorage.removeItem('nlarn:playing'));
  const next = await comeBack(context, page, 'start');
  await next.locator('.ra-start').getByRole('button', { name: /Cleo/ }).first().click();
  expect((await waitForContext(next, 'map')).ask!.status!.name).toBe('Cleo');
});

test('NLarn: the keys, the commands of the page and the mouse', async ({ page }) => {
  await openNLarn(page);
  await newGame(page, 'Dora', { seed: 7 });
  await expect(dialogs(page)).toHaveCount(0);
  let now = (await nlarn(page))!;
  const { at: home, landmarks } = now.ask!.scene!;

  // A click far away travels there; the way is the game's own.
  const store = landmarks.find(({ what }) => what === 'LS_DNDSTORE')!;
  for (let i = 0; i < 10 && String((await nlarn(page))!.ask!.scene!.at) !== `${store.x},${store.y}`; i++) {
    const door = await squareAt(page, store.x, store.y);
    await andWait(page, () => page.mouse.click(door.x, door.y));
    await backToMap(page);
  }
  now = (await nlarn(page))!;
  expect(now.ask!.scene!.at).toEqual([store.x, store.y]);

  // The right button opens the game's menu for the square.
  const here = await squareAt(page, store.x, store.y);
  now = await andWait(page, () => page.mouse.click(here.x, here.y, { button: 'right' }));
  expect(now.ask!.ask).toMatchObject({ kind: 'menu', about: 'square' });
  await press(page, 'Escape');

  // The game's own travel command, and arrow keys with Shift to run.
  now = await travel(page, 'LS_HOME');
  expect(now.ask!.scene!.at).toEqual(home);
  await andWait(page, () => page.keyboard.press('Shift+ArrowUp'));
  await expect.poll(async () => (await nlarn(page))!.ask!.scene!.at[1]).toBeLessThan(home[1]);
  await backToMap(page);

  // A command of the page is the key of the original.
  expect((await command(page, 'take-off')).ask!.ask.kind).toBe('list');
  expect((await press(page, 'Escape')).context).toBe('map');
  expect((await command(page, 'help')).ask!.ask).toMatchObject({ kind: 'message' });
  await backToMap(page);
  // Tab shows what is worn, and does not leave the game's screen.
  expect((await press(page, 'Tab')).ask!.ask).toMatchObject({ kind: 'message', title: 'Worn equipment' });
  await backToMap(page);
});

test('NLarn: a shop on the original’s screen, with the keyboard', async ({ page }) => {
  await openNLarn(page);
  await newGame(page, 'Finn', { seed: 7 });
  await wizard(page, { gold: 3 });
  await travel(page, 'LS_DNDSTORE');
  await press(page, '>');
  let now = await press(page, 'Enter');
  expect(now.ask!.ask).toMatchObject({ kind: 'list', about: 'store' });
  expect(await screenText(page)).toMatch(/DND/);
  await page.screenshot({ path: test.info().outputPath('store.png') });
  await expect(dialogs(page)).toHaveCount(0);
  const { ask } = now.ask!;
  const items = ask.kind === 'list' ? ask.items : [];
  const wanted = items.findIndex(({ what }) => what === 'ST_TELEPORT');
  expect(wanted).toBeGreaterThan(-1);
  for (let i = 0; i < wanted; i++) await press(page, 'ArrowDown');
  now = await press(page, 'b');
  for (let i = 0; i < 3 && now.ask!.ask.kind !== 'list'; i++)
    now = await press(page, now.ask!.ask.kind === 'yesno' ? 'y' : 'Enter');
  await backToMap(page);
  expect((await pack(page)).map(({ what }) => what)).toContain('ST_TELEPORT');
});

test('NLarn: the settings of the original are kept for the next character', async ({ page, context }) => {
  await openNLarn(page);
  await newGame(page, 'Eve');
  let now = await press(page, 'Control+p');
  expect(now.ask!.ask).toMatchObject({ kind: 'menu', about: 'settings' });
  // Always female, and always an agile character.
  await press(page, 'b');
  await press(page, 'f');
  await press(page, 'c');
  await press(page, 'b');
  await backToMap(page);
  await page.keyboard.press('Control+s');
  await waitForContext(page, 'start');
  const next = await comeBack(context, page, 'start');
  await next.locator('.ra-start__input').fill('Fay');
  await next.keyboard.press('Enter');
  await waitForContext(next, 'message');
  now = await press(next, 'Enter');
  // Nothing more is asked.
  expect(now.context).toBe('map');
  expect(now.ask!.status!.dexterity[1]).toBeGreaterThan(now.ask!.status!.strength[1]);
});

test('NLarn: the game in progress can be carried to another browser', async ({ page, browser, baseURL }) => {
  await openNLarn(page);
  await newGame(page, 'Fay', { seed: 5 });
  await walk(page);
  const before = await untilKept(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Export saves' }).click();
  const file = test.info().outputPath('saves.roguearchive');
  await (await downloading).saveAs(file);

  const other = await (await browser.newContext({ baseURL })).newPage();
  await openNLarn(other);
  await other.getByRole('button', { name: 'Menu', exact: true }).click();
  const dialog = other.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles(file);
  await dialog.getByRole('button', { name: /^(Replace and import|Import)$/ }).click();
  await expect(dialog.getByText(/Imported \d+ file/)).toBeVisible();
  await expect.poll(async () => (await nlarn(other))!.saves.map(({ name }) => name)).toEqual(['Fay']);
  await other.keyboard.press('Escape');
  await other.locator('.ra-start').getByRole('button', { name: /Fay/ }).first().click();
  const after = await waitForContext(other, 'map');
  expect(after.ask!.status).toEqual(before.ask!.status);
  expect(after.ask!.scene!.at).toEqual(before.ask!.scene!.at);
  await other.context().close();
});

test('NLarn: says so when the browser cannot store the game, and plays on', async ({ page }) => {
  await openNLarn(page);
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
  await expect(page.locator('.nlarn-notice')).toContainText('The disk is full');
  await page.screenshot({ path: test.info().outputPath('storage-full.png') });
  await walk(page);
  // There is room again: the game is stored again.
  await worker.evaluate(() => (globalThis as unknown as { restorePut(): void }).restorePut());
  await walk(page);
  await untilKept(page);
  await expect(page.locator('.nlarn-notice')).toBeHidden();
});

test('NLarn: an error in the engine is told, and is not the end of the game', async ({ page, context }) => {
  await openNLarn(page);
  await newGame(page, 'Hana', { seed: 5 });
  const before = await untilKept(page);
  // The next time the engine says what it waits for, it gets an error in the middle of what it does.
  const worker = page.workers().at(-1)!;
  await worker.evaluate(() => {
    JSON.parse = () => {
      throw new WebAssembly.RuntimeError('unreachable');
    };
  });
  await page.keyboard.press('i');
  await expect(page.getByText('Something went wrong')).toBeVisible();

  const next = await comeBack(context, page);
  const after = (await nlarn(next))!;
  expect(after.ask!.status!.name).toBe('Hana');
  expect(after.ask!.scene!.at).toEqual(before.ask!.scene!.at);
});
