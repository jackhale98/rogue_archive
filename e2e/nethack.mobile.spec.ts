import { expect, test } from '@playwright/test';
import { lineAt, nethack, startNetHack, toMap, waitForContext } from './nethack-helpers.ts';
import { gameSheet, menusAsDrawn, tapInSheet } from './sheet-helpers.ts';

test.describe.configure({ timeout: 120_000 });

test('NetHack phone, menus as the game draws them: creation by taps, the status band, the dock, travel by tap, tiles', async ({
  page,
}) => {
  await menusAsDrawn(page, '?debug=1#/play/nethack');
  await startNetHack(page, 'Thumbs');
  await waitForContext(page, 'yn');
  const dock = page.getByRole('group', { name: 'Actions' });
  // The question's answers are buttons.
  // "Shall I pick a character for you? [ynaq]": each answer says what it does.
  for (const name of ['Pick for me', 'Let me choose', 'Pick, no questions', 'Quit'])
    await expect(dock.getByRole('button', { name })).toBeVisible();
  await dock.getByRole('button', { name: 'Let me choose' }).tap();
  await waitForContext(page, 'menu');
  // Menus are a large text page whose lines can be tapped.
  expect((await nethack(page))?.views).toEqual(['sheet']);
  const tapLine = async (pattern: RegExp) => {
    await expect.poll(() => lineAt(page, pattern).then((at) => at !== null)).toBe(true);
    const at = (await lineAt(page, pattern))!;
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForTimeout(300);
  };
  // The role menu: its lines, and Random as a button.
  await expect(dock.getByRole('button', { name: /^Random/ })).toBeVisible();
  await tapLine(/a Valkyrie/);
  await tapLine(/dwarf/);
  // "Is this ok?": a short menu, a button per choice.
  await expect(dock.getByRole('button', { name: /^No; choose role again/ })).toBeVisible();
  await dock.getByRole('button', { name: /^Yes; start game/ }).tap();
  await toMap(
    page,
    () => page.touchscreen.tap(200, 400),
    () => tapLine(/No, just start play/),
  );

  // The status band shows NetHack's status lines; the map follows the hero.
  await expect(page.locator('.nethack-band')).toContainText(/Dlvl:1 .*HP:\d+\(\d+\)/);
  await expect(page.locator('.nethack-band')).toContainText('Thumbs the Stripling');
  expect((await nethack(page))?.views).toEqual(['map']);
  // The dock: exploring, or fighting when a hostile monster is next to the hero or lined up.
  const start = (await nethack(page))!.state!;
  const calm = start.adjacent.length === 0 && !start.target;
  for (const name of calm ? [/^Search/, /^Travel/, /^Pack/, /^Look/, /^More/] : [/^Quaff/, /^More/])
    await expect(dock.getByRole('button', { name })).toBeVisible();

  // Pack opens the inventory as a sheet over the map.
  if (calm) await dock.getByRole('button', { name: /^Pack/ }).tap();
  else await page.keyboard.press('i');
  await waitForContext(page, 'menu');
  expect((await nethack(page))?.views).toEqual(['map', 'sheet']);
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');

  // A tap on the map travels there (two cells to the right).
  const before = (await nethack(page))!.state!;
  const target = await page.evaluate(
    (s) =>
      (
        window as unknown as {
          __rogueArchive: {
            adapter: { debug: { cellToClient(x: number, y: number): { x: number; y: number } } };
          };
        }
      ).__rogueArchive.adapter.debug.cellToClient(s.x - 1 + 2, s.y + 1),
    before,
  );
  await page.touchscreen.tap(target.x, target.y);
  await expect.poll(async () => (await nethack(page))?.state?.moves).toBeGreaterThan(before.moves);

  // Tiles on a phone.
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByLabel('Display').selectOption('tiles');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await nethack(page))?.tiled, { timeout: 30_000 }).toBe(true);
});

test('NetHack phone: the game’s own context menus, item lists at once, travel by position, Elbereth', async ({
  page,
}) => {
  const dock = page.getByRole('group', { name: 'Actions' });
  /** A floor square ('.') two to five squares from the hero, in client coordinates. */
  const floorAway = () =>
    page.evaluate(() => {
      const d = (
        window as unknown as {
          __rogueArchive: {
            adapter: {
              debug: {
                state: { x: number; y: number };
                rowText(y: number): string;
                cellToClient(x: number, y: number): { x: number; y: number };
              };
            };
          };
        }
      ).__rogueArchive.adapter.debug;
      const hx = d.state.x - 1;
      const hy = d.state.y + 1;
      // The nearest floor or corridor two or more steps away (a random level
      // can leave none within five).
      for (let r = 2; r < 20; r++)
        for (let y = hy - r; y <= hy + r; y++)
          for (let x = hx - r; x <= hx + r; x++)
            if (
              Math.max(Math.abs(x - hx), Math.abs(y - hy)) === r &&
              y > 0 &&
              y < 22 &&
              (d.rowText(y)[x] === '.' || d.rowText(y)[x] === '#')
            )
              return d.cellToClient(x, y);
      return null;
    });

  // Places in the first room are tapped below: a game that starts in a dark one is left for another.
  for (let game = 1; game === 1 || (game <= 5 && !(await floorAway())); game++) {
    if (game > 1) await page.goto('about:blank');
    await startNetHack(page, `Context${game}`);
    await waitForContext(page, 'yn');
    // Its questions, lists and texts are the site's own dialogs.
    await expect(gameSheet(page)).toContainText('Shall I pick');
    await tapInSheet(page, 'Let me choose');
    await tapInSheet(page, /a Valkyrie/);
    await tapInSheet(page, /dwarf/);
    await tapInSheet(page, /Yes; start game/);
    await toMap(
      page,
      () => tapInSheet(page, 'Close'),
      () => tapInSheet(page, /No, just start play/),
    );
  }
  const cellOf = (dx: number, dy: number) =>
    page.evaluate(
      ([x, y]) => {
        const d = (
          window as unknown as {
            __rogueArchive: {
              adapter: {
                debug: {
                  state: { x: number; y: number };
                  cellToClient(x: number, y: number): { x: number; y: number };
                };
              };
            };
          }
        ).__rogueArchive.adapter.debug;
        return d.cellToClient(d.state.x - 1 + x!, d.state.y + 1 + y!);
      },
      [dx, dy],
    );

  // The hero starts on the up staircase; on level 1 it leads out of the game, so the dock does not lead with it.
  // (A hostile monster in view turns the dock to fighting; the command list has the rest.)
  const start = (await nethack(page))!.state!;
  if (start.adjacent.length === 0 && !start.target)
    await expect(dock.getByRole('button', { name: /^Search/ })).toBeVisible();
  await expect(dock.getByRole('button', { name: /^Up </ })).toHaveCount(0);
  const travel = async () => {
    const button = dock.getByRole('button', { name: /^Travel/ });
    if (await button.isVisible()) await button.tap();
    else {
      await page.getByRole('button', { name: 'More', exact: true }).tap();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /^Travel to a place/ })
        .tap();
    }
  };

  // Tapping the hero: NetHack's own menu of what can be done here.
  const hero = await cellOf(0, 0);
  await page.touchscreen.tap(hero.x, hero.y);
  await waitForContext(page, 'menu');
  expect((await nethack(page))?.menu?.title).toMatch(/What do you want to do/);
  expect((await nethack(page))?.menu?.items.some((item) => /Go up the stairs/.test(item.text))).toBe(true);
  await expect(gameSheet(page).getByRole('heading')).toHaveText(/What do you want to do/);
  await tapInSheet(page, 'Cancel');
  await waitForContext(page, 'map');

  const cdp = await page.context().newCDPSession(page);
  const longPress = async (point: { x: number; y: number }) => {
    const touch = { x: Math.round(point.x), y: Math.round(point.y) };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  /** NetHack 5.0's tip, shown the first time a place is chosen (its `tips` option): closed. */
  const closeTip = async () => {
    const now = await nethack(page);
    if (now?.context === 'menu' && /Tip:/.test(now.menu?.items[0]?.text ?? ''))
      await tapInSheet(page, 'Close');
  };

  // A long press next to the hero: NetHack's own menu of what can be done there (#therecmdmenu),
  // here on a wall ("Search for secret doors").
  const wall = await page.evaluate(() => {
    const d = (
      window as unknown as {
        __rogueArchive: {
          adapter: {
            debug: {
              state: { x: number; y: number };
              rowText(y: number): string;
              cellToClient(x: number, y: number): { x: number; y: number };
            };
          };
        };
      }
    ).__rogueArchive.adapter.debug;
    const hx = d.state.x - 1;
    const hy = d.state.y + 1;
    for (let y = hy - 1; y <= hy + 1; y++)
      for (let x = hx - 1; x <= hx + 1; x++)
        if (/[|-]/.test(d.rowText(y)[x] ?? '')) return d.cellToClient(x, y);
    return null;
  });
  if (wall) {
    await longPress(wall);
    await waitForContext(page, 'menu');
    expect((await nethack(page))?.menu?.title).toMatch(/What do you want to do/);
    expect((await nethack(page))?.menu?.items.some((item) => /Search for secret doors/.test(item.text))).toBe(
      true,
    );
    await tapInSheet(page, 'Cancel');
    await waitForContext(page, 'map');
  }

  // A long press farther away: what is there (NetHack's farlook), without a turn passing.
  const there = (await floorAway())!;
  expect(there).not.toBeNull();
  const unmoved = (await nethack(page))!.state!.moves;
  await longPress(there);
  await expect.poll(async () => (await nethack(page))?.context).toMatch(/^(menu|position|map)$/);
  await closeTip();
  await expect(page.locator('.nethack-band')).toContainText(/floor of a room|doorway|corridor/, {
    timeout: 15_000,
  });
  await waitForContext(page, 'map');
  expect((await nethack(page))?.state?.moves).toBe(unmoved);

  // A command that asks for an item shows the suitable items at once.
  await page.getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('dialog').getByRole('button', { name: /^Eat/ }).tap();
  // (A Valkyrie has one food ration.)
  await expect(gameSheet(page)).toContainText('What do you want to eat?');
  await expect(gameSheet(page).getByRole('button', { name: /food ration/ })).toBeVisible();
  await tapInSheet(page, 'Cancel');
  await waitForContext(page, 'map');

  // Travel: choosing the place by tapping it.
  const before = (await nethack(page))!.state!;
  await travel();
  await expect.poll(async () => (await nethack(page))?.context).toMatch(/^(menu|position)$/);
  await closeTip();
  await waitForContext(page, 'position');
  await expect(dock.getByRole('button', { name: /^Select/ })).toBeVisible();
  // Cancel leaves the map as it was …
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');
  expect((await nethack(page))?.state?.moves).toBe(before.moves);
  // … and a tap on a floor square chooses it: the hero travels there.
  await travel();
  await waitForContext(page, 'position');
  const floor = await floorAway();
  expect(floor).not.toBeNull();
  await page.touchscreen.tap(floor!.x, floor!.y);
  await expect.poll(async () => (await nethack(page))?.state?.moves).toBeGreaterThan(before.moves);
  await waitForContext(page, 'map');

  // Elbereth is a strategy shortcut, off by default: not in the command list until it is turned on.
  await page.getByRole('button', { name: 'More', exact: true }).tap();
  await expect(page.getByRole('dialog').getByRole('button', { name: /^Engrave Elbereth/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByLabel('Strategy shortcuts').selectOption('on');
  await page.keyboard.press('Escape');
  // Elbereth, from the command list: the game's prompts answered, the engraving made.
  await page.getByRole('button', { name: 'More', exact: true }).tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Engrave Elbereth/ })
    .tap();
  await expect
    .poll(async () => (await nethack(page))?.state?.moves, { timeout: 15_000 })
    .toBeGreaterThan(before.moves);
  // Engraving takes a few turns: wait until the turn count stops moving, then look here.
  let last = -1;
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(700);
        const now = (await nethack(page))?.state?.moves ?? -1;
        const settled = now === last && (await nethack(page))?.context === 'map';
        last = now;
        return settled;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  await page.keyboard.press(':');
  // What is written here, as the game reads it (the message log keeps it).
  await page.getByRole('button', { name: 'Message log' }).tap();
  // (Writing in the dust with a finger can smudge a letter or two, as the game decides: "Elbere!h".)
  await expect(page.getByRole('dialog')).toContainText(/You read: "\S{8}"/);
});

test('NetHack phone, menus as the game draws them: an item prompt from the keyboard opens its list, whose lines answer it', async ({
  page,
}) => {
  await menusAsDrawn(page, '?debug=1#/play/nethack');
  await startNetHack(page, 'Wielder');
  await waitForContext(page, 'yn');
  const dock = page.getByRole('group', { name: 'Actions' });
  await dock.getByRole('button', { name: 'Let me choose' }).tap();
  const tapLine = async (pattern: RegExp) => {
    await expect.poll(() => lineAt(page, pattern).then((at) => at !== null)).toBe(true);
    const at = (await lineAt(page, pattern))!;
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForTimeout(300);
  };
  // (A tap that fell between two drawings of the list is made again, as a player would.)
  await expect
    .poll(
      async () => {
        if (await lineAt(page, /dwarf/)) return true;
        const at = await lineAt(page, /a Valkyrie/);
        if (at) await page.touchscreen.tap(at.x, at.y);
        return false;
      },
      { intervals: [1000, 2000] },
    )
    .toBe(true);
  await tapLine(/dwarf/);
  await dock.getByRole('button', { name: /^Yes; start game/ }).tap();
  await toMap(
    page,
    () => page.touchscreen.tap(200, 400),
    () => tapLine(/No, just start play/),
  );
  // w (wield), typed: "What do you want to wield? [- ab or ?*]" opens the weapons as a sheet.
  await page.keyboard.press('w');
  await waitForContext(page, 'menu');
  expect((await nethack(page))?.menu?.items.some((item) => /dagger/.test(item.text))).toBe(true);
  // Tapping a line answers the question: the dagger is wielded.
  await tapLine(/dagger/);
  await waitForContext(page, 'map');
  await page.getByRole('button', { name: 'Message log' }).tap();
  await expect(page.getByRole('dialog')).toContainText(/dagger \(weapon in (right |left )?hands?\)/);
});

test('NetHack phone: a new game and its end by touch alone: questions, "Goodbye", the scores', async ({
  page,
}) => {
  await page.goto('?debug=1#/play/nethack');
  const start = page.locator('.ra-start');
  await expect(start).toBeVisible({ timeout: 120_000 });
  // A name is ready (no keyboard needed).
  await expect(start.getByLabel('New character')).toHaveValue(/^[A-Z][a-z]+$/);
  await start.getByRole('button', { name: 'Start' }).tap();
  await waitForContext(page, 'yn');
  const dock = page.getByRole('group', { name: 'Actions' });
  await tapInSheet(page, 'Pick for me');
  await tapInSheet(page, /^Yes; start game/);
  await toMap(
    page,
    () => tapInSheet(page, 'Close'),
    () => tapInSheet(page, /^No, just start play/),
  );

  // Quit from the command list, then NetHack's questions about the game, as buttons.
  await page.waitForTimeout(300);
  await dock.getByRole('button', { name: 'More', exact: true }).tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Quit without saving/ })
    .tap();
  await waitForContext(page, 'yn');
  await expect(gameSheet(page)).toContainText('Really quit without saving?');
  await tapInSheet(page, /^Yes/);
  // "Do you want your possessions identified?" (and the rest): q skips to the end.
  await expect.poll(async () => (await nethack(page))?.prompt ?? '').toMatch(/possessions identified/);
  await expect(gameSheet(page).getByRole('button', { name: 'Skip to the end' })).toBeVisible();
  await tapInSheet(page, 'Yes');
  // The possessions list: only to read.
  await waitForContext(page, 'menu');
  await tapInSheet(page, /^Continue/);
  for (let i = 0; i < 12 && (await nethack(page))?.context === 'yn'; i++) {
    await tapInSheet(page, 'No');
  }
  // "Goodbye …" (worded by role: "Sayonara" for a Samurai, "Farvel" for a
  // Valkyrie...): the game's summary, then the scores on the start screen.
  await waitForContext(page, 'text');
  await expect(gameSheet(page)).toContainText(/You quit in /);
  await tapInSheet(page, /^Continue/);
  await expect(start).toBeVisible();
  await expect(start.getByRole('status')).toContainText('game is over');
  await expect(start.getByLabel('Scores')).toContainText('Points');
});
