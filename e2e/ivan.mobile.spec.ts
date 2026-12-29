import { expect, test, type Page } from '@playwright/test';
import { expectNothingCut } from './cut-text.ts';
import {
  andWait,
  comeBack,
  command,
  createByTaps,
  ivan,
  kindOf,
  openIvan,
  squareAt,
  throughTexts,
  untilKept,
  waitForAsk,
} from './ivan-helpers.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';
import { hidePage, showPage } from './sheets.ts';

test.describe.configure({ timeout: 240_000 });

const dockButton = (page: Page, name: RegExp) =>
  page.getByRole('group', { name: 'Actions' }).getByRole('button', { name }).first();
const tapDock = (page: Page, name: RegExp) => andWait(page, () => dockButton(page, name).tap());

test('IVAN phone: creation, the map, walking, looking, the bag, by taps', async ({ page }) => {
  await openIvan(page);
  await expectNothingCut(page, 'the main menu');
  await page.screenshot({ path: test.info().outputPath('menu.png') });
  let now = await createByTaps(page, 'Ada');
  const band = page.locator('.ivan-band');
  await expect(band).toContainText(/HP \d+\/\d+/);
  await expect(band).toContainText('New Attnam');
  for (const name of [/^Go/, /^Bag/, /^Look/, /^More/]) await expect(dockButton(page, name)).toBeVisible();
  // The first village is known: the game would find nothing to explore.
  await expect(dockButton(page, /^Explore/)).toHaveCount(0);
  await expectNothingCut(page, 'the map');

  // Every square has a whole number of the screen's pixels for each of the game's.
  const [x, y] = now.ask!.view!.player;
  const side = x > 27 ? -1 : 1;
  const here = await squareAt(page, x, y);
  const beside = await squareAt(page, x + side, y);
  const scale = (Math.abs(beside.x - here.x) * (await page.evaluate(() => devicePixelRatio))) / 16;
  expect(scale).toBeCloseTo(Math.round(scale), 3);
  expect(scale).toBeGreaterThan(1);

  // A long press looks; the cursor follows taps, and Done is done.
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('canvas.ivan-canvas')!;
    const init = {
      bubbles: true,
      cancelable: true,
      pointerId: 7,
      pointerType: 'touch',
      isPrimary: true,
      clientX: x,
      clientY: y,
    };
    canvas.dispatchEvent(new PointerEvent('pointerdown', init));
    setTimeout(() => canvas.dispatchEvent(new PointerEvent('pointerup', init)), 900);
  }, beside);
  now = await waitForAsk(page, 'position');
  await expect.poll(async () => (await ivan(page))!.ask!.view!.cursor).toEqual([x + side, y]);
  await expect(band).toContainText('Tap a square to look at it');
  await expect(dockButton(page, /^Who/)).toBeVisible();
  const other = await squareAt(page, x + 2 * side, y + 1);
  await andWait(page, () => page.touchscreen.tap(other.x, other.y));
  expect((await ivan(page))!.ask!.view!.cursor).toEqual([x + 2 * side, y + 1]);
  await expectNothingCut(page, 'looking');
  await tapDock(page, /^Done/);

  // A tap on the map walks: one step, or the way there.
  for (const dy of [0, -1, 1]) {
    const target = await squareAt(page, x + 2 * side, y + dy);
    await page.touchscreen.tap(target.x, target.y);
    await page.waitForTimeout(500);
    now = (await ivan(page))!;
    if (now.ask!.ask.kind !== 'command') now = await command(page, 'escape');
    if (now.ask!.view!.player[0] !== x) break;
  }
  expect(now.ask!.view!.player[0]).not.toBe(x);
  await page.screenshot({ path: test.info().outputPath('map.png') });

  // What the character carries, one thing of it, and what can be done with it.
  await tapDock(page, /^Bag/);
  const dialog = gameSheet(page);
  await expect(dialog).toContainText('Total weight');
  await tapInSheet(page, /encrypted scroll/);
  await expect(dialog).toContainText('for the eyes of the high priest Petrus');
  await expect(dialog).toContainText('Drop item');
  await page.waitForTimeout(300);
  await expectNothingCut(page, 'an item');
  await page.screenshot({ path: test.info().outputPath('item.png') });
  await tapInSheet(page, /Drop item/);
  await throughTexts(page);
  await expect(band).toContainText('Here: an encrypted scroll');
  await tapDock(page, /^Pick up/);
  expect((await ivan(page))!.messages.join(' ')).toContain('An encrypted scroll picked up');

  // Walking on in one direction: the dock says what the game's key is for.
  await tapDock(page, /^Go/);
  await expect(band).toContainText('Where to?');
  await expect(dockButton(page, /^To a place/)).toBeVisible();
  await expectNothingCut(page, 'Go');
  await tapDock(page, /^Cancel/);
  expect((await ivan(page))!.context).toBe('map');
});

test('IVAN phone: every page of the menus is whole, and leads back', async ({ page }) => {
  await createByTaps(page, 'Agnes');
  const dialog = gameSheet(page);
  // The character: what the game's panel has no room for on a phone.
  await page.getByRole('button', { name: /\(character\)/ }).tap();
  for (const text of ['Agnes', 'Torso', 'Arm strength', 'Weapon skills'])
    await expect(dialog).toContainText(text);
  await page.waitForTimeout(300);
  await expectNothingCut(page, 'the character');
  await page.screenshot({ path: test.info().outputPath('character.png') });
  await tapInSheet(page, /^Equipment/);
  await expect(dialog).toContainText('Right hand wielded');
  await expectNothingCut(page, 'the equipment');
  await tapInSheet(page, /^Close/);

  for (const [id, text] of [
    ['history', /You commence your journey/],
    ['options', /Autosave interval/],
    ['help', /Wait a turn/],
    ['pray', /To Whom|not know/],
    ['craft', /./],
    ['swap-menu', /./],
  ] as const) {
    await command(page, id);
    const { ask } = (await ivan(page))!.ask!;
    if (ask.kind === 'command') continue; // (Nothing to craft or to pray to, it says.)
    await expect(dialog).toContainText(text);
    // (The dialog fades in.)
    await page.waitForTimeout(300);
    await expectNothingCut(page, id);
    await page.screenshot({ path: test.info().outputPath(`${id}.png`) });
    if (id === 'options') {
      await expect(dialog).not.toContainText(/Window width|Use sound effects/);
      await tapInSheet(page, /^Starting pet's default name/);
      await waitForAsk(page, 'text');
      await expectNothingCut(page, 'an option');
      await tapInSheet(page, /^Cancel/);
    }
    for (let i = 0; i < 5 && (await ivan(page))!.ask!.ask.kind !== 'command'; i++)
      await tapInSheet(page, /^(Close|Cancel|Continue|Back)$/);
    await waitForAsk(page, 'command');
  }
  await expect(dialog).toHaveCount(0);

  // The whole list of commands, giving up included.
  await dockButton(page, /^More/).tap();
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('button', { name: /Give up this character/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: /Engrave/ })).toBeVisible();
  await expectNothingCut(page, 'the command list');
});

test('IVAN phone: from death to a new game', async ({ page }) => {
  await createByTaps(page, 'Jonas');
  // The colonists are many, and take it ill if one of them is hit.
  const pad = page.getByRole('group', { name: 'Movement' });
  const steps = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const step = (to: string) => andWait(page, () => pad.getByRole('button', { name: `Move ${to} (` }).tap());
  /** Past a dialog, or a message over the map. */
  const on = async () => {
    await page.waitForTimeout(250);
    if (kindOf(await ivan(page)) === 'command') return;
    const button = page.getByRole('button', { name: /^(Continue|No|Close|Cancel)\b/ }).last();
    await andWait(page, () => button.tap());
  };
  const warned = async () => /hostile reaction/.test((await ivan(page))!.prompt ?? '');
  for (let i = 0; i < 80 && !(await warned()); i++) {
    const now = (await ivan(page))!;
    if (kindOf(now) !== 'command') await on();
    else if (now.ask!.scene!.near?.people?.some(({ team }) => !team))
      for (const to of steps) {
        await step(to);
        if (kindOf(await ivan(page)) !== 'command') break;
      }
    else {
      // To the fields, where the banana growers go to and fro.
      const [x, y] = now.ask!.view!.player;
      const by = (from: number, to: number) => Math.max(-3, Math.min(3, to - from)) + ((i * 2) % 5) - 2;
      const there = await squareAt(page, Math.max(0, x + by(x, 6)), y + by(y, 43));
      await andWait(page, () => page.touchscreen.tap(there.x, there.y));
    }
  }
  // The game warns: the button that goes back is there, and leads.
  expect(await warned()).toBe(true);
  await expect(gameSheet(page).getByRole('button', { name: /^No\b/ })).toBeVisible();
  await expectNothingCut(page, 'the warning');
  await page.waitForTimeout(250);
  await tapInSheet(page, /^Yes/);
  const over = async () => /you died/.test((await ivan(page))!.prompt ?? '');
  let fought = false;
  for (let i = 0; i < 400 && !(await over()); i++) {
    const now = (await ivan(page))!;
    if (kindOf(now) !== 'command') {
      await on();
      continue;
    }
    const attack = dockButton(page, /^Attack/);
    if (await attack.count()) {
      if (!fought) await page.screenshot({ path: test.info().outputPath('fight.png') });
      fought = true;
      await expect(page.locator('.ivan-band__facts')).toContainText('beside you');
    }
    // It stands still, and is hit.
    await andWait(page, () => pad.getByRole('button', { name: /^Wait/ }).tap());
  }
  expect(await over()).toBe(true);
  expect(fought).toBe(true);
  expect((await ivan(page))!.messages.join(' ')).toContain('You die');
  const dialog = gameSheet(page);
  await expectNothingCut(page, 'the end');
  await page.screenshot({ path: test.info().outputPath('end.png') });
  // What the character had can be seen once more, and the end leads to the scores and the menu.
  await tapInSheet(page, /inventory/i);
  await expect(dialog).toContainText('encrypted scroll');
  await tapInSheet(page, /^(Close|Continue)$/);
  await tapInSheet(page, /End the game/);
  for (let i = 0; i < 6 && (await ivan(page))!.ask!.ask.kind !== 'menu'; i++) {
    await page.waitForTimeout(300);
    await expectNothingCut(page, 'after the end');
    await tapInSheet(page, /^(Continue|Close)$/);
  }
  await waitForAsk(page, 'menu');
  // Nothing of the dead character is left to go on with, but for its score.
  await expect(dialog.getByRole('button', { name: /^Continue game/ })).toHaveCount(0);
  await tapInSheet(page, /^High scores/);
  await expect(dialog).toContainText(/Jonas/);
  await expect(dialog).toContainText(/Number 1, -?\d+ points/);
  await expectNothingCut(page, 'the scores');
  await page.screenshot({ path: test.info().outputPath('scores.png') });
  await tapInSheet(page, /^(Continue|Close)$/);
  await waitForAsk(page, 'menu');
  await tapInSheet(page, /^New game/);
  await waitForAsk(page, 'text');
});

test('IVAN phone: hidden and then closed, the game goes on from there', async ({ page, context }) => {
  await createByTaps(page, 'Ivy');
  await tapDock(page, /^Bag/);
  const before = (await ivan(page))!;
  await hidePage(page);
  await page.waitForTimeout(600);
  // Coming back finds everything as it was ...
  await showPage(page);
  expect((await ivan(page))!.ask).toEqual(before.ask);
  await tapInSheet(page, /^Close/);
  const { ask } = await untilKept(page);
  await hidePage(page);
  // ... and so does a new page, at once, on the map.
  const next = await comeBack(context, page);
  await expect(gameSheet(next)).toHaveCount(0);
  expect((await ivan(next))!.ask!.status).toEqual(ask!.status);
  expect((await ivan(next))!.ask!.view!.player).toEqual(ask!.view!.player);
  expect((await ivan(next))!.problem).toBeNull();
  await expect(dockButton(next, /^Bag/)).toBeVisible();
});

test('IVAN phone: the menus as the game draws them can be used by touch', async ({ page }) => {
  await page.goto('?debug=1#/games/ivan');
  await page.getByRole('combobox', { name: /^Menus/ }).selectOption({ label: 'As the game draws them' });
  await openIvan(page);
  await expect(gameSheet(page)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('drawn-menu.png') });
  await tapDock(page, /^Choose|^Enter/);
  // The name the game proposes will do.
  await waitForAsk(page, 'text');
  await tapDock(page, /^Choose|^Enter/);
  for (let i = 0; i < 8 && (await ivan(page))!.ask!.ask.kind === 'page'; i++)
    await tapDock(page, /^Go on|^Space/);
  await waitForAsk(page, 'command');
  await tapDock(page, /^Bag/);
  await waitForAsk(page, 'list');
  await expect(gameSheet(page)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('drawn-bag.png') });
  await tapDock(page, /^Back|^Esc/);
  await waitForAsk(page, 'command');
});
