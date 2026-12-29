import { expect, test } from '@playwright/test';
import { command, ivan, openIvan, waitForAsk } from './ivan-helpers.ts';

test.describe.configure({ timeout: 180_000 });

type DebugWindow = {
  __rogueArchive: {
    adapter: { debug: { squareToClient(x: number, y: number): { x: number; y: number } | null } };
  };
};

test('IVAN on a phone: the map in whole pixels around the character, buttons and taps', async ({ page }) => {
  await openIvan(page);
  await page.getByRole('button', { name: /^Enter/ }).tap();
  await waitForAsk(page, 'text');
  // The name the game proposes will do.
  await page.getByRole('button', { name: /^Enter/ }).tap();
  await waitForAsk(page, 'page');
  while ((await ivan(page))!.context === 'page') await command(page, 'space');
  await waitForAsk(page, 'command');

  let now = await command(page, 'descend');
  expect(now.ask!.status!.place).toBe('New Attnam');
  // The window is large enough to hold the whole village.
  expect(now.ask!.view!.area).toEqual([55, 55]);
  const squareAt = (x: number, y: number) =>
    page.evaluate(
      ([x, y]) => (window as unknown as DebugWindow).__rogueArchive.adapter.debug.squareToClient(x!, y!),
      [x, y],
    );
  const [x, y] = now.ask!.view!.player;
  const here = (await squareAt(x, y))!;
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  const side = x > 27 ? -1 : 1;
  const beside = (await squareAt(x + side, y))!;
  const scale = (Math.abs(beside.x - here.x) * ratio) / 16;
  expect(scale).toBeCloseTo(Math.round(scale), 3);
  expect(scale).toBeGreaterThan(1);

  // A tap on the map walks: one step, or the way there.
  for (const dy of [0, -1, 1]) {
    const target = (await squareAt(x + 2 * side, y + dy))!;
    await page.touchscreen.tap(target.x, target.y);
    await page.waitForTimeout(500);
    now = await waitForAsk(page, 'command');
    if (now.ask!.view!.player[0] !== x) break;
  }
  expect(now.ask!.view!.player[0]).not.toBe(x);
  await page.screenshot({ path: test.info().outputPath('phone.png') });

  await page.getByRole('button', { name: /^Bag/ }).tap();
  await waitForAsk(page, 'list');
  await page.getByRole('button', { name: /^Esc/ }).tap();
  await waitForAsk(page, 'command');
});
