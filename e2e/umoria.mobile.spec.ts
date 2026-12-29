import { expect, test, type Page } from '@playwright/test';
import { expectNothingCut } from './cut-text.ts';
import { dockOf, sendKeys } from './late-game.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';
import { hidePage, showPage } from './sheets.ts';
import {
  andWait,
  comeBack,
  createByTaps,
  openUmoria,
  send,
  settled,
  squareAt,
  umoria,
  untilKept,
  waitForContext,
  wizard,
  type Umoria,
} from './umoria-helpers.ts';

test.describe.configure({ timeout: 240_000 });

const dockButton = (page: Page, name: RegExp) =>
  page.getByRole('group', { name: 'Actions' }).getByRole('button', { name }).first();
const tapDock = async (page: Page, name: RegExp): Promise<void> => {
  await dockButton(page, name).tap();
  await page.waitForTimeout(300);
};

/** The dialog with this title is open, whole, and ready for taps. */
async function dialog(page: Page, title: string | RegExp, name = String(title)): Promise<void> {
  await expect(gameSheet(page).getByRole('heading', { level: 2 }).first()).toHaveText(title);
  await settled(page);
  await expectNothingCut(page, name);
  await page.screenshot({
    path: test.info().outputPath(`${name.replace(/\W+/g, '-').toLowerCase()}.png`),
  });
}

const arrived = async (page: Page): Promise<Umoria> => {
  await expect.poll(async () => (await umoria(page))!.walking).toBe(false);
  return (await umoria(page))!;
};

test('Umoria phone: creation, the town, walking, looking, the pack, by taps', async ({ page }) => {
  await openUmoria(page);
  await expectNothingCut(page, 'the start screen');
  let now = await createByTaps(page, 'Ada', { seed: 5 });
  const band = page.locator('.umoria-band');
  await expect(band).toContainText(/HP \d+\/\d+/);
  await expect(band).toContainText('Town');
  // What was said before the first turn needs no tap.
  await expect(band).toContainText('You can learn some new spells now.');
  for (const name of [/^Learn/, /^Shops/, /^To stairs/, /^Bag/, /^Look/, /^More/])
    await expect(dockButton(page, name)).toBeVisible();
  await expectNothingCut(page, 'the map');
  await page.screenshot({ path: test.info().outputPath('town.png') });

  // A tap farther away walks there; one beside the character is a step.
  const [x, y] = now.ask!.scene!.at;
  const tap = async (toX: number, toY: number) => {
    const at = await squareAt(page, toX, toY);
    await andWait(page, () => page.touchscreen.tap(at.x, at.y));
    return (await arrived(page)).ask!.scene!.at;
  };
  expect(await tap(x - 3, y)).toEqual([x - 3, y]);
  expect(await tap(x - 3, y - 1)).toEqual([x - 3, y - 1]);

  // A long press looks that way.
  const wall = await squareAt(page, x + 1, y);
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.play canvas')!;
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
  }, wall);
  await page.waitForTimeout(1200);
  for (let i = 0; i < 12 && (await umoria(page))!.context === 'look'; i++) {
    await expectNothingCut(page, 'looking');
    await tapDock(page, /^(Next|Done)/);
  }
  await waitForContext(page, 'map');

  // A spell to learn, and what can be done with a thing that is carried.
  await tapDock(page, /^Learn/);
  await dialog(page, /Learn which spell/);
  await tapInSheet(page, /Magic Missile/);
  await waitForContext(page, 'map');
  await expect(dockButton(page, /^Learn/)).toHaveCount(0);
  await expect(dockButton(page, /^Cast/)).toBeVisible();
  await tapDock(page, /^Bag/);
  await dialog(page, 'What you carry');
  await tapInSheet(page, /Wooden Torches/);
  await dialog(page, /Wooden Torches/, 'an item');
  await tapInSheet(page, /Wear/);
  now = await waitForContext(page, 'map');
  expect(now.ask!.scene!.worn.map(({ text }) => text).join()).toContain('Wooden Torch');
  // The book's spells can be read without casting one.
  await tapDock(page, /^Bag/);
  await tapInSheet(page, /Beginners-Magick/);
  await dialog(page, /Beginners-Magick/, 'a book');
  await tapInSheet(page, /^Back/);
  await tapInSheet(page, /^Close/);
  await waitForContext(page, 'map');
});

test('Umoria phone: a shop, and a bargain in a few taps', async ({ page }) => {
  await createByTaps(page, 'Bela', { race: 'Human', class: 'Warrior', seed: 7 });
  for (let i = 0; i < 25 && (await umoria(page))!.context !== 'store'; i++) {
    // The walk there stops whenever somebody comes near.
    if (await dockButton(page, /^Enter/).count()) await tapDock(page, /^Enter/);
    else {
      await tapDock(page, /^Shops/);
      await tapInSheet(page, /General Store/);
    }
    await arrived(page);
  }
  let now = await waitForContext(page, 'store');
  await dialog(page, 'General Store');
  const { gold } = now.ask!.status!;
  const lamps = (at: Umoria) => at.ask!.scene!.pack.filter(({ text }) => /Brass Lantern/.test(text)).length;
  expect(lamps(now)).toBe(0);
  await tapInSheet(page, /Brass Lantern/);
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(300);
    now = (await umoria(page))!;
    const { ask } = now.ask!;
    if (now.context === 'store') break;
    if (ask.kind === 'haggle') {
      await dialog(page, /Brass Lantern/, 'a bargain');
      // One offer, and then what is asked: nobody has to haggle.
      await tapInSheet(page, i === 0 || ask.last === undefined ? /^Offer/ : /^Pay/);
    } else await tapInSheet(page, /^(Yes|Continue)/);
  }
  now = await waitForContext(page, 'store');
  expect(lamps(now)).toBe(1);
  expect(now.ask!.status!.gold).toBeLessThan(gold);
  await tapInSheet(page, /^Leave|^Close/);
  await waitForContext(page, 'map');
});

test('Umoria phone: every page of the menus is whole, and leads back', async ({ page }) => {
  await createByTaps(page, 'Cora', { seed: 5 });
  // The status band leads to the character.
  await page.getByRole('button', { name: /\(character\)/ }).tap();
  await dialog(page, 'Cora', 'the character');
  for (const text of ['Half-Elf', 'Strength', 'Saving Throw', 'Your mother was a Grey-Elf'])
    await expect(gameSheet(page)).toContainText(text);
  await tapInSheet(page, /^Close/);

  for (const [id, title, text] of [
    ['help', 'Keys', /Aim and fire a wand/],
    ['version', 'Umoria', /Michael R\. Cook/],
    ['licence', 'Licence', /GNU GENERAL PUBLIC LICENSE/],
    ['options', 'Options', /Rogue like commands/],
    ['messages', 'Last messages', /You can learn some new spells/],
    ['identify', /./, /./],
    ['drop', /./, /Rations of Food/],
    ['throw', /./, /Dagger/],
    ['rest', /Rest for how long/, /Until you are whole/],
    ['count', /How many times/, /repeated/],
    ['inscribe', /./, /Dagger/],
    ['equipment', /./, /./],
  ] as const) {
    await send(page, id);
    await page.waitForTimeout(400);
    if ((await umoria(page))!.context === 'map') continue; // (Nothing is worn, it says.)
    await dialog(page, title, id);
    await expect(gameSheet(page)).toContainText(text);
    await tapInSheet(page, /^(Close|Back|Cancel)$/);
    await waitForContext(page, 'map');
  }

  // Both key sets: the buttons show the keys of the one in use.
  await send(page, 'options');
  await dialog(page, 'Options', 'options again');
  await tapInSheet(page, /Rogue like commands/);
  await expect(gameSheet(page).getByRole('button', { name: /Rogue like commands/ })).toContainText('Yes');
  await tapInSheet(page, /^Close/);
  await tapDock(page, /^More/);
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('button', { name: /Quit|Give up/ }).first()).toBeVisible();
  await expect(menu.getByRole('button', { name: /^Tunnel|Dig/ }).first()).toBeVisible();
  await expectNothingCut(page, 'the command list');
  await page.keyboard.press('Escape');

  // The whole level, and another part of it.
  await send(page, 'map');
  await waitForContext(page, 'level');
  await expectNothingCut(page, 'the whole level');
  await tapDock(page, /^Close/);
  await send(page, 'locate');
  await waitForContext(page, 'locate');
  await expectNothingCut(page, 'another part');
  await tapDock(page, /^Done/);
  await waitForContext(page, 'map');
});

test('Umoria phone: from a fight to death, and to a new game', async ({ page }) => {
  await createByTaps(page, 'Dan', { seed: 5 });
  await tapDock(page, /^Learn/);
  await tapInSheet(page, /Magic Missile/);
  await waitForContext(page, 'map');
  await dockButton(page, /^Light/).tap();
  await expect.poll(async () => (await umoria(page))!.ask!.scene!.worn.length).toBe(1);
  // The game's wizard mode takes him down, and brings him company.
  await wizard(page, { depth: 12 });
  for (let i = 0; i < 6 && !(await dockOf(page)).some((name) => /^Attack/.test(name)); i++) {
    await sendKeys(page, '^U');
    await page.waitForTimeout(200);
  }
  await expect(page.locator('.umoria-band')).toContainText('beside you');
  await expect(dockButton(page, /^Magic Missile/)).toBeVisible();
  await expectNothingCut(page, 'a fight');
  await page.screenshot({ path: test.info().outputPath('fight.png') });
  await tapDock(page, /^Magic Missile/);

  // Then he only stands there.
  const over = async () => Boolean((await umoria(page))!.ask?.dead);
  const wait = page.getByRole('group', { name: 'Movement' }).getByRole('button', { name: /^Stay|^Wait/ });
  for (let i = 0; i < 400 && !(await over()); i++) {
    if ((await umoria(page))!.context === 'map') {
      if (i % 25 === 24) await sendKeys(page, '^U');
      await wait.tap();
      await page.waitForTimeout(30);
    } else if (await gameSheet(page).count()) await tapInSheet(page, /^(Continue|Close|Back|Cancel|No)\b/);
    else await tapDock(page, /^(Continue|Cancel|Close|Done)/);
  }
  expect(await over()).toBe(true);

  // The tomb, who he was, what he carried, the scores; and the next one can start.
  let seen = '';
  for (let i = 0; i < 20 && (await umoria(page))!.context !== 'start'; i++) {
    await page.waitForTimeout(300);
    const sheet = gameSheet(page);
    if (await sheet.count()) {
      seen += await sheet.innerText();
      await expectNothingCut(page, `after death, ${i}`);
      await page.screenshot({ path: test.info().outputPath(`death-${i}.png`) });
      // (The button that goes on is the last one.)
      await sheet.locator('.game-sheet__actions button').last().tap();
    } else if ((await umoria(page))!.context !== 'start') await tapDock(page, /^(Continue|Close)/);
  }
  expect(seen).toContain('Dan');
  expect(seen).toMatch(/Killed on level 12 by/);
  expect(seen).toContain('Rations of Food');
  await waitForContext(page, 'start');
  const start = page.locator('.ra-start');
  await expect(start).toContainText('Dan’s story is over');
  await expectNothingCut(page, 'the start screen after a death');
  await page.locator('.ra-start__input').fill('Eva');
  await start.getByRole('button', { name: 'Start', exact: true }).tap();
  await dialog(page, /race/, 'the next one');
});

test('Umoria phone: hidden and then closed, the game goes on from there', async ({ page, context }) => {
  await createByTaps(page, 'Ivy', { seed: 5 });
  await tapDock(page, /^Bag/);
  const before = (await umoria(page))!;
  await hidePage(page);
  await page.waitForTimeout(600);
  // Coming back finds everything as it was ...
  await showPage(page);
  expect((await umoria(page))!.ask).toEqual(before.ask);
  await tapInSheet(page, /^Close/);
  await dockButton(page, /^Light/).tap();
  await expect.poll(async () => (await umoria(page))!.ask!.scene!.worn.length).toBe(1);
  await hidePage(page);
  const { ask } = await untilKept(page);
  // ... and so does a new page, at once, on the map.
  const next = await comeBack(context, page);
  await expect(gameSheet(next)).toHaveCount(0);
  const after = (await umoria(next))!;
  expect(after.ask!.status).toEqual(ask!.status);
  expect(after.ask!.scene!.at).toEqual(ask!.scene!.at);
  // (Opening a saved game begins a turn, as it always did: the torch burns on.)
  expect(after.ask!.scene!.worn.map(({ text }) => text)).toEqual([expect.stringMatching(/Wooden Torch/)]);
  expect(after.problem).toBeNull();
  await expect(dockButton(next, /^Bag/)).toBeVisible();
});

test('Umoria phone: the menus as the game draws them can be used by touch', async ({ page }) => {
  await page.goto('?debug=1#/games/umoria');
  await page.getByRole('combobox', { name: /^Menus/ }).selectOption({ label: 'As the game draws them' });
  await openUmoria(page);
  await page.locator('.ra-start__input').fill('Jo');
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  for (const name of [/Continue/, /Half-Elf/, /Female/, /Keep these/, /Mage/, /Play/]) {
    await expect(dockButton(page, name)).toBeVisible();
    await expect(gameSheet(page)).toHaveCount(0);
    await tapDock(page, name);
  }
  await waitForContext(page, 'map');
  await tapDock(page, /^Bag/);
  await waitForContext(page, 'gear');
  await expect(gameSheet(page)).toHaveCount(0);
  await expectNothingCut(page, 'the pack as drawn');
  await page.screenshot({ path: test.info().outputPath('drawn-pack.png') });
  await tapDock(page, /Wear/);
  await andWait(page, () => tapDock(page, /Torch/));
  // As in the original, the lists stay open; and if somebody has moved in view meanwhile,
  // the game first asks "Continuing with inventory command?".
  await expect(async () => {
    if ((await umoria(page))!.context !== 'map') await dockButton(page, /^Back/).tap({ timeout: 2000 });
    expect((await umoria(page))!.context).toBe('map');
  }).toPass();
  expect((await umoria(page))!.ask!.scene!.worn).toHaveLength(1);
});
