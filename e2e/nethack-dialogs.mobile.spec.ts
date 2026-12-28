import { expect, test } from '@playwright/test';
import { nethack, startNetHack, toMap, waitForContext } from './nethack-helpers.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';

// On a phone NetHack's lists, questions, typed answers, texts and # commands are the site's dialogs.
test.describe.configure({ timeout: 120_000 });

test('NetHack phone: the pack, an item’s own actions, dropping some of a stack, # commands, typed answers', async ({
  page,
}) => {
  await startNetHack(page, 'Dialog');
  await tapInSheet(page, 'Let me choose');
  await tapInSheet(page, /a Samurai/);
  // (Samurai are human and lawful: only the gender is asked.)
  await tapInSheet(page, /^male/);
  await expect(gameSheet(page).getByRole('heading', { name: 'Is this ok?' })).toBeVisible();
  await tapInSheet(page, /Yes; start game/);
  // The introduction flows to the width of the phone.
  await expect(gameSheet(page)).toContainText('After the Creation, the cruel god Moloch rebelled against');
  const text = gameSheet(page).locator('.game-sheet__text');
  expect(await text.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await toMap(
    page,
    () => tapInSheet(page, 'Close'),
    () => tapInSheet(page, /No, just start play/),
  );

  const dock = page.getByRole('group', { name: 'Actions' });
  const command = async (name: RegExp) => {
    await dock.getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog').getByRole('button', { name }).first().tap();
  };

  // The pack: its classes are headings, a line opens what NetHack offers for the item.
  await page.keyboard.press('i');
  const sheet = gameSheet(page);
  await expect(sheet.getByRole('heading', { name: 'Inventory' })).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Weapons' })).toBeVisible();
  await tapInSheet(page, /katana/);
  await expect(sheet.getByRole('heading', { name: /Do what with the katana\?/ })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^Drop this item/ })).toBeVisible();
  await tapInSheet(page, 'Cancel');
  await waitForContext(page, 'map');

  // Dropping three of the arrows: the type of item, then the items with a count.
  await command(/^Drop several/);
  await tapInSheet(page, /^All types/);
  await tapInSheet(page, 'Drop');
  const arrows = sheet.getByRole('checkbox', { name: /ya \(in quiver/ });
  await expect(arrows).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'All', exact: true })).toBeVisible();
  await arrows.tap();
  await expect(arrows).toHaveAttribute('aria-checked', 'true');
  const count = sheet.getByRole('textbox', { name: 'Count' });
  await count.fill('3');
  await count.press('Tab');
  await tapInSheet(page, 'Drop');
  await waitForContext(page, 'map');
  await page.getByRole('button', { name: 'Message log' }).tap();
  await expect(page.getByRole('dialog')).toContainText(/You drop 3 .*ya/);
  await page.keyboard.press('Escape');

  // "#": the extended commands this NetHack has, narrowed as they are typed.
  await page.keyboard.press('#');
  await waitForContext(page, 'extcmd');
  await expect(sheet.getByRole('heading', { name: 'Extended commands' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^#shell/ })).toHaveCount(0);
  await tapInSheet(page, /^#annotate/);
  // A typed answer: a field, with the question over it.
  await waitForContext(page, 'getlin');
  await expect(sheet).toContainText('What do you want to call this dungeon level?');
  await sheet.getByRole('textbox').fill('home of the ya');
  await sheet.getByRole('textbox').press('Enter');
  await waitForContext(page, 'map');
  await expect(sheet).toHaveCount(0);
  await page.keyboard.press('Control+o');
  await expect(sheet).toContainText('home of the ya');
  await tapInSheet(page, 'Close');
  await waitForContext(page, 'map');

  // A direction is chosen on the map: the question is on the band, whole.
  await page.keyboard.press('Control+d');
  await waitForContext(page, 'direction');
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.nethack-band')).toContainText('In what direction?');
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');
  expect((await nethack(page))?.inGame).toBe(true);
});
