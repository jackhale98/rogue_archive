import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { Ask, Item } from '../games/nlarn/adapter/ask.ts';
import { sendKeys } from './late-game.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';

/** What the tests read of the adapter's debug hook (games/nlarn/adapter/index.ts). */
export interface NLarn {
  /** `map` for the player's turn; otherwise what the dock is for, or the kind of the question. */
  context: string | null;
  prompt: string | null;
  ask: Ask | null;
  waits: number;
  inGame: boolean;
  messages: string[];
  saves: { name: string; about: string }[];
  storedAt: number;
  kept: number;
  problem: string | null;
}

type Point = { x: number; y: number };
type DebugWindow = {
  __rogueArchive?: {
    adapter: {
      debug: NLarn & {
        seed: number | null;
        mapText(): string;
        screenText(): string;
        squareToClient(x: number, y: number): Point | null;
      };
      sendInput(input: unknown): void;
    };
  };
};

export function nlarn(page: Page): Promise<NLarn | null> {
  return page.evaluate(() => {
    const debug = (window as unknown as DebugWindow).__rogueArchive?.adapter.debug;
    if (!debug) return null;
    const { context, prompt, ask, waits, inGame, messages, saves, storedAt, kept, problem } = debug;
    return { context, prompt, ask, waits, inGame, messages, saves, storedAt, kept, problem };
  });
}

/** The game's own screen of 90 by 28 characters. */
export const screenText = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.screenText());

/** What is known of the level, a line for each row. */
export const mapText = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.mapText().split('\n'));

/** Where a square of the map is on the page. */
export async function squareAt(page: Page, x: number, y: number): Promise<Point> {
  const point = await page.evaluate(
    ([x, y]) => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.squareToClient(x!, y!),
    [x, y],
  );
  if (!point) throw new Error(`Square ${x}, ${y} is not on the page.`);
  return point;
}

export async function waitForContext(page: Page, context: string, timeout = 30_000): Promise<NLarn> {
  await expect
    .poll(async () => (await nlarn(page))?.context ?? null, { timeout, message: `waiting for: ${context}` })
    .toBe(context);
  return (await nlarn(page))!;
}

/** Opens the game, at its start screen or (`map`) in the game that was kept. */
export async function openNLarn(page: Page, context = 'start'): Promise<NLarn> {
  await page.goto('?debug=1#/play/nlarn');
  return waitForContext(page, context, 90_000);
}

/** The dice of the next new character, so that a test always meets the same caverns. */
export const rollWith = (page: Page, seed: number): Promise<void> =>
  page.evaluate((value) => {
    (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.seed = value;
  }, seed);

/** Does something, and returns once the game waits again. */
export async function andWait(page: Page, action: () => Promise<unknown>): Promise<NLarn> {
  const before = (await nlarn(page))!.waits;
  await action();
  await expect.poll(async () => (await nlarn(page))!.waits).toBeGreaterThan(before);
  return (await nlarn(page))!;
}

export const press = (page: Page, key: string): Promise<NLarn> =>
  andWait(page, () => page.keyboard.press(key));

/** A command as the shell sends it for a button of the dock or the command list. */
export const sendCommand = (page: Page, commandId: string): Promise<void> =>
  page.evaluate((id) => {
    const { adapter } = (window as unknown as DebugWindow).__rogueArchive!;
    adapter.sendInput({ type: 'command', commandId: id });
  }, commandId);

export const command = (page: Page, commandId: string): Promise<NLarn> =>
  andWait(page, () => sendCommand(page, commandId));

/** From the start screen to the town, with a keyboard: a strong woman unless it is said otherwise. */
export async function newGame(
  page: Page,
  name: string,
  { sex = 'f', build = 'a', seed }: { sex?: string; build?: string; seed?: number } = {},
): Promise<NLarn> {
  if (seed !== undefined) await rollWith(page, seed);
  await page.locator('.ra-start__input').fill(name);
  await page.keyboard.press('Enter');
  await waitForContext(page, 'message');
  await press(page, 'Enter');
  await press(page, sex);
  await press(page, build);
  return waitForContext(page, 'map');
}

/** A dialog that has just opened ignores taps for a moment: they were meant for what was there before. */
export const settled = (page: Page): Promise<void> =>
  expect(gameSheet(page).and(page.locator(':not([data-settling])'))).toBeVisible();

/** From the start screen to the town, by touch. */
export async function createByTaps(
  page: Page,
  name: string,
  { build = 'Strong character', seed }: { build?: string; seed?: number } = {},
): Promise<NLarn> {
  await openNLarn(page);
  if (seed !== undefined) await rollWith(page, seed);
  await page.locator('.ra-start__input').fill(name);
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  for (const [title, choice] of [
    [/Welcome/, 'Continue'],
    [/male or female/, /^\w? ?Female/],
    [/character/, new RegExp(build)],
  ] as const) {
    await expect(gameSheet(page).getByRole('heading', { level: 2 })).toHaveText(title);
    await settled(page);
    await tapInSheet(page, choice);
  }
  const now = await waitForContext(page, 'map');
  await expect(gameSheet(page)).toHaveCount(0);
  return now;
}

/** Everything up to now is stored: nothing is lost if the page closes. */
export async function untilKept(page: Page): Promise<NLarn> {
  await expect
    .poll(async () => {
      const now = (await nlarn(page))!;
      return now.ask!.wait - now.kept;
    })
    .toBe(0);
  return (await nlarn(page))!;
}

/** A new page in the same browser, as after closing the tab. */
export async function comeBack(context: BrowserContext, page: Page, at = 'map'): Promise<Page> {
  await page.close();
  const next = await context.newPage();
  await openNLarn(next, at);
  return next;
}

/** To the map again, past whatever the game shows. */
export async function backToMap(page: Page): Promise<NLarn> {
  for (let i = 0; i < 20 && (await nlarn(page))!.context !== 'map'; i++)
    await andWait(page, () => sendKeys(page, 'Escape'));
  const now = (await nlarn(page))!;
  expect(now.context).toBe('map');
  // (A dialog on its way out still takes the taps.)
  await expect(gameSheet(page)).toHaveCount(0);
  return now;
}

/** A step to wherever there is room. */
export async function walk(page: Page): Promise<NLarn> {
  const at = async () => String((await nlarn(page))!.ask!.scene!.at);
  const before = await at();
  for (const direction of '86427913') {
    await andWait(page, () => page.keyboard.press(direction));
    await backToMap(page);
    if ((await at()) !== before) return (await nlarn(page))!;
  }
  throw new Error('There is no way to go.');
}

export interface Power {
  /** The character's level. */
  level?: number;
  /** Thousands of gold pieces for the bank. */
  gold?: number;
  /** The town is 0, the caverns are 1 to 10, the volcano is 11 to 13. */
  map?: number;
}

/** The game's own wizard mode, which every player has; who uses it gets no score. */
export async function wizard(page: Page, { level = 0, gold = 0, map }: Power): Promise<NLarn> {
  const status = async () => (await nlarn(page))!.ask!.status!;
  if (!(await status()).wizard) {
    const now = await andWait(page, () => sendKeys(page, '^W'));
    expect(now.ask!.ask.kind).toBe('yesno');
    await andWait(page, () => sendKeys(page, 'y'));
    await backToMap(page);
  }
  while ((await status()).level < level) await andWait(page, () => sendKeys(page, '^X'));
  for (let i = 0; i < gold; i++) await andWait(page, () => sendKeys(page, '*'));
  if (map !== undefined) {
    for (let i = 0; i < 13 && (await status()).map !== map; i++) {
      const down = (await status()).map < map;
      await andWait(page, () => sendKeys(page, down ? '-' : '+'));
      await backToMap(page);
    }
    expect((await status()).map).toBe(map);
  }
  // Rested and well.
  await andWait(page, () => sendKeys(page, '&'));
  return backToMap(page);
}

/** By the game's own travel command, which takes the letter of a place; whoever comes across is no reason to stop. */
export async function travel(page: Page, what: string): Promise<NLarn> {
  const { scene } = (await backToMap(page)).ask!;
  const mark = scene!.landmarks.find((landmark) => landmark.what === what);
  if (!mark) throw new Error(`${what} is not on the map.`);
  const symbol = (await mapText(page))[mark.y]![mark.x]!;
  const there = ({ ask }: NLarn) => String(ask!.scene!.at) === String([mark.x, mark.y]);
  for (let i = 0; i < 12 && !there((await nlarn(page))!); i++) {
    await andWait(page, () => sendKeys(page, 'v'));
    for (let next = 0; next < 9; next++) {
      const { ask } = (await nlarn(page))!.ask!;
      if (ask.kind === 'position' && String(ask.at) === String([mark.x, mark.y])) break;
      await andWait(page, () => sendKeys(page, symbol));
    }
    await andWait(page, () => sendKeys(page, 'Enter'));
    await backToMap(page);
  }
  const now = (await nlarn(page))!;
  expect(there(now), `at ${what}`).toBe(true);
  return now;
}

/** Presses a button of the open dialog. */
async function choose(page: Page, name: RegExp): Promise<void> {
  await settled(page);
  await gameSheet(page).getByRole('button', { name }).first().click();
}

/** Buys one of each of these (the game's names for them, `ST_TELEPORT`) in the DND store. */
export async function buy(page: Page, ...wanted: string[]): Promise<NLarn> {
  await travel(page, 'LS_DNDSTORE');
  await andWait(page, () => sendKeys(page, '>'));
  if ((await nlarn(page))!.context === 'message') await andWait(page, () => sendKeys(page, 'Enter'));
  const context = async () => (await nlarn(page))!.context;
  for (const what of wanted) {
    expect(await context()).toBe('list');
    const { ask } = (await nlarn(page))!.ask!;
    const index = ask.kind === 'list' ? ask.items.findIndex((item) => item.what === what) : -1;
    if (index < 0) throw new Error(`The store has no ${what}.`);
    await settled(page);
    await gameSheet(page).locator('button.sheet-row__main').nth(index).click();
    await expect.poll(context).toBe('item');
    await andWait(page, () => choose(page, /^Buy/));
    for (let i = 0; i < 4 && (await context()) !== 'list'; i++)
      await andWait(page, () => choose(page, /^(OK|Yes|Close)/));
  }
  return backToMap(page);
}

/** Reads, drinks or puts on something from the pack. */
export async function use(page: Page, verb: 'read' | 'quaff' | 'equip', what: string): Promise<NLarn> {
  const item = (await pack(page)).find((thing) => thing.what === what);
  if (!item) throw new Error(`There is no ${what} in the pack.`);
  await andWait(page, () => sendKeys(page, { read: 'r', quaff: 'q', equip: 'W' }[verb]));
  const { ask } = (await nlarn(page))!.ask!;
  const index = ask.kind === 'list' ? ask.items.findIndex(({ text }) => text === item.text) : -1;
  await settled(page);
  await andWait(page, () => gameSheet(page).locator('button.sheet-row__main').nth(index).click());
  return backToMap(page);
}

/** Makes a monster on a free square, about so many steps from the character. */
export async function meet(page: Page, name: string, steps = 1): Promise<NLarn> {
  await wizard(page, {});
  const { at, monsters } = (await nlarn(page))!.ask!.scene!;
  const from = (x: number, y: number) => Math.max(Math.abs(x - at[0]), Math.abs(y - at[1]));
  const [to] = (await mapText(page))
    .flatMap((row, y) => [...row.matchAll(/\./g)].map(({ index: x }) => ({ x, y })))
    .filter(({ x, y }) => from(x, y) > 0 && !monsters.some((monster) => monster.x === x && monster.y === y))
    .sort((a, b) => Math.abs(from(a.x, a.y) - steps) - Math.abs(from(b.x, b.y) - steps));
  if (!to) throw new Error(`No room for a ${name} here.`);
  await andWait(page, () => sendKeys(page, '^G'));
  const { ask } = (await nlarn(page))!.ask!;
  const index = ask.kind === 'monsters' ? ask.names.indexOf(name) : -1;
  if (index < 0) throw new Error(`There is no ${name}.`);
  await settled(page);
  await andWait(page, () => gameSheet(page).locator('button.sheet-row__main').nth(index).click());
  for (let [x, y] = at; x !== to.x || y !== to.y;) {
    const [dx, dy] = [Math.sign(to.x - x), Math.sign(to.y - y)];
    await andWait(page, () => sendKeys(page, String(5 + dx - 3 * dy)));
    [x, y] = [x + dx, y + dy];
  }
  await andWait(page, () => sendKeys(page, 'Enter'));
  return backToMap(page);
}

export const pack = async (page: Page): Promise<Item[]> => (await nlarn(page))!.ask!.scene!.pack;
