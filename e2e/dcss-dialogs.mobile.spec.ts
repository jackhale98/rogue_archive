import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  backToMap,
  chooseInCreation,
  createByTaps,
  dcssContext,
  dcssEngine,
  dcssPlayer,
  startCharacter,
  waitForContext,
} from './dcss-helpers.ts';
import { gameSheet, menusAsDrawn, tapInSheet } from './sheet-helpers.ts';

// On a phone DCSS's lists, questions, typed answers and the skill menu (which
// its own web client draws nothing of) are the site's dialogs.
test.describe.configure({ timeout: 300_000 });

/** A new Minotaur with this background. */
async function newCharacter(page: Page, name: string, background: string): Promise<void> {
  await startCharacter(page, name);
  const options = page.frameLocator('iframe.dcss-client').locator('.ui-popup .newgame-choice .button');
  await chooseInCreation(page, options.filter({ hasText: 'Minotaur' }).first());
  const choice = options.filter({ hasText: background }).first();
  await expect(choice).toBeVisible();
  await chooseInCreation(page, choice);
  await page.waitForTimeout(500);
  await createByTaps(page);
}

/** A command from the palette ("More"). */
async function command(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('dialog').getByRole('button', { name }).first().tap();
}

test('DCSS phone: skills can be read, trained and left; without any, the reason is given', async ({
  page,
}) => {
  await newCharacter(page, 'Learner', 'Berserker');
  const sheet = gameSheet(page);
  await page.keyboard.press('m');
  await waitForContext(page, 'skills');
  await expect(sheet.getByRole('heading', { name: 'Skills' })).toBeVisible();
  const skills = sheet.getByRole('checkbox');
  const fighting = sheet.getByRole('checkbox', { name: /Fighting/ });
  await expect(fighting).toContainText(/Level \d/);
  await expect(fighting).toContainText(/Aptitude/);
  expect(await skills.count()).toBeGreaterThan(3);

  // Manual training: one skill off, and on again.
  if (await sheet.getByRole('button', { name: 'Manual', exact: true }).isVisible())
    await tapInSheet(page, 'Manual');
  await expect(sheet.getByRole('button', { name: 'Automatic', exact: true })).toBeVisible();
  const trained = async () => {
    const list: string[] = [];
    for (const skill of await skills.all())
      if ((await skill.getAttribute('aria-checked')) === 'true') list.push(await skill.innerText());
    return list;
  };
  expect((await trained()).length).toBeGreaterThan(0);

  // All of them off: DCSS does not let the player leave, and says so.
  for (let i = 0; i < 40 && (await trained()).length > 0; i++) {
    await sheet.locator('[role="checkbox"][aria-checked="true"]').first().tap();
    await page.waitForTimeout(300);
  }
  expect(await trained()).toEqual([]);
  await expect(sheet).toContainText('Choose at least one skill to train before you leave this screen.');
  await expect(sheet.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  expect(await dcssContext(page)).toBe('skills');
  await fighting.tap();
  await expect(fighting).toHaveAttribute('aria-checked', /true|mixed/);

  // A skill described, and back to the list.
  await tapInSheet(page, 'Describe…');
  await expect(sheet.getByRole('heading', { name: /which skill/i })).toBeVisible();
  await tapInSheet(page, 'Back');
  await expect(sheet.getByRole('heading', { name: 'Skills' })).toBeVisible();
  await tapInSheet(page, 'Close');
  await backToMap(page);
});

test('DCSS phone: spells, places, orders, letters, a search and saving, each as a dialog', async ({
  page,
}) => {
  await newCharacter(page, 'Speaker', 'Hedge Wizard');
  const sheet = gameSheet(page);
  const dock = page.getByRole('group', { name: 'Actions' });
  expect((await dcssEngine(page))!.spells).toBeGreaterThan(0);

  // The spells: a line each, what the menu's own help offers as buttons.
  await dock.getByRole('button', { name: 'Cast (z)' }).tap();
  await expect.poll(() => dcssContext(page)).toMatch(/^(menu|prompt)$/);
  if ((await dcssContext(page)) === 'prompt') await dock.getByRole('button', { name: /Choices|Other/ }).tap();
  await waitForContext(page, 'menu');
  await expect(sheet.getByRole('heading', { name: 'Your spells (cast)' })).toBeVisible();
  const dart = sheet.getByRole('button', { name: /Magic Dart/ });
  await expect(dart).toContainText(/Conjuration · Failure \d+% · Level 1/);
  await dart.tap();
  // Aiming, or confirming, is on the map with its own dock.
  await expect.poll(() => dcssContext(page)).toMatch(/^(aim|look|prompt|map)$/);
  await expect(sheet).toHaveCount(0);
  await page.keyboard.press('Escape');
  await backToMap(page);

  // Orders: one key each, from the question's own words. (With no allies around, only a shout.)
  await page.keyboard.press('t');
  await waitForContext(page, 'prompt');
  await expect(sheet.getByRole('heading', { name: 'What are your orders?' })).toBeVisible();
  await tapInSheet(page, /Shout!/);
  await backToMap(page);

  // Changing letters: which kind, then the game's own list of items.
  await page.keyboard.press('=');
  await waitForContext(page, 'prompt');
  await expect(
    sheet.getByRole('heading', { name: /^Adjust gear, spells, abilities, potions, scrolls/ }),
  ).toBeVisible();
  await tapInSheet(page, /Spells/);
  await expect.poll(() => dcssContext(page)).toBe('menu');
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => {
      if ((await dcssContext(page)) !== 'map') await page.keyboard.press('Escape');
      return dcssContext(page);
    })
    .toBe('map');
  await backToMap(page);

  // A search: typed in a field of the dialog, its finds in the game's list.
  await page.keyboard.press('Control+f');
  await waitForContext(page, 'text');
  await expect(sheet.getByRole('heading', { name: 'Find items and places' })).toBeVisible();
  await sheet.getByRole('textbox').fill('staircase');
  await sheet.getByRole('textbox').press('Enter');
  // (The staircase the character came in by is always found.)
  await waitForContext(page, 'menu');
  await expect(sheet.getByRole('button', { name: /staircase leading out of the dungeon/ })).toBeVisible();
  for (const name of [/^→ View/, /^Sort/, /^Show all/])
    await expect(sheet.getByRole('button', { name })).toBeVisible();
  await tapInSheet(page, 'Close');
  await backToMap(page);
  // Changing one's mind leaves the field.
  await page.keyboard.press('Control+f');
  await waitForContext(page, 'text');
  await tapInSheet(page, 'Cancel');
  await backToMap(page);

  // The overview flows to the width of the phone, with its keys as buttons.
  await page.keyboard.press('Control+o');
  await waitForContext(page, 'popup');
  await expect(sheet.getByRole('heading', { name: 'Dungeon Overview and Level Annotations' })).toBeVisible();
  const text = sheet.locator('.game-sheet__text');
  expect(await text.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await tapInSheet(page, 'Close');
  await backToMap(page);

  // Saving: DCSS's question with its answers; No goes on.
  await command(page, /^Save and exit/);
  await waitForContext(page, 'yesno');
  await expect(sheet).toContainText('Save game and exit?');
  await tapInSheet(page, 'No');
  await backToMap(page);
});

test('DCSS phone: lists of items as dialogs: some of a stack dropped, picked up again, described', async ({
  page,
}) => {
  await newCharacter(page, 'Packer', 'Brigand');
  const sheet = gameSheet(page);
  const frame = page.frameLocator('iframe.dcss-client');
  await page.keyboard.press('d');
  await waitForContext(page, 'menu');
  await expect(sheet.getByRole('heading', { name: 'Drop what?' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Drop Nothing chosen yet' })).toBeDisabled();
  // All, and none again.
  await tapInSheet(page, 'All');
  const marked = sheet.locator('[role="checkbox"][aria-checked="true"]');
  const lines = sheet.getByRole('checkbox');
  await expect.poll(() => marked.count()).toBe(await lines.count());
  await tapInSheet(page, 'None');
  await expect(marked).toHaveCount(0);
  // Three of the poisoned darts, then two.
  const darts = sheet.getByRole('checkbox', { name: /poisoned darts/ });
  await darts.tap();
  await expect(darts).toHaveAttribute('aria-checked', /true|mixed/);
  const count = sheet.getByRole('textbox', { name: 'Count' }).first();
  for (const many of ['3', '2']) {
    await count.fill(many);
    await count.press('Enter');
    await expect(count).toHaveValue(many);
    await expect(sheet.getByRole('button', { name: 'Drop (1)' })).toBeVisible();
  }
  await tapInSheet(page, 'Drop (1)');
  await backToMap(page);
  await expect(frame.locator('#messages')).toContainText('You drop 2 poisoned darts');
  // Back into the pack (one thing on the floor needs no list).
  await page.keyboard.press('g');
  await expect(frame.locator('#messages')).toContainText('gained 2');
  await backToMap(page);

  // Equipping: what the item is, before choosing it.
  await page.keyboard.press('e');
  await waitForContext(page, 'menu');
  await tapInSheet(page, 'Describe…');
  await tapInSheet(page, /dagger/);
  await waitForContext(page, 'popup');
  await expect(frame.locator('.ui-popup .describe-item')).toContainText('dagger');
  await page.keyboard.press('Escape');
  await waitForContext(page, 'menu');
  await expect(sheet.getByRole('heading', { name: 'Equip or unequip which item?' })).toBeVisible();
  await tapInSheet(page, 'Cancel');
  await backToMap(page);
});

test('DCSS phone: with menus as the game draws them, the dock has their keys and nothing covers a typed answer', async ({
  page,
}) => {
  await menusAsDrawn(page, '?debug=1#/play/dcss');
  await newCharacter(page, 'Purist', 'Hedge Wizard');
  const sheet = gameSheet(page);
  const frame = page.frameLocator('iframe.dcss-client');
  const dock = page.getByRole('group', { name: 'Actions' });

  // Interlevel travel offers its own keys.
  await page.keyboard.press('G');
  await waitForContext(page, 'menu');
  await expect(sheet).toHaveCount(0);
  for (const name of ['Down > (>)', 'Up < (<)', 'Repeat (Tab)', 'Altars (_)'])
    await expect(dock.getByRole('button', { name, exact: true })).toBeVisible();
  await dock.getByRole('button', { name: /Close/ }).tap();
  await backToMap(page);

  // The spell list: what its own help names.
  await page.keyboard.press('I');
  await waitForContext(page, 'menu');
  await expect(frame.locator('.ui-popup').last()).toContainText('Magic Dart');
  await expect(dock.getByRole('button', { name: /^Close/ })).toBeVisible();
  await dock.getByRole('button', { name: /^Close/ }).tap();
  await backToMap(page);

  // A list of items keeps its pictures, and names stay on the screen; the dock
  // has the menu's modes, labelled with what each switches to.
  await page.keyboard.press('e');
  await waitForContext(page, 'menu');
  await expect(sheet).toHaveCount(0);
  await expect(dock.getByRole('button', { name: /^Describe/ })).toBeVisible();
  await expect(dock.getByRole('button', { name: /^→ Wield/ })).toBeVisible();
  const lines = frame.locator('.ui-popup .menu li');
  await expect(lines.first()).toBeVisible();
  expect(
    await lines.evaluateAll((nodes) =>
      nodes.every((node) => {
        const box = node.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1;
      }),
    ),
  ).toBe(true);
  await dock.getByRole('button', { name: /^→ Unequip/ }).tap();
  await expect(frame.locator('.ui-popup').last()).toContainText('Unequip which item');
  await expect(dock.getByRole('button', { name: /^→ Equip/ })).toBeVisible();
  await expect(dock.getByRole('button', { name: /^→ Take off/ })).toBeVisible();
  await dock.getByRole('button', { name: /^Close/ }).tap();
  await backToMap(page);

  // A one-key question: a button for each key it names.
  await page.keyboard.press('t');
  await waitForContext(page, 'prompt');
  await expect(dock.getByRole('button', { name: 'Shout!', exact: true })).toBeVisible();
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await backToMap(page);

  // A typed answer: its field is clear of the dock.
  await page.keyboard.press('Control+f');
  await waitForContext(page, 'text');
  const field = frame.locator('#messages input');
  await expect(field).toBeVisible();
  await expect(async () => {
    const box = (await field.boundingBox())!;
    const pane = (await frame.locator('#messages_container').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(
      Math.min(pane.y + pane.height + 1, (await dock.boundingBox())!.y),
    );
  }).toPass({ timeout: 10_000 });
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await backToMap(page);

  // The skill menu is a dialog all the same: the game's own client shows nothing of it.
  await page.keyboard.press('m');
  await waitForContext(page, 'skills');
  await expect(sheet.getByRole('heading', { name: 'Skills' })).toBeVisible();
  await tapInSheet(page, 'Close');
  await backToMap(page);
});

test('DCSS phone: a game of the release before is offered, kept on No, and goes on after Yes', async ({
  page,
}) => {
  // 880 turns with DCSS 0.34.1 in this port.
  const save = [...readFileSync(new URL('../games/dcss/tests/fixtures/Elder-0.34.1.cs', import.meta.url))];
  await page.goto('?debug=1#/play/dcss');
  await waitForContext(page, 'launcher');
  await page.evaluate(async (bytes) => {
    const { adapter } = (
      window as unknown as {
        __rogueArchive: {
          adapter: { importSaves(files: { path: string; bytes: Uint8Array }[]): Promise<void> };
        };
      }
    ).__rogueArchive;
    await adapter.importSaves([{ path: 'saves/Elder.cs', bytes: new Uint8Array(bytes) }]);
  }, save);
  await page.reload();
  const elder = page.getByRole('button', { name: /Elder/ }).first();
  const sheet = gameSheet(page);
  const question = sheet.getByRole('heading', { name: /previous release of Crawl \(0\.34\.1\)/ });
  await elder.tap();
  await expect(question).toBeVisible();
  await tapInSheet(page, 'No');
  await waitForContext(page, 'launcher');
  await elder.tap();
  await expect(question).toBeVisible();
  await tapInSheet(page, 'Yes');
  await backToMap(page);
  const player = (await dcssPlayer(page)) as { xl: number; depth: number; turn: number };
  expect(player).toMatchObject({ xl: 2, depth: 2 });
  const { turn } = player;
  await page.keyboard.press('s');
  await expect.poll(async () => (await dcssPlayer(page)).turn).toBeGreaterThan(turn);
});
