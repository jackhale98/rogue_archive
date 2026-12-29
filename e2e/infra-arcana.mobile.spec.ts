import { expect, test, type Page } from '@playwright/test';
import { expectNothingCut } from './cut-text.ts';
import {
  chooseDisplay,
  colorsOn,
  comeBack,
  command,
  createByTaps,
  gameScreen,
  infraArcana,
  messages,
  openInfraArcana,
  squarePixels,
  squareToClient,
  waitForGameScreen,
} from './infra-arcana-helpers.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';
import { hidePage, showPage } from './sheets.ts';

test.describe.configure({ timeout: 240_000 });

const dockOf = (page: Page) => page.locator('.dock-button');
const dockButton = (page: Page, name: RegExp) => page.getByRole('button', { name }).first();

test('Infra Arcana phone: creation, the map, looking, the inventory, dynamite, by taps', async ({ page }) => {
  await createByTaps(page, 'Ada Marsh');
  const band = page.locator('.ia-band');
  await expect(band).toContainText(/\d+\/\d+ HP/);
  await expect(band).toContainText('Depth 0');
  for (const name of [/^Pack/, /^Look/, /^More/]) await expect(dockButton(page, name)).toBeVisible();
  await expectNothingCut(page, 'the map');
  await page.screenshot({ path: test.info().outputPath('map.png') });

  // A tap beside the character is a step; one farther away looks there, and a second one is done looking.
  const [x, y] = (await infraArcana(page))!.ask!.at!;
  const beside = await squareToClient(page, x + 1, y);
  await page.touchscreen.tap(beside.x, beside.y);
  await expect.poll(async () => (await infraArcana(page))!.ask!.at).toEqual([x + 1, y]);
  const far = await squareToClient(page, x + 4, y);
  await page.touchscreen.tap(far.x, far.y);
  await waitForGameScreen(page, 'marker');
  expect((await infraArcana(page))!.ask!.mark).toEqual([x + 4, y]);
  await dockButton(page, /^Done/).tap();
  await waitForGameScreen(page, 'map');

  // The whole inventory, and what can be done with one thing in it.
  await dockButton(page, /^Pack/).tap();
  await waitForGameScreen(page, 'inventory');
  const dialog = gameSheet(page);
  await expect(dialog).toContainText('In use');
  await expect(dialog).toContainText('Carried');
  await expectNothingCut(page, 'the inventory');
  await tapInSheet(page, /Gas Mask/);
  await expect(dialog).toContainText('Protects the eyes, throat and lungs');
  await expectNothingCut(page, 'an item');
  await page.screenshot({ path: test.info().outputPath('item.png') });
  await tapInSheet(page, /^Put on|^Wear/);
  await waitForGameScreen(page, 'map');
  await expect.poll(() => messages(page)).toContain('wearing a Gas Mask');

  // How many to drop: the game's own question, answered by a tap.
  await dockButton(page, /^Pack/).tap();
  await waitForGameScreen(page, 'inventory');
  await tapInSheet(page, /Smoke Grenades/);
  await tapInSheet(page, /^Drop/);
  await waitForGameScreen(page, 'number');
  await tapInSheet(page, /^1$/);
  if ((await gameScreen(page)) === 'number') await tapInSheet(page, /^OK/);
  await waitForGameScreen(page, 'map');
  await expect.poll(() => messages(page)).toContain('I drop a Smoke Grenade');

  // Dynamite: a question, a marker with the size of the explosion, and the throw.
  await dockButton(page, /^Pack/).tap();
  await waitForGameScreen(page, 'inventory');
  await tapInSheet(page, /Dynamite/);
  await tapInSheet(page, /^Use/);
  await waitForGameScreen(page, 'map: yes-no');
  await expect(dialog).toContainText('Light a Stick of Dynamite?');
  await tapInSheet(page, /^Yes/);
  await waitForGameScreen(page, 'map');
  await expect.poll(() => messages(page)).toContain('I light a dynamite stick');
  await dockButton(page, /^Throw/).tap();
  await waitForGameScreen(page, 'marker');
  const pad = page.getByRole('group', { name: 'Movement' });
  await expect(pad).toBeVisible();
  for (let i = 0; i < 4; i++) await command(page, 'move-e');
  await page.screenshot({ path: test.info().outputPath('throw.png') });
  await dockButton(page, /^Throw/).tap();
  await waitForGameScreen(page, 'map');
  await expect.poll(() => messages(page)).toContain('I throw a lit dynamite stick');
});

test('Infra Arcana phone: the map in tiles, chosen while playing, kept for the next time', async ({
  page,
  context,
}) => {
  await createByTaps(page, 'Clara Whitlock');
  const [x, y] = (await infraArcana(page))!.ask!.at!;
  // A letter has soft edges, in many shades; a tile has one colour (and a background, at most).
  expect(await colorsOn(page, x, y)).toBeGreaterThan(2);
  await chooseDisplay(page, 'tiles');
  expect(await colorsOn(page, x, y)).toBeLessThanOrEqual(2);
  expect(await colorsOn(page, x, y)).toBeGreaterThan(0);
  const [width, height] = await squarePixels(page, x, y);
  expect(width).toBeCloseTo(height);
  expect(width / 20).toBeCloseTo(Math.round(width / 20));
  await expectNothingCut(page, 'the map in tiles');
  await page.screenshot({ path: test.info().outputPath('tiles.png') });

  // Taps find the squares the tiles are on.
  const beside = await squareToClient(page, x + 1, y);
  await page.touchscreen.tap(beside.x, beside.y);
  await expect.poll(async () => (await infraArcana(page))!.ask!.at).toEqual([x + 1, y]);

  await hidePage(page);
  await page.waitForTimeout(600);
  const next = await comeBack(context, page);
  await expect.poll(async () => (await infraArcana(next))!.tiled).toBe(true);
  await chooseDisplay(next, 'text');
  expect(await colorsOn(next, x + 1, y)).toBeGreaterThan(2);
});

test('Infra Arcana phone: every page of the menus is whole, and leads back', async ({ page }) => {
  await createByTaps(page, 'Agnes Holt');
  const dialog = gameSheet(page);
  for (const [id, screen, text] of [
    ['character', 'page', /Vigilant/],
    ['messages', 'page', /The story so far/],
    ['minimap', 'minimap', null],
    ['manual', 'manual', /Gameplay commands/],
    ['options', 'option-groups', /Gameplay/],
    ['game-menu', 'menu', /Quit/],
  ] as const) {
    await command(page, id);
    await waitForGameScreen(page, screen);
    if (text) await expect(dialog).toContainText(text);
    // (The dialog fades in.)
    await page.waitForTimeout(300);
    await expectNothingCut(page, id);
    await page.screenshot({ path: test.info().outputPath(`${id}.png`) });
    if (id === 'manual') {
      await dialog.locator('.sheet-row__main').first().tap();
      await waitForGameScreen(page, 'page');
      await page.waitForTimeout(300);
      await expectNothingCut(page, 'a chapter of the manual');
      await tapInSheet(page, /^(Close|Back)$/);
      await waitForGameScreen(page, 'manual');
    }
    if (id === 'options') {
      for (const group of [/Gameplay/, /Input/, /Video/]) {
        await tapInSheet(page, group);
        await waitForGameScreen(page, 'options');
        await page.waitForTimeout(300);
        await expectNothingCut(page, `options: ${group}`);
        await tapInSheet(page, /^(Close|Back)$/);
        await waitForGameScreen(page, 'option-groups');
      }
    }
    for (let i = 0; i < 4 && (await gameScreen(page)) !== 'map'; i++) await command(page, 'cancel');
    await waitForGameScreen(page, 'map');
    await expect(dialog).toHaveCount(0);
  }
});

test('Infra Arcana phone: spells, their descriptions, and casting', async ({ page }) => {
  await openInfraArcana(page);
  await tapInSheet(page, /New journey/);
  await tapInSheet(page, /Occultist/);
  await tapInSheet(page, /^Be an? /);
  await waitForGameScreen(page, 'domain');
  await tapInSheet(page, /Channeling/);
  await tapInSheet(page, /^Choose this/);
  await waitForGameScreen(page, 'trait');
  await gameSheet(page).locator('.sheet-row__main').first().tap();
  await page.waitForTimeout(300);
  await tapInSheet(page, /^Take this trait/);
  await waitForGameScreen(page, 'name');
  await tapInSheet(page, /^Begin/);
  await waitForGameScreen(page, 'note');
  await tapInSheet(page, /^Continue/);
  await waitForGameScreen(page, 'map');

  await dockButton(page, /^Cast/).tap();
  await waitForGameScreen(page, 'spells');
  await tapInSheet(page, /^Read about a spell/);
  await tapInSheet(page, /Darkbolt/);
  await expect(gameSheet(page)).toContainText('A bolt of siphoned energy');
  await expectNothingCut(page, 'a spell');
  await tapInSheet(page, /^Cast/);
  await expect.poll(() => messages(page)).toContain('I cast Darkbolt');
  // Now and then the game waits after its message (a creature came into view, a spell that hit nothing).
  await expect.poll(() => gameScreen(page)).toMatch(/^map/);
  if ((await gameScreen(page)) === 'map: more') await dockButton(page, /^Continue/).tap();
  await waitForGameScreen(page, 'map');
});

test('Infra Arcana phone: from death to a new game', async ({ page }) => {
  await createByTaps(page, 'Jonas Webb');
  // Holding on to lit dynamite: one stick kills most characters, two any new one.
  const settled = async () => {
    // (Surviving the first brings a hint about wounds.)
    for (let i = 0; i < 20; i++) {
      const screen = await gameScreen(page);
      if (screen === 'note') await tapInSheet(page, /^Continue/);
      else if (screen === 'map: more') await command(page, 'continue');
      else return screen;
    }
    return null;
  };
  for (let stick = 0; stick < 2 && (await settled()) === 'map'; stick++) {
    await dockButton(page, /^Pack/).tap();
    await waitForGameScreen(page, 'inventory');
    await tapInSheet(page, /Dynamite/);
    await tapInSheet(page, /^Use/);
    await tapInSheet(page, /^Yes/);
    await expect.poll(() => messages(page)).toContain('I light a dynamite stick');
    for (let turn = 0; turn < 6 && (await settled()) === 'map'; turn++) await command(page, 'wait');
  }
  // What happened, the summary, the scores, and the main menu: each has its button.
  const seen: string[] = [];
  for (let i = 0; i < 12 && (await gameScreen(page)) !== 'main'; i++) {
    const screen = (await gameScreen(page))!;
    if (!seen.includes(screen)) seen.push(screen);
    await page.waitForTimeout(400);
    await expectNothingCut(page, screen);
    await page.screenshot({ path: test.info().outputPath(`death-${i}.png`) });
    const dialog = gameSheet(page);
    if (await dialog.count()) await tapInSheet(page, /^(Continue|Close|Back)$/);
    else await dockOf(page).first().tap();
    await page.waitForTimeout(300);
  }
  await waitForGameScreen(page, 'main');
  expect(seen).toEqual(expect.arrayContaining(['page', 'scores']));
  // Nothing of the dead character is left to go on with, but for its score.
  await expect(gameSheet(page).getByRole('button', { name: /Resurrect/ })).toHaveCount(0);
  await tapInSheet(page, /Graveyard/);
  await waitForGameScreen(page, 'scores');
  await expect(gameSheet(page)).toContainText('Jonas Webb');
  await expectNothingCut(page, 'the scores');
  await tapInSheet(page, /^(Close|Back)$/);
  await waitForGameScreen(page, 'main');
  await tapInSheet(page, /New journey/);
  await waitForGameScreen(page, 'background');
});

test('Infra Arcana phone: hidden and then closed, the game goes on from there', async ({ page, context }) => {
  await createByTaps(page, 'Ivy Calloway');
  await command(page, 'move-e');
  await dockButton(page, /^Pack/).tap();
  await waitForGameScreen(page, 'inventory');
  const before = (await infraArcana(page))!;
  await hidePage(page);
  await page.waitForTimeout(600);
  // Coming back finds everything as it was ...
  await showPage(page);
  expect((await infraArcana(page))!.ask).toEqual(before.ask);
  await hidePage(page);
  await page.waitForTimeout(600);
  // ... and so does a new page, with the dialog that was open.
  const next = await comeBack(context, page, 'inventory');
  await expect(gameSheet(next)).toContainText('Machete');
  expect((await infraArcana(next))!.ask!.hud).toEqual(before.ask!.hud);
  await tapInSheet(next, /^Close$/);
  await waitForGameScreen(next, 'map');
  await next.waitForTimeout(500);
  expect((await infraArcana(next))!.problem).toBeNull();
});

test('Infra Arcana phone: the menus as the game draws them can be used by touch', async ({ page }) => {
  await page.goto('?debug=1#/games/infra-arcana');
  await page.getByRole('combobox', { name: /^Menus/ }).selectOption({ label: 'As the game draws them' });
  await openInfraArcana(page);
  await expect(gameSheet(page)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('drawn-main.png') });
  await dockButton(page, /New journey/).tap();
  await waitForGameScreen(page, 'background');
  await page.screenshot({ path: test.info().outputPath('drawn-background.png') });
  await dockButton(page, /^(Choose|Select|Enter|OK)/).tap();
  await expect.poll(() => gameScreen(page)).toMatch(/domain|trait/);
});
