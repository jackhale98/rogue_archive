import { expect, test, type Page } from '@playwright/test';
import { cddaDebug, openCataclysm, waitForContext, waitForInputContext } from './cataclysm-dda-helpers.ts';
import { expectNoEngineLeft, noteEngines } from './memory.ts';

test.describe.configure({ timeout: 900_000 });

const dock = (page: Page) => page.getByRole('group', { name: 'Actions' });
const sheet = (page: Page) => page.getByRole('dialog');

/** New Game → its Play Now! entry, by touch, answering whatever is asked on the way. */
async function playNowByTouch(page: Page): Promise<void> {
  await dock(page)
    .getByRole('button', { name: /^New Game/ })
    .tap();
  await sheet(page)
    .getByRole('button', { name: /^Play Now! \(Default Scenario\)/ })
    .tap();
  await expect
    .poll(
      async () => {
        const d = await cddaDebug(page);
        if (d?.context === 'map') return 'map';
        // The game's report of an error in itself (one game in a hundred or so): its text is worth
        // knowing, and Continue goes on.
        if (d?.context === 'key') console.log(`Cataclysm: DDA asks for a key:\n${d.screen.trim()}`);
        const answer = sheet(page)
          .getByRole('button', { name: /^(Yes|Continue|OK)\b/ })
          .first();
        if (d?.waiting && (await answer.isVisible().catch(() => false))) await answer.tap();
        return d?.inputContext ?? null;
      },
      { timeout: 600_000, intervals: [2_000], message: 'waiting for the map after Play Now! by touch' },
    )
    .toBe('map');
}

/** Whether the game has turns it has not saved (upstream sets this after each turn). */
const unsaved = (page: Page) =>
  page.evaluate(() => !!(window as unknown as { game_unsaved?: boolean }).game_unsaved);

const player = async (page: Page) => {
  const { name, absX, absY, absZ } = (await cddaDebug(page))!.player!;
  return { name, absX, absY, absZ };
};

test('Cataclysm: DDA phone: a game by touch, from the game’s own menus', async ({ page }) => {
  await noteEngines(page);
  await openCataclysm(page);
  // The main menu's tabs as buttons; without a saved game, New Game leads.
  for (const name of [/^World/, /^Settings/, /^Help/, /^Credits/, /^New Game/])
    await expect(dock(page).getByRole('button', { name })).toBeVisible();
  await expect(dock(page).getByRole('button', { name: /^Load/ })).toHaveCount(0);
  await playNowByTouch(page);

  for (const name of [/^Inventory/, /^Look/, /^Actions/, /^More/])
    await expect(dock(page).getByRole('button', { name })).toBeVisible();
  // The status, over the map; pressing it shows all the game's sidebar says, upright and sideways.
  const status = page.getByRole('button', { name: /^Status: / });
  await expect(status).toContainText('Wield');
  await status.tap();
  await expect(sheet(page).getByRole('heading', { name: (await player(page)).name })).toBeVisible();
  const fact = (name: string) =>
    sheet(page)
      .locator('.sheet-fact')
      .filter({ has: page.locator('dt', { hasText: new RegExp(`^${name} $`) }) });
  await expect(fact('Str')).toHaveText(/^Str \d+$/);
  await expect(fact('Wield')).toHaveText(/^Wield \S/);
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 852, height: 393 });
  // Its subjects beside each other, in letters as large as the page's own, none past the edge.
  await expect
    .poll(async () => {
      const [first, place] = await Promise.all([fact('Str').boundingBox(), fact('Place').boundingBox()]);
      return !!first && !!place && place.x > first.x + 100;
    })
    .toBe(true);
  expect(
    await sheet(page)
      .locator('.game-sheet__body')
      .evaluate((body) => ({
        past: body.scrollWidth - body.clientWidth,
        small: [...body.querySelectorAll('dt, dd')].filter(
          (e) => parseFloat(getComputedStyle(e).fontSize) < 14,
        ).length,
      })),
  ).toEqual({ past: 0, small: 0 });
  await page.setViewportSize(upright);
  // From there to the game's own page on the character, and back to the map.
  await sheet(page)
    .getByRole('button', { name: /^Skills and traits/ })
    .tap();
  await expect.poll(async () => (await cddaDebug(page))?.screen ?? '').toContain('TRAITS');
  await dock(page).getByRole('button', { name: /^Back/ }).tap();
  await waitForContext(page, 'map');

  // The inventory is a sheet; an item's own menu is another; Back leaves each.
  await dock(page)
    .getByRole('button', { name: /^Inventory/ })
    .tap();
  await expect(sheet(page)).toContainText('Item hotkeys assigned');
  const item = sheet(page).getByRole('listitem').getByRole('button').first();
  // (Few characters start with nothing at all, not even clothes.)
  if (!/Weight \(lbs\): 0\.0\//.test((await sheet(page).textContent()) ?? '')) {
    await expect(sheet(page)).toContainText(/Items worn|Weapon held/i);
    await item.tap();
    await waitForInputContext(page, 'UILIST');
    await expect(sheet(page).getByRole('button', { name: /wield/i })).toBeVisible();
    await sheet(page).getByRole('button', { name: /^Back/ }).tap();
    await waitForInputContext(page, 'INVENTORY');
  }
  await sheet(page).getByRole('button', { name: /^Back/ }).tap();
  await waitForContext(page, 'map');
  await expect(sheet(page)).toHaveCount(0);

  // Looking describes what is under the cursor, over the map.
  await dock(page).getByRole('button', { name: /^Look/ }).tap();
  await waitForInputContext(page, 'LOOK');
  await expect(page.locator('.cdda-messages')).toContainText('Concealment');
  await dock(page).getByRole('button', { name: /^Back/ }).tap();
  await waitForContext(page, 'map');

  // The pad walks (or waits, where all sides are blocked, with its centre).
  const pad = page.getByRole('group', { name: 'Movement' });
  await pad.getByRole('button', { name: /^Pause/ }).tap();
  await expect.poll(() => unsaved(page)).toBe(true);

  // Hidden (another app, another tab), the game saves by itself.
  const setHidden = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (value ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  await expect.poll(() => unsaved(page), { timeout: 30_000 }).toBe(false);
  await setHidden(false);
  await waitForContext(page, 'map');

  // Save and leave from the shell, then continue from the main menu.
  await pad.getByRole('button', { name: /^Pause/ }).tap();
  await expect.poll(() => unsaved(page)).toBe(true);
  const before = await player(page);
  await page.getByRole('link', { name: 'Back to library' }).tap();
  await sheet(page).getByRole('button', { name: 'Save and leave' }).tap();
  await expect(page).toHaveURL(/#\/(games\/cataclysm-dda)?$/, { timeout: 60_000 });
  // Nothing of the game stays: a phone has no room for a second one.
  await expectNoEngineLeft(page);

  await openCataclysm(page);
  await dock(page).getByRole('button', { name: /^Load/ }).tap();
  // The world has one character: the game still asks which.
  await sheet(page)
    .getByRole('button', { name: new RegExp(before.name) })
    .tap();
  await waitForContext(page, 'map', 300_000);
  expect(await player(page)).toEqual(before);
});

/** Runs one of the game's commands, as the page's buttons do. */
const command = (page: Page, commandId: string) =>
  page.evaluate((id) => {
    const { adapter } = (
      window as unknown as { __rogueArchive: { adapter: { sendInput(input: object): void } } }
    ).__rogueArchive;
    adapter.sendInput({ type: 'command', commandId: id });
  }, commandId);

/** Where the game's canvas is on the page, and the size of one of its pixels there. */
const canvasOnPage = (page: Page) =>
  page.locator('canvas.cdda-canvas').evaluate((canvas: HTMLCanvasElement) => {
    const box = canvas.getBoundingClientRect();
    return {
      left: box.left,
      top: box.top,
      right: box.right,
      bottom: box.bottom,
      scale: box.width / canvas.width,
      dots: (box.width / canvas.width) * devicePixelRatio,
      page: [innerWidth, innerHeight] as const,
    };
  });

const backToMapByTouch = async (page: Page) => {
  for (let i = 0; i < 4 && (await cddaDebug(page))?.context !== 'map'; i++) {
    await dock(page).getByRole('button', { name: /^Back/ }).tap();
    await page.waitForTimeout(800);
  }
  await waitForContext(page, 'map');
};

/** Throws something of the character's, as far as the game asking where. */
async function startThrowing(page: Page): Promise<void> {
  // (What is too large to store is dropped.)
  const answer = sheet(page).getByRole('button', {
    name: /^(\d? ?(Store|Drop) |Y? ?Yes)/,
    disabled: false,
  });
  const items = sheet(page).getByRole('listitem').getByRole('button');
  // Not all of it can be thrown (what is worn below something else, what is too heavy).
  for (let item = 0; item < 6; item++) {
    await command(page, 'throw');
    await waitForInputContext(page, 'INVENTORY');
    await items.nth(item).tap();
    await expect
      .poll(
        async () => {
          // What was in hand goes somewhere first, and worn things are taken off.
          if (await answer.first().isVisible())
            await answer
              .first()
              .tap({ timeout: 5_000 })
              .catch(() => undefined);
          const d = await cddaDebug(page);
          return d?.waiting ? d.inputContext : null;
        },
        { timeout: 30_000, message: 'waiting to aim, or for the map' },
      )
      .toMatch(/^(TARGET|DEFAULTMODE)$/);
    if ((await cddaDebug(page))?.inputContext === 'TARGET') return;
  }
  throw new Error('nothing the character has can be thrown');
}

test('Cataclysm: DDA phone: the map in tiles fills the page, and the game’s screens fit it', async ({
  page,
}) => {
  page.setDefaultTimeout(60_000);
  await openCataclysm(page);
  await playNowByTouch(page);
  const messages = page.locator('.cdda-messages');

  // From edge to edge, at whole dots of the screen to a pixel, with enough of the surroundings:
  // upright, held sideways, and upright again.
  const upright = page.viewportSize()!;
  const filled = async () => {
    await expect
      .poll(
        async () => {
          const { left, top, right, bottom, page: size } = await canvasOnPage(page);
          return left <= 0 && top <= 0 && right >= size[0] && bottom >= size[1];
        },
        { timeout: 30_000, message: 'waiting for the map to fill the page' },
      )
      .toBe(true);
    return canvasOnPage(page);
  };
  const before = await filled();
  expect(before.dots).toBeCloseTo(Math.round(before.dots), 2);
  expect(before.page[0] / (32 * before.scale)).toBeGreaterThan(14);
  await page.setViewportSize({ width: 852, height: 330 });
  await expect
    .poll(
      async () => {
        const { top, bottom, page: size } = await canvasOnPage(page);
        return top <= 0 && bottom >= size[1] && bottom - top < 2 * size[1];
      },
      { timeout: 30_000, message: 'waiting for the map to fit the page held sideways' },
    )
    .toBe(true);
  await page.setViewportSize(upright);
  expect((await filled()).scale).toBeCloseTo(before.scale, 3);

  // What the game asks at the top of its screen is where it can be read.
  await command(page, 'smash');
  await waitForContext(page, 'direction');
  await expect(messages).toContainText('Smash where?');
  await backToMapByTouch(page);

  // Aiming, upright and sideways: the game's panel keeps to the sidebar's columns, which the page does
  // not show, and what it says is with the messages.
  await startThrowing(page);
  const aiming = async (sideways: boolean) => {
    await expect
      .poll(async () => {
        const d = (await cddaDebug(page))!;
        const title = d.screen.split('\n').find((row) => row.includes('< Throwing ')) ?? '';
        return [d.size[0] > 2 * d.size[1], [...title].indexOf('┌') - (d.size[0] - d.sidebar[1])];
      })
      .toEqual([sideways, 0]);
    for (const said of ['Range:', 'Steadiness [', /Current Aim +\d+ moves \[/])
      await expect(messages).toContainText(said);
  };
  await aiming(false);
  await page.setViewportSize({ width: 852, height: 330 });
  await aiming(true);
  await page.setViewportSize(upright);
  await aiming(false);
  await backToMapByTouch(page);

  // Looking: a tap moves the cursor there, and the game goes on describing.
  await dock(page).getByRole('button', { name: /^Look/ }).tap();
  await waitForInputContext(page, 'LOOK');
  await expect(messages).toContainText('You (');
  await page.touchscreen.tap(upright.width / 2 + 90, upright.height / 3);
  await expect(messages).not.toContainText('You (');
  expect((await cddaDebug(page))?.inputContext).toBe('LOOK');
  await backToMapByTouch(page);

  // The overmap has no sidebar here: what its legend says is with the messages.
  await command(page, 'map');
  await waitForInputContext(page, 'OVERMAP');
  await expect(messages).toContainText('LEVEL 0');
  await backToMapByTouch(page);

  // A whole screen is small here, so it can be made larger; and it is all there once it has its new size.
  await command(page, 'craft');
  await waitForInputContext(page, 'CRAFTING');
  await expect.poll(async () => (await cddaDebug(page))?.screen ?? '').toMatch(/WEAPON[\s\S]*Keybindings/);
  const whole = await canvasOnPage(page);
  expect(whole.right).toBeLessThanOrEqual(whole.page[0] + 1);
  await page.getByRole('button', { name: 'Larger text' }).tap();
  await expect.poll(async () => (await canvasOnPage(page)).scale).toBeGreaterThan(whole.scale * 1.2);
  await page.getByRole('button', { name: 'Whole screen' }).tap();
  await backToMapByTouch(page);
  await filled();

  // Time that passes by itself can be stopped. (With an alarm clock the game first asks which, and
  // without a watch it knows no hours.)
  await command(page, 'wait');
  const long = sheet(page).getByRole('button', { name: /^Wait till midnight/ });
  const awhile = sheet(page).getByRole('button', { name: /Wait a while/ });
  await expect(long.or(awhile)).toBeVisible();
  if (await awhile.isVisible()) await awhile.tap();
  await long.tap();
  // What the game says of it is with the messages, above the button that stops it. Something heard or
  // seen interrupts it too, as the world has it: that is not what is tried here.
  const stop = dock(page).getByRole('button', { name: /^Stop/ });
  const ignore = sheet(page).getByRole('button', { name: /^Ignore this distraction/ });
  const tapped = (button: typeof stop) =>
    button.tap({ timeout: 5_000 }).then(
      () => true,
      () => false,
    );
  await expect
    .poll(
      async () => {
        if (await ignore.isVisible()) await tapped(ignore);
        const d = await cddaDebug(page);
        const said = await messages.innerText().catch(() => '');
        return d?.wait && d.context === 'busy' ? [d.wait, said.split('\n').at(-1)] : null;
      },
      { timeout: 60_000, intervals: [200], message: 'waiting for the note that time passes' },
    )
    .toEqual([{ text: 'waiting…', stops: true }, expect.stringMatching(/^waiting…$/i)]);
  await expect
    .poll(
      async () => {
        if (await ignore.isVisible()) await tapped(ignore);
        else if (await stop.isVisible()) return tapped(stop);
        return false;
      },
      { timeout: 60_000, intervals: [200], message: 'waiting for the button that stops waiting' },
    )
    .toBe(true);
  await sheet(page).getByRole('button', { name: /^Yes/ }).tap({ timeout: 60_000 });
  await waitForContext(page, 'map');
});

test('Cataclysm: DDA phone: the Display setting plays in text (less memory)', async ({ page }) => {
  // The game's menu (the gear) holds its settings; Display applies the next time the game starts.
  await openCataclysm(page);
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByRole('dialog').getByLabel('Display').selectOption('text');
  // Settings are stored in IndexedDB: let the write land before the game starts again.
  await page.waitForTimeout(500);
  await page.reload();
  await openCataclysm(page);
  await playNowByTouch(page);
  // In text mode the map is drawn as characters (curses text): the player is an @.
  await expect.poll(async () => (await cddaDebug(page))?.screen ?? '').toContain('@');

  // A character who has not moved yet is kept too.
  const { name } = await player(page);
  await page.getByRole('link', { name: 'Back to library' }).tap();
  await sheet(page).getByRole('button', { name: 'Save and leave' }).tap();
  await expect(page).toHaveURL(/#\/(games\/cataclysm-dda)?$/, { timeout: 60_000 });
  await openCataclysm(page);
  await dock(page).getByRole('button', { name: /^Load/ }).tap();
  await expect(sheet(page).getByRole('button', { name: new RegExp(name) })).toBeVisible();
});

test('Cataclysm: DDA phone: the game’s report of an error can be read, continued and silenced', async ({
  page,
}) => {
  // The game reads its pickup rules at start: a damaged file is an error it reports, with Space or I to go on.
  await openCataclysm(page);
  const damage = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          __rogueArchive: {
            adapter: {
              importSaves(files: { path: string; bytes: Uint8Array; modifiedAt: number }[]): Promise<void>;
            };
          };
        }
      ).__rogueArchive.adapter.importSaves(
        ['auto_pickup.json', 'safemode.json'].map((name) => ({
          path: `config/${name}`,
          bytes: new TextEncoder().encode('{ damaged'),
          modifiedAt: 0,
        })),
      ),
    );
  await damage();
  await page.reload();
  await page.goto('?debug=1#/play/cataclysm-dda');
  const report = page.getByRole('dialog', { name: 'Cataclysm reports an error' });
  await expect(report).toContainText('auto_pickup.json', { timeout: 240_000 });
  await expect(report.getByRole('button', { name: /^Don't show this one again/ })).toBeVisible();
  await report.getByRole('button', { name: /^Continue/ }).tap();
  await expect(report).toContainText('safemode.json', { timeout: 30_000 });
  await report.getByRole('button', { name: /^Don't show this one again/ }).tap();
  await waitForContext(page, 'title', 240_000);
  await expect(report).toHaveCount(0);

  // As the game draws it: the same two answers in the dock.
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: /^Menus/ })
    .selectOption({ label: 'As the game draws them' });
  await page.waitForTimeout(500);
  await damage();
  await page.reload();
  await page.goto('?debug=1#/play/cataclysm-dda');
  await waitForContext(page, 'key', 240_000);
  await expect(dock(page).getByRole('button', { name: /^Don't show again/ })).toBeVisible();
  await dock(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  await expect.poll(async () => (await cddaDebug(page))?.screen ?? '').toContain('safemode.json');
  await dock(page)
    .getByRole('button', { name: /^Continue/ })
    .tap();
  await waitForContext(page, 'title', 240_000);
});
