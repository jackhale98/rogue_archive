import { expect, test, type Page } from '@playwright/test';
import { expectNothingCut } from './cut-text.ts';
import { dockOf, sendKeys } from './late-game.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';
import { hidePage, showPage } from './sheets.ts';
import {
  andWait,
  backToMap,
  comeBack,
  command,
  createByTaps,
  nlarn,
  openNLarn,
  pack,
  sendCommand,
  settled,
  squareAt,
  travel,
  untilKept,
  waitForContext,
  wizard,
} from './nlarn-helpers.ts';

test.describe.configure({ timeout: 240_000 });

const dockButton = (page: Page, name: RegExp) =>
  page.getByRole('group', { name: 'Actions' }).getByRole('button', { name }).first();
/** Taps a button of the dock, and returns once the game or the page has done it. */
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

test('NLarn phone: creation, the town, travelling, looking, the pack, by taps', async ({ page }) => {
  await openNLarn(page);
  await expectNothingCut(page, 'the start screen');
  let now = await createByTaps(page, 'Ada', { seed: 5 });
  const band = page.locator('.nlarn-band');
  await expect(band).toContainText(/HP \d+\/\d+/);
  await expect(band).toContainText('Town');
  await expect(band).toContainText(/29\d\smobuls/);
  for (const name of [/^To the caverns/, /^Places/, /^Enter/, /^Run/, /^Bag/, /^Look/, /^More/])
    await expect(dockButton(page, name)).toBeVisible();
  await expectNothingCut(page, 'the map');
  await page.screenshot({ path: test.info().outputPath('town.png') });

  // A tap farther away travels there; one beside the character is a step.
  const [x, y] = now.ask!.scene!.at;
  const tap = async (toX: number, toY: number) => {
    const at = await squareAt(page, toX, toY);
    return (await andWait(page, () => page.touchscreen.tap(at.x, at.y))).ask!.scene!.at;
  };
  expect(await tap(x, y - 1)).toEqual([x, y - 1]);
  expect(await tap(x, y - 2)).toEqual([x, y - 2]);
  await tap(x - 6, y - 2);
  await backToMap(page);
  expect((await nlarn(page))!.ask!.scene!.at[0]).toBeLessThan(x);

  // A long press opens the game's menu for the square.
  const there = await squareAt(page, ...(await nlarn(page))!.ask!.scene!.at);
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
  }, there);
  await dialog(page, 'What to do here');
  await tapInSheet(page, /^Close/);
  await waitForContext(page, 'map');

  // Looking goes on until it is ended; a tap says what is there.
  await tapDock(page, /^Look/);
  await waitForContext(page, 'look');
  const wall = await squareAt(page, x + 1, y);
  now = await andWait(page, () => page.touchscreen.tap(wall.x, wall.y));
  expect(now.context).toBe('look');
  expect(now.ask!.ask).toMatchObject({ at: [x + 1, y] });
  await expectNothingCut(page, 'looking');
  await tapDock(page, /^Done/);
  await waitForContext(page, 'map');

  // What can be done with a thing that is carried.
  await tapDock(page, /^Bag/);
  await dialog(page, 'Inventory');
  await tapInSheet(page, /dagger/);
  await dialog(page, /dagger/, 'an item');
  await expect(gameSheet(page).getByRole('button', { name: /Throw/ })).toBeVisible();
  await tapInSheet(page, /Unequip/);
  // (The game goes on with its list, as in the original.)
  now = await backToMap(page);
  expect((await pack(page)).find(({ text }) => /dagger/.test(text))!.worn).toBeFalsy();

  // The places of the town, and there without another tap.
  await tapDock(page, /^Places/);
  await dialog(page, 'Travel to');
  await tapInSheet(page, /[Bb]ank/);
  await waitForContext(page, 'map');
  const bank = now.ask!.scene!.landmarks.find(({ what }) => what === 'LS_BANK')!;
  for (let i = 0; i < 8 && String((await nlarn(page))!.ask!.scene!.at) !== `${bank.x},${bank.y}`; i++)
    if (await dockButton(page, /^Go on/).count()) await tapDock(page, /^Go on/);
  expect((await nlarn(page))!.ask!.scene!.at).toEqual([bank.x, bank.y]);
  await expect(dockButton(page, /^Enter/)).toBeVisible();
});

test('NLarn phone: every building of the town', async ({ page }) => {
  await createByTaps(page, 'Bela', { seed: 7 });
  await wizard(page, { gold: 3 });

  await travel(page, 'LS_BANK');
  await tapDock(page, /^Enter/);
  await dialog(page, /[Bb]ank/, 'the bank');
  await tapInSheet(page, /[Ww]ithdraw/);
  await waitForContext(page, 'count');
  await dialog(page, /./, 'how much');
  await gameSheet(page).getByRole('textbox').fill('1200');
  await andWait(page, () => tapInSheet(page, /^OK/));
  await backToMap(page);
  // (The shops take it from the bank, too.)
  const wealth = async () => {
    const { gold, account } = (await nlarn(page))!.ask!.status!;
    return { gold, both: gold + account };
  };
  const rich = await wealth();
  expect(rich.gold).toBe(1200);

  await travel(page, 'LS_DNDSTORE');
  await tapDock(page, /^Enter/);
  await dialog(page, /DND/, 'the store greets');
  await tapInSheet(page, /^Continue/);
  await waitForContext(page, 'list');
  await dialog(page, /./, 'the store');
  await tapInSheet(page, /scrolls? of teleportation/i);
  await dialog(page, /teleportation/i, 'a thing for sale');
  await tapInSheet(page, /^Buy/);
  for (let i = 0; i < 4 && (await nlarn(page))!.context !== 'list'; i++) {
    await settled(page);
    await tapInSheet(page, /^(OK|Yes|Close)/);
  }
  await settled(page);
  await tapInSheet(page, /^Close/);
  await backToMap(page);
  expect((await pack(page)).map(({ what }) => what)).toContain('ST_TELEPORT');
  expect((await wealth()).both).toBeLessThan(rich.both);
  // Whoever has been in is not sent in again at once.
  await expect(dockButton(page, /^Enter/)).not.toHaveClass(/primary/);

  for (const [what, name] of [
    ['LS_TRADEPOST', 'the trading post'],
    ['LS_LRS', 'the tax office'],
    ['LS_SCHOOL', 'the school'],
    ['LS_MONASTERY', 'the monastery'],
    ['LS_HOME', 'home'],
  ] as const) {
    await travel(page, what);
    await tapDock(page, /^Enter/);
    // Each of its dialogs, up to the first choice.
    for (let i = 0; i < 5 && (await nlarn(page))!.context !== 'map'; i++) {
      await dialog(page, /./, `${name} ${i}`);
      const now = (await nlarn(page))!;
      expect(['message', 'menu', 'list', 'yesno']).toContain(now.context);
      await andWait(page, () => tapInSheet(page, /^(Continue|Close|No|Cancel)$/));
    }
    await waitForContext(page, 'map');
  }
});

test('NLarn phone: every page of the menus is whole, and leads back', async ({ page }) => {
  await createByTaps(page, 'Cora', { build: 'Smart', seed: 1 });
  // The status band leads to the character.
  await page.getByRole('button', { name: /\(character\)/ }).tap();
  await dialog(page, 'Cora', 'the character');
  for (const text of ['Hit points', 'Strength', 'Time left', 'Carries'])
    await expect(gameSheet(page)).toContainText(text);
  await tapInSheet(page, /^Close/);

  for (const [id, title, text] of [
    ['help', /Help/, /Right-click|right button|mouse/],
    ['settings', 'Configure game defaults', /Character name/],
    ['history', 'Message history', /Welcome to NLarn/],
    ['worn', 'Worn equipment', /leather armour/],
    ['identified', 'Identified items', /./],
    ['landmarks', 'Discovered landmarks', /./],
    ['scores', 'NLarn Hall of Fame', /./],
    ['auto-pickup', 'What you pick up as you walk', /Coins/],
    ['here', 'What to do here', /./],
    ['places', 'Travel to', /[Bb]ank/],
    ['take-off', /take off/, /leather armour/],
    ['throw', /throw/, /dagger/],
    ['quit', /quit/, /No/],
  ] as const) {
    await sendCommand(page, id);
    await dialog(page, title, id);
    await expect(gameSheet(page)).toContainText(text);
    await tapInSheet(page, /^(Close|Back|Cancel|Done|No)$/);
    await waitForContext(page, 'map');
  }

  // These answer in the log.
  for (const [id, text] of [
    ['version', '0.8.1'],
    ['account', 'bank account'],
    ['taxes', 'taxes'],
    ['cast', 'spells'],
  ] as const) {
    expect((await command(page, id)).context).toBe('map');
    await expect(page.locator('.nlarn-band')).toContainText(text);
  }

  // What is picked up on the way: several at a time, and it stays open for them.
  await command(page, 'auto-pickup');
  await dialog(page, 'What you pick up as you walk', 'pickup again');
  const gems = gameSheet(page).getByRole('checkbox', { name: /Gems/ });
  const before = await gems.getAttribute('aria-checked');
  await andWait(page, () => gems.tap());
  await expect(gems).not.toHaveAttribute('aria-checked', before!);
  await tapInSheet(page, /^Done/);
  await waitForContext(page, 'map');

  // The list of all commands.
  await tapDock(page, /^More/);
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('button', { name: /Give up/ }).first()).toBeVisible();
  await expect(menu.getByRole('button', { name: /Desecrate/ }).first()).toBeVisible();
  await expectNothingCut(page, 'the command list');
  await page.keyboard.press('Escape');
});

test('NLarn phone: from a fight to death, and to a new game', async ({ page }) => {
  // Somebody who is no fighter, without armour, goes down to the caverns.
  await createByTaps(page, 'Dan', { build: 'Smart', seed: 3 });
  await tapDock(page, /^Bag/);
  await settled(page);
  await tapInSheet(page, /leather armour/);
  await tapInSheet(page, /Unequip/);
  await expect.poll(async () => (await nlarn(page))!.ask!.status!.ac).toBe(0);
  if (await gameSheet(page).count()) await tapInSheet(page, /^Close/);
  const map = async () => (await nlarn(page))!.ask!.status!.map;
  await tapDock(page, /^To the caverns/);
  for (let i = 0; i < 10 && (await map()) === 0; i++) await tapDock(page, /^(Down|Go on|To the caverns)/);
  expect(await map()).toBe(1);
  await expect(page.locator('.nlarn-band')).toContainText('Caverns 1');

  // There she only stands.
  const wait = page.getByRole('group', { name: 'Movement' }).getByRole('button', { name: /^Stay|^Wait/ });
  let fought = false;
  let over = false;
  for (let i = 0; i < 400 && !over; i++) {
    const { context, ask } = (await nlarn(page))!;
    over = ask!.dead === true;
    if (over) break;
    if (context === 'map') {
      if (!fought && ask!.scene!.monsters.length > 0) {
        fought = true;
        await expect(page.locator('.nlarn-band')).toContainText(/\d steps?|beside you/);
        await expect(dockButton(page, /^Rest/)).toHaveCount(0);
        await expectNothingCut(page, 'a fight');
        await page.screenshot({ path: test.info().outputPath('fight.png') });
      }
      await andWait(page, () => wait.tap());
    } else if (await gameSheet(page).count()) await tapInSheet(page, /^(Continue|Close|Cancel)\b/);
  }
  expect(fought).toBe(true);
  expect(over).toBe(true);

  // How it ended, a memorial for her, and the next one can start.
  let seen = '';
  for (let i = 0; i < 12 && (await nlarn(page))!.context !== 'start'; i++) {
    const sheet = gameSheet(page);
    await expect(sheet.or(page.locator('.ra-start:not([hidden])')).first()).toBeVisible();
    if (await sheet.count()) {
      await settled(page);
      seen += await sheet.innerText();
      await expectNothingCut(page, `after death, ${i}`);
      await page.screenshot({ path: test.info().outputPath(`death-${i}.png`) });
      await tapInSheet(page, /^(Yes|OK|Continue|Close)/);
    }
  }
  expect(seen).toMatch(/Dan \(f\), killed on level D1/);
  expect(seen).toContain('It is drawn in the memorial file.');
  expect(seen).toContain('memorial file');
  await waitForContext(page, 'start');
  const start = page.locator('.ra-start');
  await expect(start).toContainText('Dan’s story is over');
  await expect(start.getByRole('button', { name: /^Dan/ })).toHaveCount(0);
  await expectNothingCut(page, 'the start screen after a death');
  await page.locator('.ra-start__input').fill('Eva');
  await start.getByRole('button', { name: 'Start', exact: true }).tap();
  await dialog(page, /Welcome/, 'the next one');
});

test('NLarn phone: hidden and then closed, the game goes on from there', async ({ page, context }) => {
  // The first turn of a new character is stored at once.
  await createByTaps(page, 'Ivy', { seed: 5 });
  await untilKept(page);
  await tapDock(page, /^Bag/);
  const before = (await nlarn(page))!;
  expect(before.context).toBe('list');
  await hidePage(page);
  await page.waitForTimeout(600);
  // Coming back finds everything as it was ...
  await showPage(page);
  expect((await nlarn(page))!.ask).toEqual(before.ask);
  await settled(page);
  await tapInSheet(page, /^Close/);
  await waitForContext(page, 'map');
  await andWait(page, () => sendKeys(page, '8'));
  await hidePage(page);
  const { ask } = await untilKept(page);
  // ... and so does a new page, at once, on the map.
  const next = await comeBack(context, page);
  await expect(gameSheet(next)).toHaveCount(0);
  const after = (await nlarn(next))!;
  expect(after.ask!.status).toEqual(ask!.status);
  expect(after.ask!.scene!.at).toEqual(ask!.scene!.at);
  expect(after.ask!.scene!.pack).toEqual(ask!.scene!.pack);
  expect(after.problem).toBeNull();
  await expect(dockButton(next, /^Bag/)).toBeVisible();
});

test('NLarn phone: the menus as the game draws them can be used by touch', async ({ page }) => {
  await page.goto('?debug=1#/games/nlarn');
  await page.getByRole('combobox', { name: /^Menus/ }).selectOption({ label: 'As the game draws them' });
  await openNLarn(page);
  await page.locator('.ra-start__input').fill('Jo');
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  for (const name of [/Continue/, /Female/, /Tough/]) {
    await expect(dockButton(page, name)).toBeVisible();
    await expect(gameSheet(page)).toHaveCount(0);
    await tapDock(page, name);
  }
  await waitForContext(page, 'map');
  await tapDock(page, /^Bag/);
  await waitForContext(page, 'list');
  await expect(gameSheet(page)).toHaveCount(0);
  await expectNothingCut(page, 'the pack as drawn');
  await page.screenshot({ path: test.info().outputPath('drawn-pack.png') });
  // The first thing is selected: the armour comes off.
  const worn = async () => (await pack(page)).filter((item) => item.worn).length;
  const both = await worn();
  await andWait(page, () => tapDock(page, /^u /));
  await expect(async () => {
    if ((await nlarn(page))!.context !== 'map') await tapDock(page, /^Back/);
    expect((await nlarn(page))!.context).toBe('map');
  }).toPass();
  expect(await worn()).toBe(both - 1);
  expect((await dockOf(page)).join()).toContain('Bag');
});
