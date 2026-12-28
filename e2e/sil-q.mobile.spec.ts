import { expect, test } from '@playwright/test';
import {
  cellToClient,
  createByTaps,
  hidePage,
  openSil,
  pastMore,
  playerCell,
  screenText,
  sendCommand,
  sheet,
  showPage,
  silContext,
  silState,
  tapSheet,
  waitForContext,
} from './sil-q-helpers.ts';

test.describe.configure({ timeout: 240_000 });

test('Sil-Q phone: title buttons, creation by tap, item prompt, continue a saved character', async ({
  page,
}) => {
  await openSil(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  // The title menu's choices are large buttons.
  for (const name of [/Tutorial/, /New character/, /Open saved character/])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  await dock.getByRole('button', { name: /New character/ }).tap();
  // Creation's menus take arrow keys: the pad is shown.
  await expect(page.getByRole('group', { name: 'Movement' })).toBeVisible();
  const labels = () => dock.locator('.dock-button').allInnerTexts();
  const tapLead = async (name: string | RegExp, then: RegExp) => {
    await dock.getByRole('button', { name }).tap();
    await expect.poll(() => screenText(page)).toMatch(then);
  };
  // Race: the races in order, a random choice, then OK nearest the thumb (last).
  await expect.poll(() => screenText(page)).toMatch(/a\) Noldor/);
  await expect
    .poll(async () => (await labels()).map((label) => label.split('\n')[0]))
    .toEqual(['a) Noldor', 'b) Sindar', 'c) Naugrim', 'd) Edain', 'Random', 'Options', 'Start over', 'OK']);
  await tapLead(/^OK \(/, /House of/);
  // House: only the houses (the races stay on screen beside them).
  await expect(dock.getByRole('button', { name: /House of Feanor/ })).toBeVisible();
  await expect(dock.getByRole('button', { name: /Noldor/ })).toHaveCount(0);
  await tapLead(/^OK \(/, /allocate points to stats/);
  // Attributes: a stepper each, with the points left and what one more costs.
  const attributes = sheet(page, 'Attributes');
  await expect(attributes).toContainText('13 points left');
  await page.waitForTimeout(250);
  await attributes
    .getByRole('group', { name: 'How many: Dexterity' })
    .getByRole('button', { name: 'More' })
    .tap();
  await expect(attributes).toContainText('12 points left');
  await tapSheet(page, 'Attributes', 'Accept (12 left)');
  // Skills: 5,000 points of experience; what is not spent now can buy abilities.
  const skills = sheet(page, 'Skills');
  await expect(skills).toContainText('5,000 experience left');
  await tapSheet(page, 'Skills', /^Melee/);
  await expect(skills).toContainText('4,900 experience left');
  await tapSheet(page, 'Skills', 'Accept (4,900 left)');
  // The history, another one, or one of the player's own (Sil asks for its three lines).
  const history = sheet(page, 'Your history');
  // (Most begin "You are …", one in twenty "You awoke on the shores of lake Cuivienen".)
  await expect(history).toContainText(/You (are|awoke) /);
  const first = await history.innerText();
  await expect
    .poll(async () => {
      await tapSheet(page, 'Your history', 'Reroll');
      return history.innerText();
    })
    .not.toBe(first);
  await tapSheet(page, 'Your history', /^Write your own/);
  await history.getByRole('textbox').fill('Of whom no songs are sung.');
  for (let line = 0; line < 3; line++) {
    await page.waitForTimeout(400);
    await history.getByRole('button', { name: 'OK' }).tap();
  }
  await expect(history).toContainText('Of whom no songs are sung.');
  await tapSheet(page, 'Your history', 'Accept');
  await expect(sheet(page, 'Your age, height and weight')).toContainText(/Weight +\d+/);
  await tapSheet(page, 'Your age, height and weight', 'Accept');
  await tapSheet(page, 'Your name', 'Random name');
  const field = sheet(page, 'Your name').getByRole('textbox');
  await expect(field).not.toHaveValue('nameless');
  const name = await field.inputValue();
  await tapSheet(page, 'Your name', 'OK');
  await dock.getByRole('button', { name: /^Continue/ }).tap();
  await waitForContext(page, 'map');

  // The status band and the map dock.
  await expect(page.locator('.sil-band')).toContainText('health');
  // (The rest of the map dock depends on the situation: monsters in view, what is underfoot.)
  for (const name of [/^Pack/, /^More/]) await expect(dock.getByRole('button', { name })).toBeVisible();

  // An item prompt: what can be dropped, at once, by name.
  await sendCommand(page, 'drop');
  const drop = sheet(page, 'Drop which item?');
  await expect(drop.getByRole('button', { name: /Wooden Torch/ }).first()).toBeVisible();
  await expect(drop).toContainText('Worn and wielded');
  await tapSheet(page, 'Drop which item?', 'Cancel');
  await waitForContext(page, 'map');

  // Save and quit from the command palette, then continue from the title menu.
  // (The dock is rebuilt as the context settles; wait for the map dock before tapping.)
  await expect(dock.getByRole('button', { name: 'Pack (i)' })).toBeVisible();
  await page.waitForTimeout(500);
  await dock.getByRole('button', { name: 'More', exact: true }).tap();
  const menu = page.getByRole('dialog');
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: /Save and quit/ }).tap();
  // Acknowledge -more- and the scores' "press any key" only while one is on screen: the title
  // menu can appear between a check and a tap, and OK there would choose its first item (the tutorial).
  for (let i = 0; i < 16 && !(await screenText(page)).includes('b) New character'); i++) {
    await page.waitForTimeout(500);
    if (!/-more-|press any key/.test(await screenText(page))) continue;
    // The last message is a small sheet of its own: the map is gone already.
    const ok = page.getByRole('button', { name: /^OK|^Continue( \(|$)/ }).first();
    if (await ok.isVisible()) await ok.tap();
  }
  await dock.getByRole('button', { name: `Continue ${name}` }).tap();
  await waitForContext(page, 'map', 30_000);
  await expect.poll(() => screenText(page)).toContain(name);
});

test('Sil-Q phone: context leads, song buttons, status band, long-press to look (tutorial)', async ({
  page,
}) => {
  await openSil(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  const band = page.locator('.sil-band');
  await dock.getByRole('button', { name: /Tutorial/ }).tap();
  await expect.poll(() => screenText(page)).toContain('Laurilfea');
  // The tutorial opens on a note: close it (and any -more-) until the map waits for a command.
  // (The screen can change between a check and a tap, so a tap that finds no button is skipped.)
  const tapIfShown = (name: RegExp) =>
    dock
      .getByRole('button', { name })
      .tap({ timeout: 3_000 })
      .catch(() => undefined);
  // A further Escape on the map would open Sil's main menu: "Return to game" closes it.
  for (let i = 0; i < 12 && (await silContext(page)) !== 'map'; i++) {
    await page.waitForTimeout(400);
    const context = await silContext(page);
    if (context === 'more') await tapIfShown(/^Continue/);
    else if (context === 'read') await tapSheet(page, /./, 'Close').catch(() => undefined);
    else if (context === 'menu') await tapSheet(page, 'Main menu', 'Back to the game').catch(() => undefined);
    // Let the tap take effect before looking again.
    await expect
      .poll(() => silContext(page), { timeout: 3_000 })
      .not.toBe(context)
      .catch(() => undefined);
  }
  await waitForContext(page, 'map');

  // Standing on the note (an object): Pick up leads the dock.
  await expect(dock.getByRole('button', { name: /^Pick up/ }).first()).toBeVisible();
  // Off the note, the tutorial character's unspent experience buys an ability: Abilities leads.
  await sendCommand(page, 'move-s');
  await expect(dock.getByRole('button', { name: /^Abilities/ })).toBeVisible();
  await expect(dock.getByRole('button', { name: /^Pick up/ })).toHaveCount(0);
  for (const name of [/^Stealth/, /^Rest/, /^Pack/, /^Look/])
    await expect(dock.getByRole('button', { name })).toBeVisible();

  // The song prompt: the songs by name, with what they do.
  await sendCommand(page, 'sing');
  const songs = sheet(page, 'Sing which song?');
  for (const name of [/Staunching/, /the Trees/])
    await expect(songs.getByRole('button', { name })).toBeVisible();
  await tapSheet(page, 'Sing which song?', /Staunching/);
  await expect(songs).toHaveCount(0);
  for (let i = 0; i < 6 && (await silContext(page)) !== 'map'; i++) {
    await page.waitForTimeout(300);
    if ((await silContext(page)) === 'more') await tapIfShown(/^Continue/);
  }
  await waitForContext(page, 'map');
  // The status band shows the song (Sil's sidebar is hidden on phones).
  await expect(band).toContainText('♪ Staunching');

  // A plain direction prompt (tunnel) takes a direction only: no "Nearest".
  await sendCommand(page, 'tunnel');
  await waitForContext(page, 'direction');
  await expect(dock.getByRole('button', { name: /^Nearest/ })).toHaveCount(0);
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');

  // Long-press on a map cell looks at that cell: the nearest '~' (an object) on screen.
  const player = await playerCell(page);
  const rows = (await screenText(page)).split('\n');
  let target: { x: number; y: number } | null = null;
  for (let y = 1; y < rows.length - 1; y++)
    for (let x = 13; x < (rows[y] ?? '').length; x++)
      if (rows[y]![x] === '~') {
        const distance = Math.max(Math.abs(x - player.x), Math.abs(y - player.y));
        if (!target || distance < Math.max(Math.abs(target.x - player.x), Math.abs(target.y - player.y)))
          target = { x, y };
      }
  expect(target, 'an object on screen').not.toBeNull();
  const point = await cellToClient(page, target!.x, target!.y);
  const cdp = await page.context().newCDPSession(page);
  const touch = { x: Math.round(point.x), y: Math.round(point.y) };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitForContext(page, 'targeting');
  await expect.poll(async () => (await screenText(page)).split('\n')[0]).toMatch(/^You see an? /);
  // The look cursor is on the pressed cell.
  const cursor = await page.evaluate(() =>
    (
      window as unknown as {
        __rogueArchive: { adapter: { debug: { cursor(): { x: number; y: number } | null } } };
      }
    ).__rogueArchive.adapter.debug.cursor(),
  );
  expect(cursor).toEqual(target);
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');
});

test('Sil-Q phone: tiles by MicroChasm, the map in square cells', async ({ page }) => {
  await page.goto('?debug=1#/games/sil-q');
  await page.getByLabel('Display').selectOption('tiles');
  await openSil(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  await dock.getByRole('button', { name: /Tutorial/ }).tap();
  await expect.poll(() => screenText(page)).toContain('Laurilfea');
  for (let i = 0; i < 12 && (await silContext(page)) !== 'map'; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    if ((await screenText(page)).includes('Return to game')) await page.keyboard.press('Escape');
  }
  await waitForContext(page, 'map');
  const map = await page.evaluate(() => {
    const adapter = (
      window as unknown as {
        __rogueArchive: { adapter: { debug: { state: { graphics: boolean }; views(): string[] } } };
      }
    ).__rogueArchive.adapter;
    return { graphics: adapter.debug.state.graphics, views: adapter.debug.views() };
  });
  expect(map).toEqual({ graphics: true, views: ['map'] });
  await page.screenshot({ path: test.info().outputPath('sil-tiles-phone.png') });
});

test('Sil-Q phone: kill the character by touch, the tombstone and its menu, back to the title', async ({
  page,
}) => {
  await openSil(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  await createByTaps(page);
  await expect(dock.getByRole('button', { name: 'Pack (i)' })).toBeVisible();
  await page.waitForTimeout(500);

  // Kill character (Q) from the command list: Sil's question, then its '@', as buttons.
  await dock.getByRole('button', { name: 'More', exact: true }).tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Kill character/ })
    .tap();
  await waitForContext(page, 'yesno');
  await dock.getByRole('button', { name: /^Yes/ }).tap();
  await waitForContext(page, 'verify');
  await dock.getByRole('button', { name: /^Kill character/ }).tap();

  // The tombstone and the menu after death: back to the title leads.
  await waitForContext(page, 'death');
  await expect.poll(() => screenText(page)).toContain('You have been slain');
  for (const name of [/^Scores/, /^Inventory/, /^Dungeon/, /^Messages/, /^Character/])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  await dock.getByRole('button', { name: /^Messages/ }).tap();
  await expect.poll(() => silContext(page)).not.toBe('death');
  await tapSheet(page, 'Messages', 'Close');
  await waitForContext(page, 'death');
  await dock.getByRole('button', { name: /^Back to title/ }).tap();
  await waitForContext(page, 'title');
  await expect.poll(() => screenText(page)).toContain('b) New character');
  // The dead character's savefile starts a new character: it says so.
  await expect(dock.getByRole('button', { name: 'New from nameless (dead)' })).toBeVisible();
});

test('Sil-Q phone: the pack, abilities, options and smithing as sheets', async ({ page }) => {
  await openSil(page);
  await createByTaps(page, 'Telchar');
  const dock = page.getByRole('group', { name: 'Actions' });

  // The pack: a tap on an item shows what can be done with it, and does that to that item.
  await dock.getByRole('button', { name: /^Pack/ }).tap();
  const pack = sheet(page, 'Pack');
  await expect(pack).toContainText(/lb carried/);
  await tapSheet(page, 'Pack', /Wooden Torches/);
  await tapSheet(page, /Wooden Torches/, 'Back');
  await tapSheet(page, 'Pack', /Wooden Torches/);
  await tapSheet(page, /Wooden Torches/, /Examine/);
  await expect(sheet(page, /Wooden Torches/)).toContainText('light source');
  await tapSheet(page, /Wooden Torches/, 'Close');
  await waitForContext(page, 'map');
  // An amount: half and all are a tap away.
  await dock.getByRole('button', { name: /^Pack/ }).tap();
  await tapSheet(page, 'Pack', /Lembas/);
  await tapSheet(page, /Lembas/, /Drop/);
  await tapSheet(page, 'How many?', '3');
  await tapSheet(page, 'How many?', 'OK');
  await expect.poll(() => screenText(page)).toMatch(/You drop 3 Fragments/);
  await pastMore(page);
  await expect(dock.getByRole('button', { name: /^Pick up/ }).first()).toBeVisible();

  // Skill points (all 5,000 experience is unspent, and new sights add some), then an ability with
  // its price and reasons.
  const { newExp } = await silState(page);
  await sendCommand(page, 'raise-skills');
  await tapSheet(page, 'Skills', /^Melee/);
  await tapSheet(page, 'Skills', `Accept (${(newExp - 100).toLocaleString('en-US')} left)`);
  // Then the character: every number of Sil's sheet, one under another.
  await waitForContext(page, 'character');
  const character = sheet(page, 'Telchar');
  for (const text of [
    /Noldor · /,
    /Health +(\d+):\1/,
    /Con +\d/,
    /Smithing +\d+ =/,
    /Exp Pool +[\d,]+/,
    /You (are|awoke) /,
  ])
    await expect(character).toContainText(text);
  await tapSheet(page, 'Telchar', /^Abilities/);
  await tapSheet(page, 'Abilities', 'Close');
  await tapSheet(page, 'Telchar', 'Close');
  await waitForContext(page, 'map');
  await sendCommand(page, 'abilities');
  await tapSheet(page, 'Abilities', /^a Melee|^Melee/);
  const melee = sheet(page, 'Melee abilities');
  await expect(melee.getByRole('button', { name: /Impale/ })).toBeDisabled();
  await expect(melee).toContainText('Needs Melee 7 and Power or Polearm Mastery');
  await tapSheet(page, 'Melee abilities', /Power/);
  const sure = sheet(page, /gain this ability/);
  await expect(sure).toContainText('Power');
  await tapSheet(page, /gain this ability/, /^Yes/);
  await expect(melee).toContainText('In use.');
  expect((await silState(page)).newExp).toBe(newExp - 600);
  await tapSheet(page, 'Melee abilities', 'Back');
  await tapSheet(page, 'Abilities', 'Close');
  await waitForContext(page, 'map');

  // Options, from Sil's main menu; a tap changes one and the list stays.
  await sendCommand(page, 'game-menu');
  await tapSheet(page, 'Main menu', /Options/);
  await tapSheet(page, 'Options', /Interface Options/);
  const singing = sheet(page, 'Interface Options').getByRole('checkbox', { name: /Stop singing/ });
  await expect(singing).toBeChecked();
  await page.waitForTimeout(250);
  await singing.tap();
  await expect(singing).not.toBeChecked();
  await tapSheet(page, 'Interface Options', 'Done');
  for (let i = 0; i < 5 && (await silContext(page)) !== 'map'; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await waitForContext(page, 'map');

  // Smithing without a forge: what an item would take, and what is missing for it.
  await sendCommand(page, 'smithing');
  await tapSheet(page, 'Smithing', /Base Item/);
  await tapSheet(page, 'Base item', /Sword/);
  await tapSheet(page, 'Base item', /Longsword/);
  const smithing = sheet(page, 'Smithing');
  await expect(smithing).toContainText('Smithing requires a forge');
  await expect(smithing).toContainText(/Longsword \(\+0,2d5\)/);
  await expect(smithing).toContainText('Weaponsmith (not learned)');
  await tapSheet(page, 'Smithing', 'Close');
  await waitForContext(page, 'map');
});

test('Sil-Q phone: its own menus, for players who prefer them, with buttons', async ({ page }) => {
  await openSil(page);
  await createByTaps(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByLabel(/^Menus/).selectOption('never');
  await page.keyboard.press('Escape');
  const views = () =>
    page.evaluate(() =>
      (
        window as unknown as { __rogueArchive: { adapter: { debug: { views(): string[] } } } }
      ).__rogueArchive.adapter.debug.views(),
    );
  // The pack over the map: commands as buttons, and a tap on a row does nothing (a letter is a command here).
  await sendCommand(page, 'inventory');
  await waitForContext(page, 'pack');
  await expect.poll(views).toEqual(['map', 'sheet']);
  const rows = (await screenText(page)).split('\n');
  const y = rows.findIndex((row) => row.includes('Wooden Torches'));
  const point = await cellToClient(page, rows[y]!.indexOf('Wooden Torches') + 3, y);
  await page.touchscreen.tap(point.x, point.y);
  await page.waitForTimeout(500);
  expect(await silContext(page)).toBe('pack');
  // A command asks for its item: the items it takes, by name.
  await dock.getByRole('button', { name: /^Examine/ }).tap();
  await waitForContext(page, 'item');
  await dock.getByRole('button', { name: /Wooden Torches/ }).tap();
  await expect.poll(() => screenText(page)).toContain('light source');
  await dock.getByRole('button', { name: /^Continue/ }).tap();
  await waitForContext(page, 'map');
  // The character sheet hides the map: shown whole, its keys as buttons.
  await sendCommand(page, 'character');
  await waitForContext(page, 'character');
  await expect.poll(views).toEqual(['screen']);
  for (const name of ['Raise skills', 'Abilities', 'Notes', 'Change name'])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  await dock.getByRole('button', { name: /^Close/ }).tap();
  await waitForContext(page, 'map');
  // Around the level: directions on the pad.
  await sendCommand(page, 'locate');
  await waitForContext(page, 'locate');
  await expect(page.getByRole('group', { name: 'Movement' })).toBeVisible();
  await dock.getByRole('button', { name: /^Back to you/ }).tap();
  await waitForContext(page, 'map');
});

test('Sil-Q phone: hidden pages save the game; a page the browser closed loses nothing', async ({ page }) => {
  await openSil(page);
  await createByTaps(page, 'Keeper');
  const dock = page.getByRole('group', { name: 'Actions' });
  const world = async () => {
    const { playerX, playerY, depth, hp } = await silState(page);
    return { x: playerX, y: playerY, depth, hp };
  };
  const start = await world();
  for (const move of ['move-s', 'move-e', 'move-n', 'move-w']) {
    await sendCommand(page, move);
    await page.waitForTimeout(300);
    const now = await world();
    if (now.x !== start.x || now.y !== start.y) break;
  }
  await waitForContext(page, 'map');
  const moved = await world();
  expect(moved).not.toEqual(start);
  const reopen = async () => {
    // The browser drops the page (no unload handlers, no goodbye).
    await page.goto('about:blank');
    await openSil(page);
    await dock.getByRole('button', { name: 'Continue Keeper' }).tap();
    await waitForContext(page, 'map', 30_000);
  };
  await hidePage(page);
  await page.waitForTimeout(1500);
  await reopen();
  expect(await world()).toEqual(moved);

  // Hidden and shown again: nothing to see, and the game goes on.
  await hidePage(page);
  await page.waitForTimeout(500);
  await showPage(page);
  expect(await silContext(page)).toBe('map');
  expect(await world()).toEqual(moved);

  // Hidden while the pack is open: Sil can't save there, so it does at the next map command.
  await dock.getByRole('button', { name: /^Pack/ }).tap();
  await expect(sheet(page, 'Pack')).toBeVisible();
  await hidePage(page);
  await page.waitForTimeout(500);
  await showPage(page);
  await tapSheet(page, 'Pack', 'Close');
  await waitForContext(page, 'map');
  await page.waitForTimeout(1500);
  await reopen();
  expect(await world()).toEqual(moved);
});
