import { expect, type BrowserContext, type Page } from '@playwright/test';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';

/** What the tests read of the adapter's debug hook (games/ivan/adapter/ask.ts). */
export interface Ivan {
  /** `map` for the player's turn on a phone; what the dock is for, or a dialog's kind of question. */
  context: string | null;
  prompt: string | null;
  waits: number;
  inGame: boolean;
  messages: string[];
  saved: { games: number; kept: string | null };
  storedAt: number;
  kept: number;
  problem: string | null;
  ask: {
    wait: number;
    ask: {
      kind: string;
      topic?: string | string[];
      items?: string[];
      title?: { text: string }[];
      entries?: { text: string; pick?: number }[];
      text?: string;
      keys?: number[];
      value?: string;
    };
    status: {
      name: string;
      title: string;
      hp: number;
      maxHp: number;
      place: string;
      turn: number;
      gold: number;
      attributes: { name: string; value: number }[];
    } | null;
    scene: {
      near?: { people?: { name: string; team: boolean }[] };
      foes: { name: string; distance: number }[];
    } | null;
    view: {
      player: [number, number];
      camera: [number, number];
      cursor?: [number, number];
      area: [number, number];
      wilderness: boolean;
    } | null;
  } | null;
}

type Point = { x: number; y: number };
type DebugWindow = {
  __rogueArchive?: {
    adapter: {
      debug: Ivan & { squareToClient(x: number, y: number): Point | null };
      sendInput(input: unknown): void;
    };
  };
};

export function ivan(page: Page): Promise<Ivan | null> {
  return page.evaluate(() => {
    const debug = (window as unknown as DebugWindow).__rogueArchive?.adapter.debug;
    if (!debug) return null;
    const { context, prompt, waits, inGame, messages, saved, storedAt, kept, problem, ask } = debug;
    return { context, prompt, waits, inGame, messages, saved, storedAt, kept, problem, ask };
  });
}

/** Where a square of the level is on the page. */
export async function squareAt(page: Page, x: number, y: number): Promise<Point> {
  const point = await page.evaluate(
    ([x, y]) => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.squareToClient(x!, y!),
    [x, y],
  );
  if (!point) throw new Error(`Square ${x}, ${y} is not on the page.`);
  return point;
}

export const kindOf = (now: Ivan | null): string | null => now?.ask?.ask.kind ?? null;

/** Waits until the game asks something of this kind: `command` is the player's turn. */
export async function waitForAsk(page: Page, kind: string, timeout = 30_000): Promise<Ivan> {
  await expect
    .poll(async () => kindOf(await ivan(page)), { timeout, message: `waiting for: ${kind}` })
    .toBe(kind);
  return (await ivan(page))!;
}

/** Opens the game, at its main menu or (`command`) in the game that was kept. */
export async function openIvan(page: Page, kind = 'menu'): Promise<Ivan> {
  await page.goto('?debug=1#/play/ivan');
  return waitForAsk(page, kind, 90_000);
}

/** Does something, and returns once the game waits again. */
export async function andWait(page: Page, action: () => Promise<unknown>): Promise<Ivan> {
  const before = (await ivan(page))!.waits;
  await action();
  await expect.poll(async () => (await ivan(page))!.waits).toBeGreaterThan(before);
  return (await ivan(page))!;
}

export const press = (page: Page, key: string): Promise<Ivan> =>
  andWait(page, () => page.keyboard.press(key));

export const command = (page: Page, commandId: string): Promise<Ivan> =>
  andWait(page, () =>
    page.evaluate((id) => {
      (window as unknown as DebugWindow).__rogueArchive!.adapter.sendInput({
        type: 'command',
        commandId: id,
      });
    }, commandId),
  );

/** From the main menu to the first turn, with a keyboard: the name and the story's pages. */
export async function newGame(page: Page, name: string): Promise<Ivan> {
  await page.locator('canvas').first().focus();
  let now = await press(page, 'Enter');
  expect(now.ask!.ask).toMatchObject({ kind: 'text' });
  // The game proposes a name.
  for (let i = now.ask!.ask.value?.length ?? 0; i > 0; i--) await page.keyboard.press('Backspace');
  await page.keyboard.type(name);
  now = await press(page, 'Enter');
  for (let i = 0; i < 8 && kindOf(now) !== 'command'; i++) now = await press(page, 'Space');
  expect(kindOf(now)).toBe('command');
  return now;
}

/** Into the first village, where every game starts, past what the game says on the way. */
export async function intoTheVillage(page: Page): Promise<Ivan> {
  let now = await press(page, '>');
  for (let i = 0; i < 8 && kindOf(now) !== 'command'; i++) now = await press(page, 'Space');
  expect(now.ask!.status!.place).toBe('New Attnam');
  return now;
}

/** From the main menu to the first turn in the village, by touch. */
export async function createByTaps(page: Page, name: string): Promise<Ivan> {
  await openIvan(page);
  await tapInSheet(page, 'New game');
  await waitForAsk(page, 'text');
  await gameSheet(page).getByRole('textbox').fill(name);
  await tapInSheet(page, 'OK');
  await waitForAsk(page, 'page');
  await throughTexts(page);
  const enter = page.getByRole('button', { name: /^Enter/ }).first();
  await andWait(page, () => enter.tap());
  const now = await throughTexts(page);
  expect(now.ask!.status!.place).toBe('New Attnam');
  await expect(gameSheet(page)).toHaveCount(0);
  return now;
}

/** Past the pages and messages that only want to be read, by touch, to the player's turn. */
export async function throughTexts(page: Page): Promise<Ivan> {
  for (let i = 0; i < 12; i++) {
    const now = (await ivan(page))!;
    if (kindOf(now) === 'command') return now;
    // (The next dialog takes a tap after a moment.)
    await page.waitForTimeout(250);
    const on = page.getByRole('button', { name: /^Continue/ }).last();
    await andWait(page, () => on.tap());
  }
  throw new Error('The texts do not end.');
}

/** Walks until the character is somewhere else; the way is not always free. */
export async function walk(page: Page): Promise<Ivan> {
  const from = (await ivan(page))!.ask!.view!.player;
  for (const key of [
    'ArrowUp',
    'ArrowLeft',
    'ArrowRight',
    'ArrowDown',
    'Home',
    'PageUp',
    'End',
    'PageDown',
  ]) {
    let now = await press(page, key);
    // Walking into someone friendly, or into danger, is a question.
    if (kindOf(now) !== 'command') now = await press(page, 'Escape');
    const [x, y] = now.ask!.view!.player;
    if (x !== from[0] || y !== from[1]) return now;
  }
  throw new Error('No way to go from here.');
}

/** Everything up to now is stored: nothing is lost if the page closes. */
export async function untilKept(page: Page): Promise<Ivan> {
  await expect
    .poll(async () => {
      const now = (await ivan(page))!;
      return now.ask!.wait - now.kept;
    })
    .toBe(0);
  return (await ivan(page))!;
}

/** A new page in the same browser, as after closing the tab. */
export async function comeBack(context: BrowserContext, page: Page, kind = 'command'): Promise<Page> {
  await page.close();
  const next = await context.newPage();
  await openIvan(next, kind);
  return next;
}
