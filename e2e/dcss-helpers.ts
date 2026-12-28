import { expect, type Locator, type Page } from '@playwright/test';

export interface DcssMapContext {
  hostiles: number;
  adjacent: number;
  maxThreat: number;
  underfoot: string | null;
}

interface DcssDebug {
  context: string | null;
  inGame: boolean;
  player: Record<string, unknown>;
  popups: string[];
  menus: string[];
  map: DcssMapContext;
  latch: string | null;
  atCommand: boolean;
  /** What the engine says of itself (port/rogue-archive-state.cc). */
  engine: DcssEngine | null;
  text(): string;
}

export interface DcssEngine {
  command: boolean;
  spells?: number;
  memorise?: boolean;
  abilities?: boolean;
  feature?: string;
}

function debug(page: Page) {
  return page.evaluate(() => {
    const d = (window as unknown as { __rogueArchive?: { adapter: { debug: DcssDebug } } }).__rogueArchive
      ?.adapter.debug;
    return d
      ? {
          context: d.context,
          inGame: d.inGame,
          player: d.player,
          popups: d.popups,
          menus: d.menus,
          map: d.map,
          latch: d.latch,
          atCommand: d.atCommand,
          engine: d.engine,
        }
      : null;
  });
}

/** Monsters in view and what is underfoot, as the client host read them from the client's map. */
export async function dcssMap(page: Page): Promise<DcssMapContext | null> {
  return (await debug(page))?.map ?? null;
}

export async function dcssMenus(page: Page): Promise<string[]> {
  return (await debug(page))?.menus ?? [];
}

export async function dcssLatch(page: Page): Promise<string | null> {
  return (await debug(page))?.latch ?? null;
}

export async function dcssEngine(page: Page): Promise<DcssEngine | null> {
  return (await debug(page))?.engine ?? null;
}

/** Waiting for a command, where the game in progress can be saved. */
export async function dcssAtCommand(page: Page): Promise<boolean> {
  return (await debug(page))?.atCommand ?? false;
}

export async function dcssContext(page: Page): Promise<string | null> {
  return (await debug(page))?.context ?? null;
}

export async function dcssPlayer(page: Page): Promise<Record<string, unknown>> {
  return (await debug(page))?.player ?? {};
}

/** Visible text of upstream's client (stats, messages, menus). */
export function clientText(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (
        window as unknown as { __rogueArchive?: { adapter: { debug: DcssDebug } } }
      ).__rogueArchive?.adapter.debug.text() ?? '',
  );
}

export async function waitForContext(page: Page, context: string, timeout = 120_000): Promise<void> {
  await expect
    .poll(() => dcssContext(page), { timeout, message: `waiting for the ${context} context` })
    .toBe(context);
}

/** The map, with no dialog in front of it: keys reach the game again. */
export async function backToMap(page: Page): Promise<void> {
  await waitForContext(page, 'map');
  await expect(page.locator('dialog.game-sheet[open]')).toHaveCount(0);
}

/** Opens DCSS and starts a new character from the start screen. */
export async function startCharacter(page: Page, name: string): Promise<void> {
  await page.goto('?debug=1#/play/dcss');
  const launcher = page.locator('.dcss-launcher');
  await expect(launcher).toBeVisible({ timeout: 120_000 });
  await launcher.getByLabel('New character').fill(name);
  await launcher.getByRole('button', { name: 'Start' }).click();
  // The first launch also builds DCSS's level and description caches.
  await waitForContext(page, 'start', 180_000);
}

/**
 * Phones: choose an option in character creation. A first tap shows what it
 * is (its description), a second chooses it (client-host/host.js).
 */
export async function chooseInCreation(page: Page, option: Locator): Promise<void> {
  await option.tap();
  await page.waitForTimeout(250);
  await option.tap();
}

/** Phones: through character creation by taking the first option of each step, to the map. */
export async function createByTaps(page: Page): Promise<void> {
  const frame = page.frameLocator('iframe.dcss-client');
  const options = frame.locator('.ui-popup .newgame-choice .button');
  for (let i = 0; i < 24 && (await dcssContext(page)) !== 'map'; i++) {
    // Some first levels open with a message to page through.
    if ((await dcssContext(page)) === 'more')
      await page
        .getByRole('group', { name: 'Actions' })
        .getByRole('button', { name: /^Continue/ })
        .tap({ timeout: 3000 })
        .catch(() => undefined);
    // (The context can still read "start" for a moment after the last choice.)
    if ((await dcssContext(page)) === 'start' && (await options.first().isVisible())) {
      const before = (await options.allTextContents()).join();
      // Until DCSS has taken the choice the same step stays on screen. A tap that fell between
      // two drawings of it is made again, as a player would. (The last screen can go between taps.)
      await expect
        .poll(
          async () => {
            if ((await dcssContext(page)) !== 'start') return true;
            if ((await options.allTextContents()).join() !== before) return true;
            await options
              .first()
              .tap({ timeout: 5000 })
              .catch(() => undefined);
            return false;
          },
          { timeout: 30_000, intervals: [250, 1000, 2000] },
        )
        .toBe(true);
    }
    await page.waitForTimeout(500);
  }
  await waitForContext(page, 'map');
}
