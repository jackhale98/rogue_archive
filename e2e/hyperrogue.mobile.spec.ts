import { expect, test, type Page } from '@playwright/test';
import { engineMemories } from './memory.ts';
import {
  answer,
  canvasCentre,
  hyperContext,
  hyperDebug,
  openHyperRogue,
  sheet,
  turns,
  waitForContext,
  waitForSheet,
} from './hyperrogue-helpers.ts';

test.describe.configure({ timeout: 300_000 });

async function touchMode(page: Page): Promise<number> {
  return (await hyperDebug(page))?.state?.touchMode ?? -1;
}

test('HyperRogue phone: dock, tap to move, long-press for help, thumb pad', async ({ page }) => {
  await openHyperRogue(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  for (const name of [/^Centre/, /^Overview/, /^Quest/, /^More/])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  // Waiting is the pad's centre; `t` (target the view's centre) only with strong wind.
  await expect(dock.getByRole('button', { name: /^Wait/ })).toHaveCount(0);
  await expect(dock.getByRole('button', { name: /^Target/ })).toHaveCount(0);

  // Tap a cell next to the player: the game moves towards it (as its mobile
  // version). Some directions are blocked by ice walls, so try several.
  const centre = await canvasCentre(page);
  const step = centre.radius * 0.36;
  let before = await turns(page);
  for (let i = 0; i < 8 && (await turns(page)) === before; i++) {
    const angle = (i / 8) * Math.PI * 2;
    await page.touchscreen.tap(centre.x + Math.cos(angle) * step, centre.y + Math.sin(angle) * step);
    await expect
      .poll(() => turns(page), { timeout: 4_000 })
      .toBeGreaterThan(before)
      .catch(() => undefined);
  }
  expect(await turns(page)).toBeGreaterThan(before);

  // Long-press asks the game for help about what is there (its right-click).
  const cdp = await page.context().newCDPSession(page);
  const point = { x: Math.round(centre.x), y: Math.round(centre.y) };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.waitForTimeout(900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitForContext(page, 'dialog');
  // The help is a sheet, in the page's own text.
  await answer(page, /./, 'Close');
  await waitForContext(page, 'map');

  // The thumb pad's centre waits a turn.
  before = await turns(page);
  const pad = page.getByRole('group', { name: 'Movement' });
  await pad.getByRole('button', { name: /^Wait/ }).tap();
  await expect.poll(() => turns(page), { timeout: 10_000 }).toBeGreaterThan(before);
  expect(await hyperContext(page)).toBe('map');
});

test('HyperRogue phone: Inspect makes taps tell about a cell without moving', async ({ page }) => {
  await openHyperRogue(page);
  const dock = page.getByRole('group', { name: 'Actions' });

  // Overview's fan (long-press) offers Inspect: upstream's "touch for info" mode.
  const overview = dock.getByRole('button', { name: 'Overview (o)' });
  const box = (await overview.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const selector = '.dock-button[aria-label="Overview (o)"]';
  await page.dispatchEvent(selector, 'pointerdown', {
    pointerId: 3,
    pointerType: 'touch',
    isPrimary: true,
    clientX: at.x,
    clientY: at.y,
    button: 0,
    buttons: 1,
  });
  const fan = page.getByRole('menu', { name: 'Overview options' });
  await expect(fan).toBeVisible();
  // Released on the button: the fan stays open for a tap.
  await page.dispatchEvent(selector, 'pointerup', {
    pointerId: 3,
    pointerType: 'touch',
    clientX: at.x,
    clientY: at.y,
    button: 0,
  });
  await fan.getByRole('menuitem', { name: /^Inspect/ }).click();
  await expect.poll(() => touchMode(page)).toBe(1);
  const inspect = dock.getByRole('button', { name: /^Inspect/ });
  await expect(inspect).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.hr-hint')).toContainText('Inspect: tap a cell to read about it');

  // A tap next to the player opens the game's help about that cell; no turn passes.
  const centre = await canvasCentre(page);
  const before = await turns(page);
  await page.touchscreen.tap(centre.x + centre.radius * 0.36, centre.y);
  await waitForContext(page, 'dialog');
  expect(await turns(page)).toBe(before);
  await answer(page, /./, 'Close');
  await waitForContext(page, 'map');

  // Still inspecting until switched off; then taps move again.
  await expect(inspect).toHaveAttribute('aria-pressed', 'true');
  await inspect.tap();
  await expect.poll(() => touchMode(page)).toBe(0);
  await expect(dock.getByRole('button', { name: /^Inspect/ })).toHaveCount(0);
  await expect(page.locator('.hr-hint')).toBeHidden();
});

test('HyperRogue phone: the quest screen and a new game by touch', async ({ page }) => {
  await openHyperRogue(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  // A turn passes (the pad's centre waits), so a new game can be told apart.
  await page.getByRole('group', { name: 'Movement' }).getByRole('button', { name: /^Wait/ }).tap();
  await expect.poll(() => turns(page), { timeout: 20_000 }).toBeGreaterThan(0);

  // Quest: the game's own screen (score, its options) as a sheet.
  await dock.getByRole('button', { name: /^Quest/ }).tap();
  await waitForSheet(page, 'Quest status');
  await expect(sheet(page)).toContainText('Your score: 0');
  await answer(page, 'Quest status', /World overview/);
  await waitForSheet(page, 'World overview');
  // A land's help, and from there its orb's.
  await answer(page, 'World overview', /^Icy Land/);
  await waitForSheet(page, 'Icy Land');
  await answer(page, 'Icy Land', 'Orb of Flash');
  await waitForSheet(page, 'Orb of Flash');
  await answer(page, 'Orb of Flash', 'Close');
  await answer(page, 'World overview', 'Back');
  await answer(page, 'Quest status', 'Continue');
  await waitForContext(page, 'map');

  // New game is in Quest's fan.
  const selector = '.dock-button[aria-label="Quest (Esc)"]';
  const box = (await dock.getByRole('button', { name: 'Quest (Esc)' }).boundingBox())!;
  const pointer = { pointerId: 5, pointerType: 'touch', isPrimary: true };
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  await page.dispatchEvent(selector, 'pointerdown', { ...pointer, ...at, button: 0, buttons: 1 });
  const fan = page.getByRole('menu', { name: 'Quest options' });
  await expect(fan).toBeVisible();
  await page.dispatchEvent(selector, 'pointerup', { ...pointer, ...at, button: 0 });
  await fan.getByRole('menuitem', { name: /^New game/ }).click();
  await expect.poll(() => turns(page), { timeout: 30_000 }).toBe(0);
  await waitForContext(page, 'map');
});

test('HyperRogue phone: a value changes step by step and by typing', async ({ page }) => {
  await openHyperRogue(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  await dock.getByRole('button', { name: /^Quest/ }).tap();
  await answer(page, 'Quest status', /Settings/);
  await answer(page, 'Settings', /Interface/);
  await answer(page, 'Interface', /Draw crosshair/);
  await waitForSheet(page, 'Crosshair size');
  await expect(sheet(page)).toContainText('Now 0');
  await answer(page, 'Crosshair size', /^More/);
  await expect(sheet(page)).toContainText(/Now [1-9]/);
  await answer(page, 'Crosshair size', 'Type a value…');
  await sheet(page).getByRole('textbox').fill('25');
  await sheet(page).getByRole('button', { name: 'Set' }).tap();
  await expect(sheet(page)).toContainText('Now 25');
  await answer(page, 'Crosshair size', 'Done');
});

test('HyperRogue phone: menus as the game draws them are a setting', async ({ page }) => {
  await openHyperRogue(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  await page.getByRole('button', { name: 'Menu', exact: true }).tap();
  const menu = page.getByRole('dialog');
  await menu.getByRole('combobox', { name: /^Menus/ }).selectOption({ label: 'As the game draws them' });
  await menu.getByRole('button', { name: 'Back to game' }).tap();
  await dock.getByRole('button', { name: /^Quest/ }).tap();
  await waitForContext(page, 'dialog');
  await expect(sheet(page)).toHaveCount(0);
  // The dock has the way back.
  await dock.getByRole('button', { name: /^Back/ }).tap();
  await waitForContext(page, 'map');
});

test('HyperRogue phone: Orb Strategy mode and the guided tour from the start menu', async ({ page }) => {
  await openHyperRogue(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  const startMenu = async () => {
    await dock.getByRole('button', { name: /^(Quest|Tour menu)/ }).tap();
    await answer(page, /./, /start menu/);
    await waitForSheet(page, 'Welcome to HyperRogue!');
  };
  await startMenu();
  await answer(page, 'Welcome to HyperRogue!', /^Orb Strategy mode/);
  await expect.poll(async () => (await hyperDebug(page))?.state?.orbStrategy).toBe(true);
  await dock.getByRole('button', { name: /^Orbs/ }).tap();
  await answer(page, 'Use an orb', 'Back to the game');

  await startMenu();
  await answer(page, 'Welcome to HyperRogue!', /^Guided tour/);
  await answer(page, 'Introduction', 'Play');
  await waitForContext(page, 'map');
  // (The sheet closing has a Next slide too.)
  await expect(sheet(page)).toHaveCount(0);
  await dock.getByRole('button', { name: /^Next slide/ }).tap();
  await waitForSheet(page, 'Basics of gameplay');
  await answer(page, 'Basics of gameplay', /^Next slide/);
  await answer(page, 'Hyperbolic Soccerball', 'Play');
  await expect(sheet(page)).toHaveCount(0);
  expect((await hyperDebug(page))?.state?.tourSlide).toBe(2);
  // This slide can be seen on a sphere, and back.
  await dock.getByRole('button', { name: /^On a sphere/ }).tap();
  await dock.getByRole('button', { name: /^Back to the slide/ }).tap();
  await expect(dock.getByRole('button', { name: /^Next slide/ })).toBeVisible();
});

test("HyperRogue phone: the game's own quit leaves, and nothing of the engine is kept", async ({ page }) => {
  await openHyperRogue(page);
  await page.getByRole('group', { name: 'Movement' }).getByRole('button', { name: /^Wait/ }).tap();
  await expect.poll(() => turns(page), { timeout: 20_000 }).toBeGreaterThan(0);
  await page
    .getByRole('group', { name: 'Actions' })
    .getByRole('button', { name: /^Quest/ })
    .tap();
  await answer(page, 'Quest status', /Quit/);
  await page.waitForURL(/#\/games\/hyperrogue$/, { timeout: 30_000 });
  await page.evaluate(() => {
    delete (window as unknown as { __rogueArchive?: unknown }).__rogueArchive;
  });
  await expect.poll(() => engineMemories(page), { timeout: 20_000 }).toEqual([]);
});
