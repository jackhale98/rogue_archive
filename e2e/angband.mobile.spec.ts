import { expect, test } from '@playwright/test';
import {
  angband,
  angbandContext,
  cellToClient,
  createByTaps,
  hidePage,
  floorSquares,
  openByTaps,
  playerCell,
  screenText,
  sendCommand,
  sheet,
  showPage,
  tapSheet,
  tileAt,
  waitForContext,
  wayToMonster,
} from './angband-helpers.ts';

test.describe.configure({ timeout: 240_000 });

test('Angband phone: creation by taps, status band, dock, item prompt, travel, the menu of a square, tiles, continue', async ({
  page,
}) => {
  const dock = await createByTaps(page, 'Thumbs');

  // The status band replaces the sidebar; the map follows the player.
  const band = page.locator('.angband-band');
  await expect(band).toContainText(/\d+\/\d+ HP · Level 1 · Town/);
  await expect(band).toContainText('Fed');
  expect((await angband(page))?.views).toEqual(['map']);
  for (const name of [/^Pack/, /^More/]) await expect(dock.getByRole('button', { name })).toBeVisible();
  // Standing on the down staircase: the stairs lead.
  await expect(dock.getByRole('button', { name: /^Down >/ })).toBeVisible();

  // An item prompt: the game's list as one of the site's, with the other lists and a way out.
  await sendCommand(page, 'drop');
  const drop = sheet(page, 'Drop which item?');
  await expect(drop.getByRole('button', { name: /Rations? of Food.* lb/ })).toBeVisible();
  await expect(drop.getByRole('button', { name: /^Worn/ })).toBeVisible();
  await tapSheet(page, 'Drop which item?', 'Cancel');
  await waitForContext(page, 'map');
  await expect(drop).toHaveCount(0);

  // A tap on the map travels there (Angband's pathfinding): three cells down.
  const start = await playerCell(page);
  const target = await cellToClient(page, start.x, start.y + 3);
  await page.touchscreen.tap(target.x, target.y);
  await expect.poll(() => playerCell(page)).not.toEqual(start);
  await waitForContext(page, 'map');

  // (Until the walk is over: the character is still on the way when the first step shows.)
  let here = await playerCell(page);
  await expect
    .poll(
      async () => {
        const before = here;
        here = await playerCell(page);
        return here.x === before.x && here.y === before.y;
      },
      { intervals: [400] },
    )
    .toBe(true);

  // Long-press opens Angband's own menu for that square; its Look At puts the cursor there.
  const look = await cellToClient(page, here.x, here.y + 2);
  const cdp = await page.context().newCDPSession(page);
  const touch = { x: Math.round(look.x), y: Math.round(look.y) };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await tapSheet(page, /You see|What to do/, /Look At/);
  await waitForContext(page, 'targeting');
  const cursor = await page.evaluate(() =>
    (
      window as unknown as {
        __rogueArchive: { adapter: { debug: { cursor(): { x: number; y: number } | null } } };
      }
    ).__rogueArchive.adapter.debug.cursor(),
  );
  expect(cursor).toEqual({ x: here.x, y: here.y + 2 });
  await dock.getByRole('button', { name: /^Close/ }).tap();
  await waitForContext(page, 'map');

  // Tiles on a phone: the map in square cells, drawn from Adam Bolt's tiles.
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByLabel('Display').selectOption('tiles');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await angband(page))?.tiled, { timeout: 30_000 }).toBe(true);
  const player = await playerCell(page);
  expect(await tileAt(page, player.x, player.y)).toBeGreaterThan(0x8000);
  await page.screenshot({ path: 'test-results/angband-phone-tiles.png' });

  // Save and quit from the command list; Angband starts again at its savefile menu.
  await dock.getByRole('button', { name: 'More', exact: true }).tap();
  const menu = page.getByRole('dialog');
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: /Save and quit/ }).tap();
  for (let i = 0; i < 20 && (await angbandContext(page)) !== 'select'; i++) {
    await page.waitForTimeout(400);
    if ((await angbandContext(page)) !== 'more') continue;
    const next = dock.getByRole('button', { name: /^Done|^Continue/ }).first();
    if (await next.isVisible()) await next.tap().catch(() => undefined);
  }
  await waitForContext(page, 'select');
  await dock.getByRole('button', { name: /^Continue Thumbs/ }).tap();
  await waitForContext(page, 'map', 30_000);
  await expect.poll(async () => (await angband(page))?.state?.hp).toBeGreaterThan(0);
});

test('Angband phone: two fingers on the pad while the stats are set: no direction is left pressed', async ({
  page,
}) => {
  const dock = await openByTaps(page);
  await dock.getByRole('button', { name: 'New character' }).tap();
  await tapSheet(page, 'Choose a race', /Human/);
  await tapSheet(page, 'Choose a class', /Warrior/);
  await tapSheet(page, 'Choose how to set your stats', /Point-based/);
  await expect.poll(() => screenText(page)).toContain('left/right to modify');
  // (The dialog stays a moment after the game moves on; until then it takes the touches.)
  await expect(sheet(page, 'Choose how to set your stats')).toBeHidden();
  await page.evaluate(() => {
    const { adapter } = (
      window as unknown as { __rogueArchive: { adapter: { sendInput(input: unknown): void } } }
    ).__rogueArchive;
    const send = adapter.sendInput.bind(adapter);
    const sent: unknown[] = [];
    Object.assign(window, { sentInput: sent });
    adapter.sendInput = (input) => {
      sent.push(input);
      send(input);
    };
  });
  const sent = () => page.evaluate(() => (window as unknown as { sentInput: unknown[] }).sentInput.length);
  const pad = (await page.getByRole('group', { name: 'Movement' }).boundingBox())!;
  const x = pad.x + pad.width / 2;
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints });
  // Up is held, a second finger (or the edge of the thumb) comes down beside it, and both leave.
  await touch('touchStart', [{ x, y: pad.y + 20, id: 1 }]);
  await expect.poll(sent).toBeGreaterThan(2);
  await touch('touchStart', [
    { x, y: pad.y + 20, id: 1 },
    { x: x + 6, y: pad.y + 32, id: 2 },
  ]);
  await touch('touchEnd', []);
  await page.waitForTimeout(200);
  const before = await sent();
  await page.waitForTimeout(1500);
  expect(await sent()).toBe(before);
});

test('Angband phone: one tap attacks an adjacent monster', async ({ page }) => {
  const dock = await createByTaps(page, 'Fighter');
  // Walk towards the nearest townsperson by tapping it (travel stops when disturbed)
  // until the dock offers Attack, then attack with one tap.
  let attacked = false;
  for (let i = 0; i < 120 && !attacked; i++) {
    const info = await angband(page);
    if (!info?.state) break;
    if (info.context !== 'map') {
      if (info.context === 'more') await dock.getByRole('button', { name: /^Continue/ }).tap();
      else await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      continue;
    }
    const attack = dock.getByRole('button', { name: /^Attack/ });
    if (await attack.isVisible()) {
      await attack.tap();
      attacked = true;
      break;
    }
    const way = await wayToMonster(page);
    if (!way) {
      // Nobody in sight: wait a little (resting stops when a monster appears), then look
      // elsewhere: travel to a random lit floor square. (Long rests alone can last into the
      // night, when the town goes dark and its people can't be seen.)
      await page.keyboard.press('R');
      const rest = sheet(page, 'Rest how long?');
      await rest.getByRole('spinbutton').or(rest.getByRole('textbox')).fill('50');
      await rest.getByRole('button', { name: 'Rest', exact: true }).tap();
      await page.waitForTimeout(800);
      // The phone shows a part of the town: only that can be tapped.
      const floor = (await floorSquares(page)).filter((square) => square.tap);
      const spot = floor[(i * 7919) % Math.max(1, floor.length)];
      if (spot?.tap && (await angbandContext(page)) === 'map')
        await page.touchscreen.tap(spot.tap.x, spot.tap.y);
    } else if (way.length > 4) {
      // Travel as far along the way as the phone shows.
      const spot = way.filter((square) => square.tap).at(-1);
      if (spot?.tap) await page.touchscreen.tap(spot.tap.x, spot.tap.y);
    } else if (way[0]) {
      // Close: one step at a time (travel stops whenever a monster moves into view).
      const me = await playerCell(page);
      await page.keyboard.press(String(5 + (way[0].x - me.x) - 3 * (way[0].y - me.y)));
    }
    await page.waitForTimeout(500);
  }
  expect(attacked, `the dock offered Attack next to a monster:\n${await screenText(page)}`).toBe(true);
  await page.getByRole('button', { name: 'Message log' }).tap();
  await expect(page.getByRole('dialog', { name: 'Messages' })).toContainText(
    /You (hit|miss|have slain)|dies|flees/,
  );
});

test('Angband phone: the character sheet and the help as dialogs, in text that can be read', async ({
  page,
}) => {
  const dock = await createByTaps(page, 'Pages', 'Dwarf', 'Priest');
  await dock.getByRole('button', { name: /^More/ }).first().tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Character description/ })
    .tap();
  const character = sheet(page, 'Pages');
  await expect(character).toContainText(/^Pages\s*Dwarf Priest, Believer/);
  for (const text of [/HP +(\d+)\/\1/, /STR: .*\d/, /Saving Throw +\d+%/, /Max Depth +Town/, /You are /])
    await expect(character).toContainText(text);
  // Nothing is past the edge, and it is as large as the other dialogs' text.
  const lines = character.locator('.game-sheet__text');
  const fit = await lines.first().evaluate((element) => ({
    over: element.scrollWidth - element.clientWidth,
    size: parseFloat(getComputedStyle(element).fontSize),
  }));
  expect(fit.over).toBeLessThanOrEqual(0);
  expect(fit.size).toBeGreaterThanOrEqual(11.5);
  // Its second page, and back.
  await tapSheet(page, 'Pages', /^Resistances/);
  const resistances = sheet(page, 'Resistances and abilities');
  for (const text of ['Acid:', 'pBlnd:', 'Speed:', 'abcdefgimnop@'])
    await expect(resistances).toContainText(text);
  await tapSheet(page, 'Resistances and abilities', /^Back to the character/);
  // Another name, on the sheet at once.
  await tapSheet(page, 'Pages', /^Change name/);
  await sheet(page, 'Enter a name for your character').getByRole('textbox').fill('Leaves');
  await tapSheet(page, 'Enter a name for your character', 'OK');
  await expect(sheet(page, 'Leaves')).toBeVisible();
  // Written to a file, which the site's export has.
  await tapSheet(page, 'Leaves', /^Save to a file/);
  await tapSheet(page, 'File name', 'OK');
  await expect(sheet(page, 'Character saved')).toContainText('.txt');
  await tapSheet(page, 'Character saved', 'Continue');
  await tapSheet(page, 'Message', 'Continue');
  await tapSheet(page, 'Leaves', 'Close');
  await waitForContext(page, 'map');

  // The help: its contents, a file whole, the contents again, another, and out.
  await page.keyboard.press('?');
  await tapSheet(page, 'Help', /Available commands/);
  const commands = page.locator('dialog.game-sheet[open]');
  await expect(commands).toContainText('Aim a wand');
  await expect(commands).toContainText('Walk into a trap');
  await commands.getByRole('button', { name: 'Contents' }).tap();
  await tapSheet(page, 'Help', /Available symbols/);
  await expect(commands).toContainText('A closed door');
  await page.waitForTimeout(250);
  await commands.getByRole('button', { name: 'Close' }).tap();
  await waitForContext(page, 'map');
  await expect(commands).toHaveCount(0);
});

test('Angband phone: full-screen pages fitted with their keys as buttons; item lists as sheets', async ({
  page,
}) => {
  const dock = await createByTaps(page, 'Pages');
  const views = () =>
    page.evaluate(() =>
      (
        window as unknown as { __rogueArchive: { adapter: { debug: { views(): string[] } } } }
      ).__rogueArchive.adapter.debug.views(),
    );
  // The pack, an item's own menu, its description, and back out one at a time.
  await dock.getByRole('button', { name: /^Pack/ }).tap();
  await tapSheet(page, 'Pack', /Word of Recall|Wooden Torch/);
  await tapSheet(page, /Word of Recall|Wooden Torch/, /Inspect/);
  await expect(sheet(page, /Word of Recall|Wooden Torch/)).toContainText(/When read|light/);
  await tapSheet(page, /Word of Recall|Wooden Torch/, 'Close');
  await expect.poll(() => angbandContext(page)).not.toBe('read');
  for (let i = 0; i < 5 && (await angbandContext(page)) !== 'map'; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await waitForContext(page, 'map');
  // The options, with the value of each; a tap changes it and the list stays.
  await sendCommand(page, 'options');
  await tapSheet(page, 'Options Menu', /User interface options/i);
  const options = page.locator('dialog.game-sheet[open]');
  const sound = options.getByRole('button', { name: /Use sound/ });
  const before = await sound.innerText();
  await page.waitForTimeout(250);
  await sound.tap();
  await expect.poll(() => sound.innerText()).not.toBe(before);
  for (let i = 0; i < 5 && (await angbandContext(page)) !== 'map'; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await waitForContext(page, 'map');
  // As the game draws them: the list over the map, its rows and keys as buttons.
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByLabel(/^Menus/).selectOption('never');
  await page.keyboard.press('Escape');
  await sendCommand(page, 'inventory');
  await waitForContext(page, 'item');
  await expect.poll(views).toEqual(['map', 'sheet']);
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');
  // The character sheet covers the map: shown whole (not cropped to the map), its keys as buttons.
  await page.keyboard.press('C');
  await waitForContext(page, 'menu');
  await expect.poll(views).toEqual(['screen']);
  for (const name of ['Change name', 'File', 'Change mode'])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  await dock.getByRole('button', { name: /^Close/ }).tap();
  await waitForContext(page, 'map');
});

test('Angband phone: a spell is learned and cast by touch', async ({ page }) => {
  const dock = await createByTaps(page, 'Ariel', 'High-Elf', 'Mage');
  // Nothing to cast yet: a new mage has a spell to learn first (its button gives way to
  // Look and the like while a townsperson is in view, so the command is sent here).
  await expect(dock.getByRole('button', { name: /^Cast/ })).toHaveCount(0);
  await sendCommand(page, 'study');
  await tapSheet(page, 'Study which book?', /First Spells/);
  const study = sheet(page, 'Study which spell?');
  await expect(study).toContainText('level 1 · 1 mana');
  await expect(study).toContainText('always hits its target');
  await expect(study.getByRole('button', { name: /Fire Ball/ })).toBeDisabled();
  await tapSheet(page, 'Study which spell?', /Magic Missile/);
  await waitForContext(page, 'map');
  await dock.getByRole('button', { name: /^Cast/ }).tap();
  await tapSheet(page, 'Cast which book?', /First Spells/);
  await tapSheet(page, 'Cast which spell?', /Magic Missile/);
  // Aiming stays on the map, with the pad.
  await waitForContext(page, 'aim');
  await expect(page.getByRole('group', { name: 'Movement' })).toBeVisible();
  await page
    .getByRole('group', { name: 'Movement' })
    .getByRole('button', { name: /^Move up \(/ })
    .tap();
  await waitForContext(page, 'map');
  await expect.poll(() => screenText(page)).toMatch(/failed to concentrate|SP +\d/);
});

test('Angband phone: hidden pages save the game; a page the browser closed loses nothing', async ({
  page,
}) => {
  await createByTaps(page, 'Keeper');
  const start = await playerCell(page);
  const target = await cellToClient(page, start.x, start.y + 3);
  await page.touchscreen.tap(target.x, target.y);
  await expect.poll(() => playerCell(page)).not.toEqual(start);
  await waitForContext(page, 'map');
  const world = async () => {
    const state = (await angband(page))!.state!;
    return { x: state.playerX, y: state.playerY, depth: state.depth, hp: state.hp };
  };
  const reopen = async () => {
    // The browser drops the page (no unload handlers, no goodbye).
    await page.goto('about:blank');
    const dock = await openByTaps(page);
    await dock.getByRole('button', { name: /^Continue Keeper/ }).tap();
    await waitForContext(page, 'map', 30_000);
  };
  // The tap walks there step by step: wait until the character stands still.
  let moved = await world();
  await expect(async () => {
    const before = moved;
    await page.waitForTimeout(700);
    moved = await world();
    expect(moved).toEqual(before);
  }).toPass({ timeout: 20_000 });
  await hidePage(page);
  await page.waitForTimeout(1500);
  await reopen();
  expect(await world()).toEqual(moved);

  // Hidden and shown again: nothing to see, and the game goes on.
  await hidePage(page);
  await page.waitForTimeout(500);
  await showPage(page);
  expect(await angbandContext(page)).toBe('map');
  expect(await world()).toEqual(moved);

  // Hidden while the pack is open: Angband can't save there, so it does at the next map command.
  await page.keyboard.press('i');
  await waitForContext(page, 'item');
  await hidePage(page);
  await page.waitForTimeout(500);
  await showPage(page);
  await expect(sheet(page, 'Pack')).toBeVisible();
  await tapSheet(page, 'Pack', 'Close');
  await waitForContext(page, 'map');
  await page.waitForTimeout(1500);
  await reopen();
  expect(await world()).toEqual(moved);
});

test('Angband phone: a new character and its end by touch alone, then a new game', async ({ page }) => {
  const dock = await openByTaps(page);
  await dock.getByRole('button', { name: 'New character' }).tap();
  // Any race and class, Angband's random name: no keyboard.
  await tapSheet(page, 'Choose a race', /^Random \*|^Random$/);
  await tapSheet(page, 'Choose a class', /^Random \*|^Random$/);
  await tapSheet(page, 'Choose how to set your stats', /Point-based/);
  await expect.poll(() => screenText(page)).toContain('left/right to modify');
  await dock.getByRole('button', { name: /^OK/ }).tap();
  await tapSheet(page, 'Enter a name for your character', /^Random name/);
  const field = sheet(page, 'Enter a name for your character').getByRole('textbox');
  await expect(field).toHaveValue(/^[A-Z]\w+/);
  const name = await field.inputValue();
  await tapSheet(page, 'Enter a name for your character', 'OK');
  // The history: the game's, or one written by the player.
  await tapSheet(page, 'Accept character history?', /^Edit/);
  const history = sheet(page, 'Your history').getByRole('textbox');
  // (Each race has its own: "You are the only child…", "Your father was a Stone-Troll Warrior."…)
  await expect(history).toHaveValue(/^You.* .*\.$/);
  await history.fill('Raised by wolves, and proud of it.');
  await tapSheet(page, 'Your history', 'OK');
  await expect(sheet(page, 'Accept character history?')).toContainText('Raised by wolves, and proud of it.');
  await tapSheet(page, 'Accept character history?', /^Accept/);
  // The last step: the whole character; back is a step back.
  await expect(sheet(page, name).getByRole('button', { name: /^Start over/ })).toBeVisible();
  await tapSheet(page, name, 'Back');
  await tapSheet(page, 'Accept character history?', /^Accept/);
  await tapSheet(page, name, /^Start playing/);
  await waitForContext(page, 'map');

  // Retire from the command list: the question, then its '@', as buttons.
  await page.waitForTimeout(500);
  await dock.getByRole('button', { name: /^More/ }).first().tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Retire character/ })
    .tap();
  await waitForContext(page, 'yesno');
  await dock.getByRole('button', { name: /^Yes/ }).tap();
  await waitForContext(page, 'verify');
  await dock.getByRole('button', { name: /^Retire character/ }).tap();
  for (let i = 0; i < 6 && (await angbandContext(page)) !== 'death'; i++) {
    await page.waitForTimeout(500);
    const next = page.getByRole('button', { name: /^Continue/ }).first();
    if ((await angbandContext(page)) === 'more' && (await next.isVisible())) await next.tap();
  }
  // The tombstone's menu: the scores and back, then a new game.
  await waitForContext(page, 'death');
  await dock.getByRole('button', { name: /^Scores/ }).tap();
  await waitForContext(page, 'more');
  await expect.poll(() => screenText(page)).toContain('Hall of Fame');
  await dock.getByRole('button', { name: /^Done/ }).tap();
  await waitForContext(page, 'death');
  // Who it was and what they had, a dialog after another.
  await dock.getByRole('button', { name: /^Information/ }).tap();
  await expect(sheet(page, name)).toContainText('Raised by wolves');
  await tapSheet(page, name, 'Continue');
  // (Which pages come depends on the class: a quiver is not everybody's.)
  const pages: string[] = [];
  await expect
    .poll(async () => {
      const title = page.locator('dialog.game-sheet[open] h2');
      if (await title.count()) {
        pages.push(await title.innerText());
        await tapSheet(page, /^You/, 'Continue');
        await page.waitForTimeout(400);
      }
      return angbandContext(page);
    })
    .toBe('death');
  expect(pages).toContain('You are carrying');
  // The messages: a page with buttons of its own, not creation's.
  await dock.getByRole('button', { name: /^Messages/ }).tap();
  await expect.poll(() => screenText(page)).toContain('Message recall');
  await expect(dock.getByRole('button', { name: /^OK|^Random/ })).toHaveCount(0);
  await dock.getByRole('button', { name: /^Close/ }).tap();
  await waitForContext(page, 'death');
  await dock.getByRole('button', { name: /^New game/ }).tap();
  await tapSheet(page, 'Start a new game?', /^Yes/);
  await waitForContext(page, 'select');
  await expect(dock.getByRole('button', { name: /^New from .* \(dead\)$/ })).toBeVisible();
  await expect(dock.locator('.dock-button--primary')).toHaveAttribute('aria-label', 'New character');
});
