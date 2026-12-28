import { expect, test, type Page } from '@playwright/test';
import {
  rogueContext,
  screenText,
  settle as settleMap,
  skipIfKilled,
  startRogue,
  waitForContext,
} from './rogue-helpers.ts';

test.describe.configure({ timeout: 180_000 });
// A tap that cannot happen fails at that step instead of at the test timeout.
test.use({ actionTimeout: 15_000 });

test('Rogue phone: status band, thumb pad, dock, pack and direction prompt', async ({ page }) => {
  await startRogue(page, 'Thumbs');
  await expect(page.locator('.rogue-band')).toContainText(/Hp \d+\/\d+/);
  const dock = page.getByRole('group', { name: 'Actions' });
  const dialog = page.locator('dialog.game-sheet[open]');
  // The hero can start on the stairs, an item or beside a monster: then the dock leads with them.
  for (const name of [/^(Search|Pick up)/, /^(Rest|Fight|Throw)/, /^Pack/, /^(Run|Down >)/, /^Look/])
    await expect(dock.getByRole('button', { name })).toBeVisible();

  // The pad moves the hero. The dungeon is random: a monster can interrupt
  // with --More-- (Continue), and a trap or item can leave a question or a
  // list on screen; settle() gets back to the map before each step.
  const pad = page.getByRole('group', { name: 'Movement' });
  const settle = async () => {
    // The map must be seen twice in a row: the context lags a tap by a moment.
    let maps = 0;
    for (let i = 0; i < 40 && maps < 2; i++) {
      await page.waitForTimeout(150);
      const context = await rogueContext(page);
      if (context === 'map') {
        maps++;
        continue;
      }
      maps = 0;
      await skipIfKilled(page, context);
      if (context === 'more') await dock.getByRole('button', { name: /Continue/ }).tap();
      else if (context !== 'busy') await page.keyboard.press('Escape');
    }
    await waitForContext(page, 'map', 5_000);
  };
  for (const name of [/Move left/, /Move right/, /Move up \(/, /Move down \(/]) {
    await settle();
    await pad.getByRole('button', { name }).tap();
  }
  await settle();
  await expect.poll(() => screenText(page)).toContain('Level: 1');

  // Pack: the whole inventory in a dialog, closed from it.
  await settle();
  await dock.getByRole('button', { name: /^Pack/ }).tap();
  await expect(dialog.getByRole('button', { name: /food/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).tap();
  await waitForContext(page, 'map');

  // An item question answered by a tap: Eat, then the food.
  await settle();
  await page.keyboard.press('e');
  await dialog.getByRole('button', { name: /food/ }).tap();
  await expect(dialog).toHaveCount(0);
  await settle();

  // Fight asks for a direction: the pad answers it, Cancel backs out. (With a
  // monster next to the hero the button fights it at once, "Fight ↖K"; plain
  // Fight is in its fan, as it is in Rest's with nobody about.)
  await settle();
  const fight = dock.getByRole('button', { name: /^(Rest|Fight|Throw|Zap)/ });
  await expect(fight).toBeVisible();
  await page.waitForTimeout(300);
  const fightLabel = (await fight.getAttribute('aria-label'))!;
  if (fightLabel === 'Fight (f)') await fight.tap();
  else await fanChoose(page, fightLabel, /^Fight\s*f$/);
  await waitForContext(page, 'direction');
  await expect(pad).toBeVisible();
  await dock.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');

  // Display (Menu): the map is drawn with each tile style, and back to text.
  await settle();
  const tileStyle = () =>
    page.evaluate(
      () =>
        (window as unknown as { __rogueArchive: { adapter: { debug: { tileStyle: string | null } } } })
          .__rogueArchive.adapter.debug.tileStyle,
    );
  // --More-- continues by itself unless the original wait is chosen.
  await page.getByRole('button', { name: 'Menu' }).tap();
  await expect(page.getByLabel('--More-- prompts')).toHaveValue('auto');
  await page.keyboard.press('Escape');
  for (const style of ['tiles', 'one-bit', 'text']) {
    await page.getByRole('button', { name: 'Menu' }).tap();
    await page.getByLabel('Display').selectOption(style);
    await page.keyboard.press('Escape');
    await expect.poll(tileStyle).toBe(style === 'text' ? null : style);
  }
});

/** Long-presses a dock button, slides onto a fan option and releases there. */
async function fanChoose(page: Page, button: string, option: RegExp): Promise<void> {
  const selector = `.dock-button[aria-label="${button}"]`;
  const box = (await page.locator(selector).boundingBox())!;
  const pointer = { pointerId: 9, pointerType: 'touch', isPrimary: true };
  await page.dispatchEvent(selector, 'pointerdown', {
    ...pointer,
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
    button: 0,
    buttons: 1,
  });
  const item = page.getByRole('menuitem', { name: option });
  await expect(item).toBeVisible();
  const target = (await item.boundingBox())!;
  const at = { clientX: target.x + target.width / 2, clientY: target.y + target.height / 2 };
  await page.dispatchEvent(selector, 'pointermove', { ...pointer, ...at, buttons: 1 });
  await page.dispatchEvent(selector, 'pointerup', { ...pointer, ...at, button: 0 });
  await expect(item).toBeHidden();
}

interface LeadsDebug {
  run: string | false;
  leads: { adjacent: { key: string }[] } | null;
  rowText(y: number): string;
}

test('Rogue phone: counts and the careful run in the Search fan, one-gesture fight, throwing', async ({
  page,
}) => {
  await startRogue(page, 'Leads');
  const dock = page.getByRole('group', { name: 'Actions' });
  const pad = page.getByRole('group', { name: 'Movement' });
  const dialog = page.locator('dialog.game-sheet[open]');
  const settle = () => settleMap(page);
  const read = () =>
    page.evaluate(() => {
      const d = (window as unknown as { __rogueArchive: { adapter: { debug: LeadsDebug } } }).__rogueArchive
        .adapter.debug;
      return { run: d.run, adjacent: d.leads?.adjacent.map((foe) => foe.key) ?? [], top: d.rowText(0) };
    });

  // The first button is Search, or Pick up when the hero stands on an item
  // (the hero can start on one); both fan out the same actions.
  const first = async () => (await dock.locator('.dock-button').first().getAttribute('aria-label'))!;

  // Search ×10 (10s) from the fan: Rogue takes the count.
  await settle();
  await fanChoose(page, await first(), /Search 10 turns/);
  await settle();
  expect((await read()).top).not.toMatch(/illegal command/);

  // The careful run (Ctrl+direction) latches; any other action lets go of it.
  await fanChoose(page, await first(), /Run, stopping beside anything/);
  await expect(dock.getByRole('button', { name: /^Run ⌃/ })).toHaveAttribute('aria-pressed', 'true');
  expect((await read()).run).toBe('run-ctrl');
  await dock.getByRole('button', { name: /^Pack/ }).tap();
  await expect(dialog).toContainText('Pack');
  expect((await read()).run).toBe(false);
  await dialog.getByRole('button', { name: 'Close' }).tap();
  await settle();
  await expect(dock.getByRole('button', { name: /^(Search|Pick up)/ })).toBeVisible();
  // Latched, a move runs (a control code, which Rogue reads as a run) and lets go.
  await fanChoose(page, await first(), /Run, stopping beside anything/);
  await expect(dock.getByRole('button', { name: /^Run ⌃/ })).toBeVisible();
  await pad.getByRole('button', { name: /Move left/ }).tap();
  await expect.poll(async () => (await read()).run).toBe(false);
  await settle();
  expect((await read()).top).not.toMatch(/illegal command/);

  // Fight at a direction in one gesture (f + direction, as "Fight ↖B" sends):
  // where no monster stands Rogue answers at once, with no direction prompt.
  await settle();
  const { adjacent } = await read();
  const empty = [...'hjklyubn'].find((key) => !adjacent.includes(key))!;
  await page.evaluate((key) => {
    const adapter = (
      window as unknown as {
        __rogueArchive: { adapter: { sendInput(input: { type: 'command'; commandId: string }): void } };
      }
    ).__rogueArchive.adapter;
    adapter.sendInput({ type: 'command', commandId: `fight-at:${key}` });
  }, empty);
  await expect.poll(async () => (await read()).top).toMatch(/no monster there/);

  // Throw asks for a direction first (the pad), then what, arrows first.
  await settle();
  await page.waitForTimeout(300);
  await dock.getByRole('button', { name: 'More', exact: true }).tap();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Throw/ })
    .tap();
  await waitForContext(page, 'direction');
  await pad.getByRole('button', { name: /Move left/ }).tap();
  await expect(dialog.getByRole('button', { name: /arrows/ })).toBeVisible();
  // Cancel leaves the question.
  await dialog.getByRole('button', { name: /^Cancel/ }).tap();
  await waitForContext(page, 'map');
});

test('Rogue phone: a new game and its end, by touch alone', async ({ page }) => {
  await page.goto('?debug=1#/play/rogue');
  const start = page.locator('.ra-start');
  await expect(start).toBeVisible({ timeout: 120_000 });
  // A name is ready (no keyboard needed); Random name picks another.
  const name = start.getByLabel('New character');
  await expect(name).toHaveValue(/^[A-Z][a-z]+$/);
  await start.getByRole('button', { name: 'Random name' }).tap();
  await expect(name).toHaveValue(/^[A-Z][a-z]+$/);
  await start.getByRole('button', { name: 'Start' }).tap();
  await waitForContext(page, 'map');

  // Quit from the command list: Rogue's "really quit?", then its last screen.
  const dock = page.getByRole('group', { name: 'Actions' });
  await settleMap(page);
  await page.waitForTimeout(300);
  await dock.getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('dialog').getByRole('button', { name: /^Quit/ }).tap();
  const dialog = page.locator('dialog.game-sheet[open]');
  await expect(dialog).toContainText('Really quit?');
  await dialog.getByRole('button', { name: /^Quit/ }).tap();
  await expect(dialog).toContainText(/leaves level \d+ with \d+ gold/);
  await dialog.getByRole('button', { name: 'Continue' }).tap();
  // Back at the start screen, ready for another game.
  await expect(start).toBeVisible();
  await expect(start.getByRole('status')).toContainText('game is over');
  await expect(start.getByRole('button', { name: 'Start' })).toBeEnabled();
});
