import { expect, test, type Page } from '@playwright/test';
import { command, ivan, newGame, openIvan, press, waitForAsk, walk, comeBack } from './ivan-helpers.ts';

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

  // Into the first village, and some steps there.
  now = await press(page, '>');
  for (let i = 0; i < 8 && now.context !== 'command'; i++) now = await press(page, 'Space');
  expect(now.ask!.status!.place).toBe('New Attnam');
  for (let i = 0; i < 3; i++) await walk(page);
  await page.screenshot({ path: test.info().outputPath('village.png') });

  // The inventory is a list, and arrives as one.
  const bag = await press(page, 'i');
  expect(bag.ask!.ask).toMatchObject({ kind: 'list' });
  expect(bag.ask!.ask.entries!.map((entry) => entry.text).join(' ')).toMatch(/encrypted scroll/);
  now = await press(page, 'Escape');
  const { player } = now.ask!.view!;
  const { turn } = now.ask!.status!;

  // The game's own save and quit, back to its menu.
  const question = await press(page, 'S');
  expect(question.ask!.ask).toMatchObject({ kind: 'yesno' });
  await page.keyboard.press('y');
  await waitForAsk(page, 'menu');

  // The page is gone as soon as the menu is there: the save is stored by then.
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

test('IVAN: a page closed in the middle of a level loses nothing after a pause', async ({
  page,
  context,
}) => {
  await openIvan(page);
  await newGame(page, 'Ben');
  let now = await press(page, '>');
  for (let i = 0; i < 8 && now.context !== 'command'; i++) now = await press(page, 'Space');
  now = await walk(page);
  const { player } = now.ask!.view!;
  const { turn } = now.ask!.status!;
  // Nobody saves: the game is kept by itself.
  await expect.poll(async () => (await ivan(page))!.kept).toBe(now.ask!.wait);

  const next = await comeBack(context, page);
  await next.locator('canvas').first().focus();
  await next.keyboard.press('ArrowDown');
  await next.keyboard.press('Enter');
  const saves = await waitForAsk(next, 'list');
  expect(saves.ask!.ask.entries![0]!.text).toMatch(/Ben_.*AutoSave/);
  await next.keyboard.press('Enter');
  now = await waitForAsk(next, 'command');
  expect(now.ask!.status).toMatchObject({ name: 'Ben', place: 'New Attnam', turn });
  expect(now.ask!.view!.player).toEqual(player);
});

test('IVAN: commands work as the touch controls send them', async ({ page }) => {
  await openIvan(page);
  await newGame(page, 'Cleo');
  expect((await command(page, 'equipment')).ask!.ask.kind).toBe('list');
  expect((await command(page, 'escape')).context).toBe('command');
  expect((await command(page, 'kick')).ask!.ask.kind).toMatch(/direction|command/);
});

test('IVAN: an error in the engine is told, and is not the end of the game', async ({ page, context }) => {
  await openIvan(page);
  await newGame(page, 'Dora');
  await expect.poll(async () => (await ivan(page))!.kept).toBeGreaterThan(0);
  // The next time the engine asks for the time, it gets an error in the middle of what it does.
  const worker = page.workers().at(-1)!;
  await worker.evaluate(() => {
    performance.now = () => {
      throw new WebAssembly.RuntimeError('unreachable');
    };
  });
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('Something went wrong')).toBeVisible();
  await expect(page.getByText(/Continue Game has the game/)).toBeVisible();

  const next = await comeBack(context, page);
  await next.locator('canvas').first().focus();
  await next.keyboard.press('ArrowDown');
  await next.keyboard.press('Enter');
  expect((await waitForAsk(next, 'list')).ask!.ask.entries![0]!.text).toMatch(/Dora_.*AutoSave/);
});
