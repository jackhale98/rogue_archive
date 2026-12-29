import { expect, test, type Page } from '@playwright/test';
import { startCharacter as startDcss, dcssContext } from './dcss-helpers.ts';
import { gameContext, openBrogue, screenText, waitForScreenText, waitInGame } from './helpers.ts';
import { openHyperRogue, turns as hyperTurns, waitForContext as waitHyper } from './hyperrogue-helpers.ts';
import {
  command as infraCommand,
  infraArcana,
  newCharacter as newInfraArcana,
  openInfraArcana,
} from './infra-arcana-helpers.ts';
import { intoTheVillage, ivan, newGame as newIvan, openIvan, walk as walkIvan } from './ivan-helpers.ts';
import { newGame as newNLarn, nlarn, openNLarn, walk as walkNLarn } from './nlarn-helpers.ts';
import { newGame as newUmoria, openUmoria, umoria, walk as walkUmoria } from './umoria-helpers.ts';
import { startRogue } from './rogue-helpers.ts';
import { newCharacter as newAngband, openAngband, screenText as angbandScreen } from './angband-helpers.ts';
import { openSil, screenText as silScreen, silContext, waitForContext as waitSil } from './sil-q-helpers.ts';

test.describe.configure({ timeout: 300_000 });

/** Back to the library: with a game in progress, the shell asks how to leave first. */
async function leaveDialog(page: Page) {
  await page.getByRole('link', { name: 'Back to library' }).click();
  const dialog = page.getByRole('dialog', { name: /^Leave / });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('Leaving asks first: Keep playing stays, Save and leave saves (Rogue)', async ({ page }) => {
  await startRogue(page, 'Leaver');
  const dialog = await leaveDialog(page);
  await expect(dialog).toContainText('Your game is kept');
  await dialog.getByRole('button', { name: 'Keep playing' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/play\/rogue/);

  await (await leaveDialog(page)).getByRole('button', { name: 'Save and leave' }).click();
  await expect(page).toHaveURL(/#\/games\/rogue$/, { timeout: 30_000 });
  await page.goto('#/play/rogue');
  await expect(page.locator('.ra-start').getByRole('button', { name: /Continue Leaver/ })).toBeVisible({
    timeout: 60_000,
  });
  // At the start screen nothing is in progress: leaving needs no question.
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/rogue$/);
});

test('Save and leave (Brogue): a named save on the title screen', async ({ page }) => {
  await openBrogue(page);
  await page.keyboard.press('n');
  await waitInGame(page);
  await expect.poll(() => gameContext(page)).toBe('map');
  const dialog = await leaveDialog(page);
  await expect(dialog.getByRole('button', { name: 'Leave (kept as LastGame)' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save and leave' }).click();
  await expect(page).toHaveURL(/#\/games\/brogue-ce$/, { timeout: 30_000 });
  // The named save is listed on the title screen.
  // (Reloaded, as the save test does: the title menu then takes keys at once.)
  await openBrogue(page);
  await page.reload();
  await waitForScreenText(page, 'New Game');
  await page.keyboard.press('p');
  await page.keyboard.press('l');
  await waitForScreenText(page, 'Open saved game:');
  expect(await screenText(page)).toContain('Saved CE 1.15.1');
});

test('Leaving DCSS asks nothing: the character is kept as it is and continues', async ({ page }) => {
  await startDcss(page, 'Leaver');
  // Each step's first choice, by its key, until there are none left.
  await expect(async () => {
    if ((await dcssContext(page)) === 'start') await page.keyboard.press('a');
    expect(await dcssContext(page)).toBe('map');
  }).toPass({ timeout: 90_000, intervals: [1200] });
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/dcss$/, { timeout: 60_000 });
  await page.goto('?debug=1#/play/dcss');
  await expect(page.locator('.dcss-launcher').getByRole('button', { name: /Continue Leaver/ })).toBeVisible({
    timeout: 120_000,
  });
});

test('Save and leave (Sil-Q): "Saving game... done." before leaving', async ({ page }) => {
  await openSil(page);
  await page.locator('canvas').first().click();
  await page.keyboard.press('b');
  for (let i = 0; i < 12 && (await silContext(page)) !== 'map'; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
  }
  await waitSil(page, 'map');
  const dialog = await leaveDialog(page);
  await expect(dialog).toContainText('Save and leave keeps everything up to now');
  await dialog.getByRole('button', { name: 'Save and leave' }).click();
  await expect(page).toHaveURL(/#\/games\/sil-q$/, { timeout: 30_000 });
  // The saved character opens from Sil's title menu.
  await openSil(page);
  await expect.poll(() => silScreen(page)).toContain('c) Open saved character');
});

test('Leaving HyperRogue says the game ends (no Orb of Safety), once a turn was played', async ({ page }) => {
  await openHyperRogue(page);
  await waitHyper(page, 'map');
  // Nothing done yet: nothing to ask about.
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/hyperrogue$/, { timeout: 30_000 });
  await openHyperRogue(page);
  await waitHyper(page, 'map');
  await page.keyboard.press('.');
  await expect.poll(() => hyperTurns(page), { timeout: 30_000 }).toBeGreaterThan(0);
  const dialog = await leaveDialog(page);
  await expect(dialog).toContainText('leaving ends this game');
  await dialog.getByRole('button', { name: 'End this game and leave' }).click();
  await expect(page).toHaveURL(/#\/games\/hyperrogue$/, { timeout: 30_000 });
});

test('Save and leave (Angband): "Saving game... done.", then the character is in the savefile menu', async ({
  page,
}) => {
  await newAngband(page, 'Leaver');
  const dialog = await leaveDialog(page);
  await expect(dialog).toContainText('Save and leave keeps everything up to now');
  await expect(dialog.getByRole('button', { name: 'Leave without saving' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save and leave' }).click();
  await expect(page).toHaveURL(/#\/games\/angband$/, { timeout: 30_000 });
  await openAngband(page);
  await expect.poll(() => angbandScreen(page)).toContain('Use Leaver');
});

test('Save and leave (Infra Arcana): the level goes on where it was left', async ({ page }) => {
  await newInfraArcana(page, 'Leaver');
  await infraCommand(page, 'move-e');
  const before = (await infraArcana(page))!.ask!;
  const dialog = await leaveDialog(page);
  await dialog.getByRole('button', { name: 'Save and leave' }).click();
  await expect(page).toHaveURL(/#\/games\/infra-arcana$/, { timeout: 30_000 });
  await openInfraArcana(page, 'map');
  const after = (await infraArcana(page))!.ask!;
  expect(after.hud).toEqual(before.hud);
  expect(after.at).toEqual(before.at);
  // At the main menu nothing is in progress: leaving needs no question.
  await infraCommand(page, 'quit');
  await page.keyboard.press('y');
  await expect.poll(async () => (await infraArcana(page))?.ask?.screen).toBe('main');
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/infra-arcana$/);
});

test('Leaving IVAN: the game is kept as it is and goes on', async ({ page }) => {
  await openIvan(page);
  await newIvan(page, 'Leaver');
  await intoTheVillage(page);
  const before = (await walkIvan(page)).ask!;
  // At once, before the game has kept the step by itself.
  const dialog = await leaveDialog(page);
  await expect(dialog).toContainText('Your game is kept as it is');
  await dialog.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page).toHaveURL(/#\/games\/ivan$/, { timeout: 30_000 });
  // (The game that was left has stopped: the next one does not wait for it.)
  const left = Date.now();
  await openIvan(page, 'command');
  expect(Date.now() - left).toBeLessThan(12_000);
  const after = (await ivan(page))!.ask!;
  expect(after.status).toEqual(before.status);
  expect(after.view!.player).toEqual(before.view!.player);
});

test('Leaving Umoria: the game is kept as it is and goes on', async ({ page }) => {
  await openUmoria(page);
  await newUmoria(page, 'Leaver');
  const before = (await walkUmoria(page)).ask!;
  // At once, before the game has kept the step by itself.
  const dialog = await leaveDialog(page);
  await expect(dialog).toContainText('Your game is kept as it is');
  await dialog.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page).toHaveURL(/#\/games\/umoria$/, { timeout: 30_000 });
  // Whoever left may want another character: the start screen has them all.
  await openUmoria(page);
  await page.getByRole('button', { name: /^Continue Leaver/ }).click();
  await expect.poll(async () => (await umoria(page))?.context).toBe('map');
  const after = (await umoria(page))!.ask!;
  expect(after.scene!.at).toEqual(before.scene!.at);
  expect(after.status).toEqual(before.status);
  // With nothing in progress there is nothing to ask.
  await page.keyboard.press('Control+x');
  await expect.poll(async () => (await umoria(page))?.ask?.ask.kind).toBe('more');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await umoria(page))?.ask?.ask.kind).toBe('scores');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await umoria(page))?.context).toBe('start');
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/umoria$/);
});

test('Leaving NLarn: the game is kept as it is and goes on', async ({ page }) => {
  await openNLarn(page);
  await newNLarn(page, 'Leaver');
  const before = (await walkNLarn(page)).ask!;
  // At once, before the game has kept the step by itself.
  const dialog = await leaveDialog(page);
  await expect(dialog).toContainText('Your game is kept as it is');
  await dialog.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page).toHaveURL(/#\/games\/nlarn$/, { timeout: 30_000 });
  // Whoever left may want another character: the start screen has them all.
  await openNLarn(page);
  await page.getByRole('button', { name: /^Continue Leaver/ }).click();
  await expect.poll(async () => (await nlarn(page))?.context).toBe('map');
  const after = (await nlarn(page))!.ask!;
  expect(after.scene!.at).toEqual(before.scene!.at);
  expect(after.status).toEqual(before.status);
  // With nothing in progress there is nothing to ask.
  await page.keyboard.press('Control+s');
  await expect.poll(async () => (await nlarn(page))?.context).toBe('start');
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/games\/nlarn$/);
});
