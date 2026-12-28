import { expect, type Page } from '@playwright/test';
import { sheet, tapSheet } from './sheets.ts';

export { hidePage, sheet, showPage, tapSheet } from './sheets.ts';

interface SilDebug {
  context: string | null;
  inDungeon: boolean;
  state: {
    playerX: number;
    playerY: number;
    panelX: number;
    panelY: number;
    depth: number;
    hp: number;
    newExp: number;
    command: boolean;
  } | null;
  screenText(): string;
  cellToClient(x: number, y: number): { x: number; y: number } | null;
}

function debug(page: Page) {
  return page.evaluate(() => {
    const d = (window as unknown as { __rogueArchive?: { adapter: { debug: SilDebug } } }).__rogueArchive
      ?.adapter.debug;
    return d ? { context: d.context, inDungeon: d.inDungeon, text: d.screenText() } : null;
  });
}

export async function silContext(page: Page): Promise<string | null> {
  return (await debug(page))?.context ?? null;
}

export async function screenText(page: Page): Promise<string> {
  return (await debug(page))?.text ?? '';
}

export async function waitForContext(page: Page, context: string, timeout = 60_000): Promise<void> {
  await expect
    .poll(() => silContext(page), { timeout, message: `waiting for the ${context} context` })
    .toBe(context);
}

export async function openSil(page: Page): Promise<void> {
  await page.goto('?debug=1#/play/sil-q');
  await waitForContext(page, 'title', 120_000);
  await expect.poll(() => screenText(page)).toContain('b) New character');
}

/** Sends a command as the touch controls do. */
export async function sendCommand(page: Page, commandId: string): Promise<void> {
  await page.evaluate((id) => {
    (
      window as unknown as { __rogueArchive: { adapter: { sendInput(input: unknown): void } } }
    ).__rogueArchive.adapter.sendInput({ type: 'command', commandId: id });
  }, commandId);
}

/** Sil's state as the game reports it with each screen. */
export async function silState(page: Page): Promise<NonNullable<SilDebug['state']>> {
  const state = await page.evaluate(
    () =>
      (window as unknown as { __rogueArchive: { adapter: { debug: SilDebug } } }).__rogueArchive.adapter.debug
        .state,
  );
  if (!state) throw new Error('no game state');
  return state;
}

/** The player's cell on Sil's screen (map column 13, row 1 onwards). */
export async function playerCell(page: Page): Promise<{ x: number; y: number }> {
  const state = await silState(page);
  return { x: state.playerX - state.panelX + 13, y: state.playerY - state.panelY + 1 };
}

/** Where a screen cell is drawn, in client coordinates. */
export async function cellToClient(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(
    ([cx, cy]) =>
      (
        window as unknown as { __rogueArchive: { adapter: { debug: SilDebug } } }
      ).__rogueArchive.adapter.debug.cellToClient(cx!, cy!),
    [x, y],
  );
  if (!point) throw new Error(`cell ${x},${y} is not drawn`);
  return point;
}

/** Past any -more- to the map. */
export async function pastMore(page: Page): Promise<void> {
  for (let i = 0; i < 8 && (await silContext(page)) !== 'map'; i++) {
    if ((await silContext(page)) === 'more') await page.keyboard.press(' ');
    await page.waitForTimeout(250);
  }
  await waitForContext(page, 'map');
}

/**
 * From the title menu's "New character" to the map, by taps: the first race and
 * house, the points as they are, the given name, then the opening verse.
 */
export async function createByTaps(page: Page, name = 'nameless'): Promise<void> {
  const dock = page.getByRole('group', { name: 'Actions' });
  await dock.getByRole('button', { name: /New character/ }).tap();
  for (const step of [/a\) Noldor/, /a\) House of/]) {
    await expect(dock.getByRole('button', { name: step })).toBeVisible();
    await dock.getByRole('button', { name: /^OK/ }).tap();
  }
  await tapSheet(page, 'Attributes', /^Accept/);
  await tapSheet(page, 'Skills', /^Accept/);
  for (const step of ['accept history', 'accept age']) {
    await expect.poll(() => screenText(page)).toContain(step);
    await dock.getByRole('button', { name: 'Accept (Enter)' }).tap();
  }
  const naming = sheet(page, 'Your name');
  await naming.getByRole('textbox').fill(name);
  await page.waitForTimeout(250);
  await naming.getByRole('button', { name: 'OK' }).tap();
  await expect(naming).toHaveCount(0);
  await dock.getByRole('button', { name: /^Continue/ }).tap();
  await waitForContext(page, 'map');
}
