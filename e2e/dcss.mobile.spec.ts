import { expect, test, type Page } from '@playwright/test';
import {
  dcssContext,
  dcssEngine,
  dcssLatch,
  dcssMap,
  dcssMenus,
  startCharacter,
  waitForContext,
  type DcssMapContext,
  createByTaps,
  backToMap,
} from './dcss-helpers.ts';
import { expectNothingCut } from './cut-text.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';

test.describe.configure({ timeout: 300_000 });

/** Long-presses a dock button, slides onto one of its fan's options and releases. */
async function chooseFromFan(page: Page, button: string, option: RegExp): Promise<void> {
  const dock = page.getByRole('group', { name: 'Actions' });
  const selector = `.dock-button[aria-label="${button}"]`;
  const box = (await dock.getByRole('button', { name: button, exact: true }).boundingBox())!;
  const pointer = (x: number, y: number, extra: Record<string, unknown>) => ({
    pointerId: 7,
    pointerType: 'touch',
    isPrimary: true,
    clientX: x,
    clientY: y,
    ...extra,
  });
  await page.dispatchEvent(
    selector,
    'pointerdown',
    pointer(box.x + box.width / 2, box.y + box.height / 2, { button: 0, buttons: 1 }),
  );
  const fan = page.getByRole('menu', { name: `${button.replace(/ \([^)]*\)$/, '')} options` });
  await expect(fan).toBeVisible();
  const choice = (await fan.getByRole('menuitem', { name: option }).boundingBox())!;
  // Near the option's start: a wide fan can reach under the thumb pad, which is drawn above it.
  const target = { x: choice.x + Math.min(24, choice.width / 4), y: choice.y + choice.height / 2 };
  await page.dispatchEvent(selector, 'pointermove', pointer(target.x, target.y, { buttons: 1 }));
  await page.dispatchEvent(selector, 'pointerup', pointer(target.x, target.y, { button: 0 }));
  await expect(fan).toBeHidden();
}

/**
 * The stairs button's name for what the client host found underfoot (adapter/input.ts stairsAction).
 * (On the first level the only way up is out of the dungeon, which ends the game: Travel stays.)
 */
const STAIRS: Record<string, string> = {
  down: 'Down > (>)',
  branch: 'Down > (>)',
  up: 'Travel (G)',
  portal: 'Enter > (>)',
  exit: 'Exit < (<)',
  altar: 'Pray (>)',
  shop: 'Shop (>)',
};

test('DCSS phone: tap through character creation, status band, contextual dock and fans', async ({
  page,
}) => {
  await startCharacter(page, 'Thumbs');
  // Upstream's character creation buttons are tappable (a first tap shows the option, a second chooses).
  const frame = page.frameLocator('iframe.dcss-client');
  await createByTaps(page);

  // The status band replaces the stats column; tapping it opens the full panel.
  const status = page.locator('.dcss-hud__status');
  await expect(status).toContainText('Dungeon:1');
  await status.tap();
  await expect(frame.locator('#stats')).toBeVisible();
  await status.tap();
  await expect(frame.locator('#stats')).toBeHidden();

  // Map dock: the main actions, each with related actions on a long press.
  // The client host reads the client's map: nothing hostile in view at the
  // start, so the dock explores; the stairs button says what is underfoot.
  const dock = page.getByRole('group', { name: 'Actions' });
  await expect.poll(() => dcssMap(page)).toMatchObject({ hostiles: 0 });
  const map = (await dcssMap(page)) as DcssMapContext;
  const stairs = (map.underfoot && STAIRS[map.underfoot]) || 'Travel (G)';
  // The starting Fighter knows no spells, as the game itself says: what it can use leads.
  const engine = (await dcssEngine(page))!;
  expect(engine).toMatchObject({ command: true, spells: 0 });
  const magic = engine.memorise ? 'Learn (M)' : engine.abilities ? 'Ability (a)' : 'Evoke (V)';
  for (const name of ['Explore (o)', stairs, magic, 'Pack (i)', 'Look (x)'])
    await expect(dock.getByRole('button', { name, exact: true })).toBeVisible();

  await dock.getByRole('button', { name: 'Pack (i)' }).tap();
  // (A dialog; pages of the pack by category.)
  await waitForContext(page, 'menu');
  const sheet = gameSheet(page);
  await expect(sheet.getByRole('heading', { name: /^Gear/ })).toBeVisible();
  await tapInSheet(page, 'Category ▶');
  await expect(sheet.getByRole('heading', { name: /^Potions/ })).toBeVisible();
  await tapInSheet(page, 'Close');
  await backToMap(page);

  // Long-press fans out related actions; sliding onto one and releasing runs it.
  await chooseFromFan(page, 'Pack (i)', /Quaff/);
  // Quaffing asks which potion.
  await waitForContext(page, 'menu');
  await expect(sheet.getByRole('heading', { name: /^Drink which item/ })).toBeVisible();
  await tapInSheet(page, 'Cancel');
  await backToMap(page);

  // Looking around has its own dock (not the firing one).
  await dock.getByRole('button', { name: 'Look (x)' }).tap();
  await waitForContext(page, 'look');
  for (const name of ['Select (Enter)', 'Info (v)', 'Cancel (Esc)'])
    await expect(dock.getByRole('button', { name, exact: true })).toBeVisible();
  await dock.getByRole('button', { name: 'Cancel (Esc)' }).tap();
  await backToMap(page);

  // The Attack latch (Ctrl + direction) shows as pressed in the lead slot until tapped again.
  await chooseFromFan(page, 'Explore (o)', /Attack without moving/);
  await expect.poll(() => dcssLatch(page)).toBe('attack');
  const latched = dock.getByRole('button', { name: 'Attack ⌃ (Ctrl+direction)' });
  await expect(latched).toHaveAttribute('aria-pressed', 'true');
  await latched.tap();
  await expect.poll(() => dcssLatch(page)).toBeNull();
  await expect(dock.getByRole('button', { name: 'Explore (o)' })).toBeVisible();

  // Casting stays a long press away ("You don't know any spells.").
  await chooseFromFan(page, magic, /Cast a spell/);
  await backToMap(page);

  // Interlevel travel (G) is a dialog with its own keys as buttons.
  if (stairs === 'Travel (G)') await dock.getByRole('button', { name: stairs }).tap();
  else await chooseFromFan(page, stairs, /Travel to a level/);
  await expect.poll(() => dcssMenus(page)).toContain('travel');
  await expect(sheet.getByRole('heading', { name: 'Where to?' })).toBeVisible();
  for (const name of [/^Dungeon/, /^Down the nearest/, /^Up the nearest/, /^Altars/])
    await expect(sheet.getByRole('button', { name })).toBeVisible();
  await tapInSheet(page, 'Close');
  await backToMap(page);

  // Explore until a monster comes into view (dungeons are random, so this may
  // not happen within the tries): the dock then turns into the combat dock.
  for (let i = 0; i < 12 && ((await dcssMap(page))?.hostiles ?? 0) === 0; i++) {
    const explore = dock.getByRole('button', { name: /^(Explore \(o\)|Rest \(5\))$/ });
    if (!(await explore.isVisible())) break;
    await explore.tap();
    await page.waitForTimeout(600);
    await expect
      .poll(() => dcssContext(page), { timeout: 60_000 })
      .toMatch(/map|more|yesno|prompt|menu|popup/);
    const context = await dcssContext(page);
    if (context === 'more') await dock.getByRole('button', { name: /Continue/ }).tap();
    else if (await sheet.isVisible())
      await sheet
        .getByRole('button', { name: /^(Cancel|Close|No)$/ })
        .first()
        .tap();
    else if (context !== 'map')
      await dock
        .getByRole('button', { name: /Cancel|Close|No/ })
        .first()
        .tap();
    await expect.poll(() => dcssContext(page), { timeout: 30_000 }).toMatch(/map|more/);
  }
  const fighting = (await dcssMap(page))?.hostiles ?? 0;
  const checked = fighting > 0 && (await dcssContext(page)) === 'map';
  if (checked) {
    await expect(dock.getByRole('button', { name: 'Fight (Tab)', exact: true })).toBeVisible();
    await expect(dock.getByRole('button', { name: /\(p\)$/ })).toBeVisible();
    await expect(dock.getByRole('button', { name: 'Quaff (q)', exact: true })).toBeVisible();
    await expect(dock.getByRole('button', { name: 'Explore (o)' })).toHaveCount(0);
  }
  test.info().annotations.push({
    type: 'dcss-combat-dock',
    description: checked
      ? `checked with ${fighting} hostile(s) in view`
      : 'not checked: no monster came into view',
  });
});

test('DCSS phone: in character creation a tap shows an option, a second chooses it; questions are buttons', async ({
  page,
}) => {
  await startCharacter(page, 'Chooser');
  const frame = page.frameLocator('iframe.dcss-client');
  const dock = page.getByRole('group', { name: 'Actions' });
  // The step's own extra keys are buttons.
  await expect(dock.getByRole('button', { name: /^Random species/ })).toBeVisible();
  const minotaur = frame.locator('.ui-popup .newgame-choice .main-items .button', { hasText: 'Minotaur' });
  await minotaur.tap();
  // Still choosing a species, with the Minotaur's description in view.
  await expect(frame.locator('.ui-popup .newgame-choice .descriptions')).toContainText('Minotaurs');
  await expect(dock.getByRole('button', { name: /^Random species/ })).toBeVisible();
  await minotaur.tap();
  await expect(dock.getByRole('button', { name: /^Random background/ })).toBeVisible();
  // "! - Random character" asks "Do you want to play this combination? [Y/n/q]" (on a screen
  // of its own, with the character's picture): its answers are buttons.
  await page.keyboard.press('!');
  await waitForContext(page, 'yesno');
  await dock.getByRole('button', { name: /^Yes/ }).tap();
  // (Some combinations still ask for a weapon.)
  await page.waitForTimeout(1500);
  await createByTaps(page);
});

test('DCSS phone: a new character and its end by touch alone', async ({ page }) => {
  await page.goto('?debug=1#/play/dcss');
  const launcher = page.locator('.dcss-launcher');
  await expect(launcher).toBeVisible({ timeout: 120_000 });
  // A name is ready (no keyboard needed); Random name picks another.
  const name = launcher.getByLabel('New character');
  await expect(name).toHaveValue(/^[A-Z][a-z]+$/);
  await launcher.getByRole('button', { name: 'Random name' }).tap();
  await expect(name).toHaveValue(/^[A-Z][a-z]+$/);
  await launcher.getByRole('button', { name: 'Start' }).tap();
  await waitForContext(page, 'start', 180_000);
  await createByTaps(page);

  // Quit from the command list: DCSS asks for "quit" to be typed; one button types it.
  const dock = page.getByRole('group', { name: 'Actions' });
  await page.waitForTimeout(500);
  await dock.getByRole('button', { name: 'More', exact: true }).tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Quit \(abandon/ })
    .tap();
  await waitForContext(page, 'text');
  await expect(gameSheet(page)).toContainText('Are you sure you want to abandon this character');
  await tapInSheet(page, 'Abandon this character');
  // --more--, the inventory, "Goodbye" with the scores: Continue each time.
  for (let i = 0; i < 8 && !(await launcher.isVisible()); i++) {
    const context = await dcssContext(page);
    if (context === 'more' || context === 'game-over') {
      await dock.getByRole('button', { name: /^Continue/ }).tap();
      if (context === 'game-over') await page.waitForTimeout(300);
    }
    await page.waitForTimeout(700);
  }
  await expect(launcher).toBeVisible();
  await expect(launcher.getByRole('status')).toContainText('abandoned');
});

test('DCSS phone: pinch zooms the map (drawn at the new size), a drag looks around, a move recentres', async ({
  page,
}) => {
  await startCharacter(page, 'Zoomer');
  await createByTaps(page);
  const frame = page.frameLocator('iframe.dcss-client');
  /** The client's own view of the map: cell size, the view's centre, the player. */
  const view = () =>
    frame.locator('body').evaluate(() => {
      const req = (window as unknown as { require: (name: string) => Record<string, unknown> }).require;
      const renderer = req('game/dungeon_renderer') as {
        cell_width: number;
        view_center: { x: number; y: number };
      };
      const player = req('game/player') as { pos: { x: number; y: number } };
      return {
        cell: renderer.cell_width,
        center: { ...renderer.view_center },
        player: { ...player.pos },
      };
    });
  await expect.poll(async () => (await view()).cell).toBeGreaterThan(0);
  const before = await view();
  const canvas = (await frame.locator('#dungeon').boundingBox())!;
  const cx = canvas.x + canvas.width / 2;
  const cy = canvas.y + canvas.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((point, id) => ({ ...point, id })),
    });

  // Two fingers apart from 60 to 150 px: the cells grow about 2.5 times, redrawn by the client.
  await touch('touchStart', [
    { x: cx - 30, y: cy },
    { x: cx + 30, y: cy },
  ]);
  for (let gap = 40; gap <= 75; gap += 5)
    await touch('touchMove', [
      { x: cx - gap, y: cy },
      { x: cx + gap, y: cy },
    ]);
  await touch('touchEnd', []);
  await expect.poll(async () => (await view()).cell).toBeGreaterThan(before.cell * 2);
  const zoomed = await view();
  expect(zoomed.center).toEqual(before.center);

  // One finger drags the map four cells to the right: the view looks four cells to the left.
  await touch('touchStart', [{ x: cx, y: cy }]);
  for (let step = 1; step <= 8; step++)
    await touch('touchMove', [{ x: cx + (step * 4 * zoomed.cell) / 8 + 0.5, y: cy }]);
  // Less than a cell further: the map goes along with the finger, not a cell at a time.
  await touch('touchMove', [{ x: cx + 4.3 * zoomed.cell, y: cy }]);
  await expect(frame.locator('#ra_glide')).toBeVisible();
  await touch('touchEnd', []);
  await expect(frame.locator('#ra_glide')).toBeHidden();
  await expect.poll(async () => (await view()).center.x).toBe(zoomed.center.x - 4);
  expect((await view()).center.y).toBe(zoomed.center.y);

  // The player moves (whichever way is open): the view is on the player again.
  // (Twice round: the first time may only open the one door there is.)
  const ways = ['h', 'l', 'j', 'k', 'y', 'u', 'b', 'n'];
  for (const key of [...ways, ...ways]) {
    const at = (await view()).player;
    await page.keyboard.press(key);
    await page.waitForTimeout(400);
    const now = await view();
    if (now.player.x !== at.x || now.player.y !== at.y) break;
  }
  await expect
    .poll(async () => {
      const now = await view();
      return now.center.x === now.player.x && now.center.y === now.player.y;
    })
    .toBe(true);
  // The zoom stays.
  expect((await view()).cell).toBe(zoomed.cell);
});

test('DCSS phone: the map glides with a step, unless less motion is asked for', async ({ page }) => {
  await startCharacter(page, 'Glider');
  await createByTaps(page);
  await backToMap(page);
  const frame = page.frameLocator('iframe.dcss-client');
  // Every frame from now on: where the character is, and whether the map is still on its way.
  await frame.locator('body').evaluate(() => {
    const own = window as unknown as {
      require: (name: string) => { pos: { x: number; y: number } };
      __frames: { at: string; gliding: boolean }[];
    };
    const player = own.require('game/player');
    own.__frames = [];
    const look = () => {
      const layer = document.getElementById('ra_glide');
      own.__frames.push({
        at: `${player.pos.x},${player.pos.y}`,
        gliding: !!layer && getComputedStyle(layer).display !== 'none',
      });
      requestAnimationFrame(look);
    };
    look();
  });
  /** One step, whichever way is open: how many frames the map took to follow. */
  const step = async () => {
    // (Twice round: the first time may only open the one door there is.)
    for (const key of 'hljkyubnhljkyubn') {
      await frame.locator('body').evaluate(() => {
        (window as unknown as { __frames: unknown[] }).__frames.length = 0;
      });
      await page.keyboard.press(key);
      await page.waitForTimeout(600);
      const frames = await frame
        .locator('body')
        .evaluate(() => (window as unknown as { __frames: { at: string; gliding: boolean }[] }).__frames);
      if (new Set(frames.map(({ at }) => at)).size < 2) continue;
      expect(frames.at(-1)!.gliding).toBe(false);
      return frames.filter(({ gliding }) => gliding).length;
    }
    throw new Error('no way was open');
  };
  expect(await step()).toBeGreaterThan(2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await step()).toBe(0);
});

test('DCSS phone: everything said since the last command can be read', async ({ page }) => {
  await startCharacter(page, 'Reader');
  await createByTaps(page);
  const client = page.frameLocator('iframe.dcss-client');
  const messages = client.locator('.game_message:visible');
  const height = () =>
    client.locator('#messages_container').evaluate((pane) => pane.getBoundingClientRect().height);
  await expect(messages.first()).toContainText('Welcome, Reader');
  await expectNothingCut(page, 'at the start');
  const lines = await height();

  // What you are like, in more lines than the pane has: it grows over the map.
  await page.keyboard.press('@');
  await expect(messages.last()).toContainText('Your damage rating');
  await expect(messages.first()).toContainText('You are studying');
  await expectNothingCut(page, 'after a long answer');
  expect(await height()).toBeGreaterThan(60);
  expect(lines).toBeGreaterThan(60);

  // The next command has the map back, and no part of an older message.
  await page.keyboard.press('s');
  await expect.poll(height).toBeLessThan(60);
  await expectNothingCut(page, 'a turn later');
});

test('DCSS phone: the wide pages (help, character) read as dialogs, nothing past the edge', async ({
  page,
}) => {
  await startCharacter(page, 'Reader');
  await createByTaps(page);
  const sheet = gameSheet(page);
  const title = sheet.getByRole('heading', { level: 2 });

  // The commands, written in two halves side by side: the second comes under the first.
  await page.keyboard.press('?');
  await tapInSheet(page, /List of commands/);
  await expect(title).toHaveText('List of commands');
  await expect(sheet).toContainText('Save and exit without query');
  await expectNothingCut(page, 'in the list of commands');
  await tapInSheet(page, 'Contents');
  await tapInSheet(page, /Table of aptitudes/);
  await expect(sheet).toContainText('Black Draconian');
  await expectNothingCut(page, 'in the aptitudes');

  // A section of the manual, and the one after it.
  await tapInSheet(page, 'Contents');
  await tapInSheet(page, /Spellcasting/);
  await expect(title).toHaveText('H. Spellcasting');
  await tapInSheet(page, /^Next section/);
  await expect(title).toHaveText('I. Targeting');
  await expectNothingCut(page, 'in the manual');
  await tapInSheet(page, 'Close');
  await waitForContext(page, 'map');

  // The character: a tap describes what is worn, and closing that comes back here.
  await page.keyboard.press('%');
  await expect(title).toContainText('Reader the');
  await expect(sheet).toContainText('rFire');
  await expectNothingCut(page, 'in the character overview');
  await sheet
    .getByRole('button', { name: /[+-]\d+ / })
    .first()
    .tap();
  await expect(sheet).toBeHidden();
  await page
    .getByRole('group', { name: 'Actions' })
    .getByRole('button', { name: /^Close/ })
    .tap();
  await expect(title).toContainText('Reader the');
  await tapInSheet(page, 'Close');
  await waitForContext(page, 'map');
});
