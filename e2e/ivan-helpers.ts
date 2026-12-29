import { expect, type BrowserContext, type Page } from '@playwright/test';

/** What the tests read of the adapter's debug hook (games/ivan/adapter/ask.ts). */
export interface Ivan {
  context: string | null;
  waits: number;
  inGame: boolean;
  messages: string[];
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
    view: {
      player: [number, number];
      camera: [number, number];
      area: [number, number];
      wilderness: boolean;
    } | null;
  } | null;
}

type DebugWindow = {
  __rogueArchive?: {
    adapter: {
      debug: Ivan & { squareToClient(x: number, y: number): { x: number; y: number } | null };
      sendInput(input: unknown): void;
    };
  };
};

export function ivan(page: Page): Promise<Ivan | null> {
  return page.evaluate(() => {
    const debug = (window as unknown as DebugWindow).__rogueArchive?.adapter.debug;
    if (!debug) return null;
    const { context, waits, inGame, messages, storedAt, kept, problem, ask } = debug;
    return { context, waits, inGame, messages, storedAt, kept, problem, ask };
  });
}

/** Waits until the game asks something of this kind. */
export async function waitForAsk(page: Page, kind: string, timeout = 30_000): Promise<Ivan> {
  await expect
    .poll(async () => (await ivan(page))?.context ?? null, { timeout, message: `waiting for: ${kind}` })
    .toBe(kind);
  return (await ivan(page))!;
}

export async function openIvan(page: Page): Promise<Ivan> {
  await page.goto('?debug=1#/play/ivan');
  return waitForAsk(page, 'menu', 90_000);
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

/** From the main menu to the first turn: the name and the story's pages. */
export async function newGame(page: Page, name: string): Promise<Ivan> {
  await page.locator('canvas').first().focus();
  let now = await press(page, 'Enter');
  expect(now.ask!.ask).toMatchObject({ kind: 'text' });
  // The game proposes a name.
  for (let i = now.ask!.ask.value?.length ?? 0; i > 0; i--) await page.keyboard.press('Backspace');
  await page.keyboard.type(name);
  now = await press(page, 'Enter');
  for (let i = 0; i < 8 && now.context !== 'command'; i++) now = await press(page, 'Space');
  expect(now.context).toBe('command');
  return now;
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
    if (now.context !== 'command') now = await press(page, 'Escape');
    const [x, y] = now.ask!.view!.player;
    if (x !== from[0] || y !== from[1]) return now;
  }
  throw new Error('No way to go from here.');
}

/** A new page in the same browser, as after closing the tab. */
export async function comeBack(context: BrowserContext, page: Page): Promise<Page> {
  await page.close();
  const next = await context.newPage();
  await openIvan(next);
  return next;
}
