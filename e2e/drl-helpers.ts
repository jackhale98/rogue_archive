import { expect, type Locator, type Page } from '@playwright/test';

interface DrlDebug {
  context: string | null;
  inGame: boolean;
  hasSave: boolean;
  state: { name: string; health: number; level: string } | null;
  screenText(): string;
  views(): string[];
}

export interface DrlSnapshot {
  context: string | null;
  inGame: boolean;
  hasSave: boolean;
  state: DrlDebug['state'];
  text: string;
  views: string[];
}

export function drl(page: Page): Promise<DrlSnapshot | null> {
  return page.evaluate(() => {
    const d = (window as unknown as { __rogueArchive?: { adapter: { debug: DrlDebug } } }).__rogueArchive
      ?.adapter.debug;
    return d
      ? {
          context: d.context,
          inGame: d.inGame,
          hasSave: d.hasSave,
          state: d.state,
          text: d.screenText(),
          views: d.views(),
        }
      : null;
  });
}

export async function screenText(page: Page): Promise<string> {
  return (await drl(page))?.text ?? '';
}

export async function waitForText(page: Page, text: RegExp, timeout = 60_000): Promise<void> {
  await expect.poll(() => screenText(page), { timeout, message: `waiting for ${text}` }).toMatch(text);
}

export async function waitForContext(page: Page, context: string, timeout = 60_000): Promise<void> {
  await expect
    .poll(async () => (await drl(page))?.context ?? null, {
      timeout,
      message: `waiting for the ${context} context`,
    })
    .toBe(context);
}

/** Opens DRL and waits for its first screen (the welcome text on a first run, or its main menu). */
export async function openDrl(page: Page): Promise<void> {
  // Not the session before this one, whose last screen the hook still shows for a moment.
  await page.evaluate(() => {
    (window as unknown as { __rogueArchive?: unknown }).__rogueArchive = undefined;
  });
  await page.goto('?debug=1#/play/drl');
  await waitForText(page, /Press <Enter> to continue|New game|Continue game/, 120_000);
}

/** Enter through DRL's first texts (a first run's welcome, the credits) to its main menu. */
export async function toMainMenu(page: Page, press: (key: string) => Promise<void>): Promise<void> {
  await expect(async () => {
    if (/Press <Enter> to continue/.test(await screenText(page))) await press('Enter');
    await page.waitForTimeout(700);
    expect((await drl(page))?.context).toBe('title');
  }).toPass({ timeout: 60_000 });
}

/** From DRL's main menu (or its first-run welcome): a new regular game, the first choices, a name; on the map. */
export async function newGame(
  page: Page,
  name: string,
  press: (key: string) => Promise<void>,
): Promise<void> {
  await toMainMenu(page, press);
  await waitForText(page, /New game/);
  // New game, Regular game, the difficulty, the class, the trait: DRL's defaults.
  await press('Enter');
  await waitForText(page, /Regular game/);
  await press('Enter');
  await waitForText(page, /Too Young To Die/);
  await press('Enter');
  await waitForText(page, /Marine/);
  await press('Enter');
  await waitForText(page, /Select trait/);
  await press('Enter');
  await waitForText(page, /Type a name/);
  await waitForContext(page, 'text');
  for (const char of name) await press(char);
  await press('Enter');
  // The intro: Escape skips each page.
  for (let i = 0; i < 10 && (await drl(page))?.context !== 'map'; i++) {
    await page.waitForTimeout(700);
    if ((await drl(page))?.context !== 'map') await press('Escape');
  }
  await waitForContext(page, 'map');
}

/** Back to the map: close DRL's screens, menus and prompts. */
export async function settle(page: Page, press: (key: string) => Promise<void>): Promise<void> {
  let maps = 0;
  for (let i = 0; i < 30 && maps < 2; i++) {
    await page.waitForTimeout(200);
    const context = (await drl(page))?.context;
    if (context === 'map') {
      maps++;
      continue;
    }
    maps = 0;
    await press(context === 'pager' ? 'Enter' : 'Escape');
  }
  await waitForContext(page, 'map', 5_000);
}

/** The sheet on show: DRL's menus, questions and texts on phones. */
export function sheet(page: Page): Locator {
  return page.locator('dialog.game-sheet[open]');
}

/** The heading of the sheet on show, or null. */
export async function sheetTitle(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __rogueArchive?: { sheet?: { title: string } | null } }).__rogueArchive?.sheet
        ?.title ?? null,
  );
}

export async function waitForSheet(page: Page, title: RegExp, timeout = 60_000): Promise<void> {
  await expect
    .poll(async () => (await sheetTitle(page)) ?? '', { timeout, message: `waiting for the sheet ${title}` })
    .toMatch(title);
  await expect(sheet(page).getByRole('heading', { level: 2, name: title })).toBeVisible();
  // A new sheet takes no taps for a moment, so the tap that opened it does nothing in it.
  await page.waitForTimeout(250);
}

/** Taps a row or a button of the sheet with this title. */
export async function tapSheet(page: Page, title: RegExp, name: RegExp): Promise<void> {
  await waitForSheet(page, title);
  await sheet(page).getByRole('button', { name }).first().tap();
}

/** DRL's texts before its main menu or its map (the welcome, the credits, the story), read by taps. */
export async function readOn(page: Page, until: () => Promise<boolean>): Promise<void> {
  await expect(async () => {
    if (await until()) return;
    await sheet(page).getByRole('button', { name: 'Continue', exact: true }).tap({ timeout: 1000 });
    await page.waitForTimeout(400);
    expect(await until()).toBe(true);
  }).toPass({ timeout: 60_000 });
}

/** From DRL's first screen, a new game by taps alone (the first choices), to the map. */
export async function startByTaps(page: Page, name: string): Promise<void> {
  await readOn(
    page,
    async () => (await sheetTitle(page)) === 'DRL' && (await drl(page))?.context === 'title',
  );
  await tapSheet(page, /^DRL$/, /^New game/);
  await tapSheet(page, /^New game$/, /^Regular game/);
  await tapSheet(page, /^Difficulty$/, /Too Young To Die/);
  await tapSheet(page, /^Class$/, /^Marine/);
  await tapSheet(page, /^Choose your first trait$/, /^Ironman/);
  await tapSheet(page, /^Ironman$/, /^Choose Ironman/);
  await waitForSheet(page, /^Your name$/);
  await sheet(page).getByRole('textbox').fill(name);
  await sheet(page)
    .getByRole('button', { name: /^Start/ })
    .tap();
  await readOn(page, async () => (await drl(page))?.context === 'map');
  await waitForContext(page, 'map');
}

/** Opens DRL and starts a new game by taps alone (DRL's defaults); on the map. */
export async function newGameByTaps(page: Page, name: string): Promise<void> {
  await openDrl(page);
  await startByTaps(page, name);
}

/** Presses until DRL's map, from its main menu with a saved game: Continue game, by a tap. */
export async function continueByTaps(page: Page): Promise<void> {
  await readOn(page, async () => (await drl(page))?.context === 'title');
  await tapSheet(page, /^DRL$/, /^Continue game/);
  await waitForContext(page, 'map');
}

/** What tells one moment of a game from another: where the player is on the screen, and the engine's own numbers. */
export function moment(page: Page): Promise<unknown> {
  return page.evaluate(() => {
    const d = (
      window as unknown as {
        __rogueArchive: { adapter: { debug: { engine: { player?: object } | null; screenText(): string } } };
      }
    ).__rogueArchive.adapter.debug;
    const rows = d.screenText().split('\n').slice(3, 22);
    return { player: d.engine?.player, map: rows };
  });
}

/** The page as when the player goes to another app (true), or comes back. */
export async function hide(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/**
 * Chooses DRL's Display (the game's settings, in the shell's menu) and starts
 * DRL again with it: the setting applies at the next launch.
 */
export async function chooseDisplay(page: Page, display: 'text' | 'tiles', tap = false): Promise<void> {
  // On a phone DRL's main menu is a sheet, which has the shell's Menu button in its corner.
  const menu = page.getByRole('button', { name: 'Menu', exact: true }).last();
  if (tap) {
    await readOn(page, async () => (await drl(page))?.context === 'title');
    await menu.tap();
  } else await menu.click();
  await page.getByRole('dialog').getByLabel('Display').selectOption(display);
  // Settings are stored in IndexedDB: let the write land before the game starts again.
  await page.waitForTimeout(500);
  await page.reload();
  await waitForText(page, /Press <Enter> to continue|New game|Continue game/, 120_000);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __rogueArchive?: { adapter: { debug: { display: string } } } })
            .__rogueArchive?.adapter.debug.display,
      ),
    )
    .toBe(display);
}
