import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { Ask } from '../games/umoria/adapter/ask.ts';
import { firstStep } from '../games/umoria/adapter/travel.ts';
import { sendKeys } from './late-game.ts';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';

/** What the tests read of the adapter's debug hook (games/umoria/adapter/index.ts). */
export interface Umoria {
  /** `map` for the player's turn; otherwise what the dock is for, or the kind of the question. */
  context: string | null;
  prompt: string | null;
  ask: Ask | null;
  waits: number;
  inGame: boolean;
  walking: boolean;
  messages: string[];
  saves: { name: string }[];
  storedAt: number;
  kept: number;
  problem: string | null;
}

type Point = { x: number; y: number };
type DebugWindow = {
  __rogueArchive?: {
    adapter: {
      debug: Umoria & {
        seed: number | null;
        levelText(): string;
        screenText(): string;
        squareToClient(x: number, y: number): Point | null;
      };
      sendInput(input: unknown): void;
    };
  };
};

export function umoria(page: Page): Promise<Umoria | null> {
  return page.evaluate(() => {
    const debug = (window as unknown as DebugWindow).__rogueArchive?.adapter.debug;
    if (!debug) return null;
    const { context, prompt, ask, waits, inGame, walking, messages, saves, storedAt, kept, problem } = debug;
    return { context, prompt, ask, waits, inGame, walking, messages, saves, storedAt, kept, problem };
  });
}

/** The game's own screen of 80 by 24 characters. */
export const screenText = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.screenText());

/** What is known of the level, a line for each row. */
export const levelText = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.levelText().split('\n'),
  );

/** Where a square of the level is on the page. */
export async function squareAt(page: Page, x: number, y: number): Promise<Point> {
  const point = await page.evaluate(
    ([x, y]) => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.squareToClient(x!, y!),
    [x, y],
  );
  if (!point) throw new Error(`Square ${x}, ${y} is not on the page.`);
  return point;
}

export async function waitForContext(page: Page, context: string, timeout = 30_000): Promise<Umoria> {
  await expect
    .poll(async () => (await umoria(page))?.context ?? null, { timeout, message: `waiting for: ${context}` })
    .toBe(context);
  return (await umoria(page))!;
}

/** Opens the game, at its start screen or (`map`) in the game that was kept. */
export async function openUmoria(page: Page, context = 'start'): Promise<Umoria> {
  await page.goto('?debug=1#/play/umoria');
  return waitForContext(page, context, 90_000);
}

/** The dice of the next new character, so that a test always meets the same town. */
export const rollWith = (page: Page, seed: number): Promise<void> =>
  page.evaluate((value) => {
    (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.seed = value;
  }, seed);

/** Does something, and returns once the game waits again. */
export async function andWait(page: Page, action: () => Promise<unknown>): Promise<Umoria> {
  const before = (await umoria(page))!.waits;
  await action();
  await expect.poll(async () => (await umoria(page))!.waits).toBeGreaterThan(before);
  return (await umoria(page))!;
}

export const press = (page: Page, key: string): Promise<Umoria> =>
  andWait(page, () => page.keyboard.press(key));

export const send = (page: Page, commandId: string): Promise<void> =>
  page.evaluate((id) => {
    (window as unknown as DebugWindow).__rogueArchive!.adapter.sendInput({ type: 'command', commandId: id });
  }, commandId);

export const command = (page: Page, commandId: string): Promise<Umoria> =>
  andWait(page, () => send(page, commandId));

export interface Character {
  race?: string;
  class?: string;
  seed?: number;
}

/** From the start screen to the town, with a keyboard: a Half-Elf Mage unless it is said otherwise. */
export async function newGame(
  page: Page,
  name: string,
  { race = 'b', class: role = 'b', seed }: Character = {},
): Promise<Umoria> {
  if (seed !== undefined) await rollWith(page, seed);
  await page.locator('.ra-start__input').fill(name);
  await page.keyboard.press('Enter');
  await waitForContext(page, 'splash');
  await press(page, 'Space');
  await press(page, race);
  await press(page, 'f');
  // Escape keeps the dice.
  await press(page, 'Escape');
  await press(page, role);
  let now = await press(page, 'Space');
  for (let i = 0; i < 4 && now.context !== 'map'; i++) now = await press(page, 'Space');
  expect(now.context).toBe('map');
  return now;
}

/** A dialog that has just opened ignores taps for a moment: they were meant for what was there before. */
export const settled = (page: Page): Promise<void> =>
  expect(gameSheet(page).and(page.locator(':not([data-settling])'))).toBeVisible();

/** From the start screen to the town, by touch. */
export async function createByTaps(
  page: Page,
  name: string,
  { race = 'Half-Elf', class: role = 'Mage', seed }: Character = {},
): Promise<Umoria> {
  await openUmoria(page);
  if (seed !== undefined) await rollWith(page, seed);
  await page.locator('.ra-start__input').fill(name);
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  for (const [title, choice] of [
    [/race/, new RegExp(`^\\w? ?${race}\\b`)],
    ['Male or female?', /Female/],
    [/./, /Keep these/],
    [/class/, new RegExp(`^\\w? ?${role}\\b`)],
    [new RegExp(name), /^Play/],
  ] as const) {
    await expect(gameSheet(page).getByRole('heading', { level: 2 })).toHaveText(title);
    await expect(gameSheet(page).getByRole('button', { name: choice }).first()).toBeVisible();
    await settled(page);
    await tapInSheet(page, choice);
  }
  const now = await waitForContext(page, 'map');
  await expect(gameSheet(page)).toHaveCount(0);
  return now;
}

/** Everything up to now is stored: nothing is lost if the page closes. */
export async function untilKept(page: Page): Promise<Umoria> {
  await expect
    .poll(async () => {
      const now = (await umoria(page))!;
      return now.ask!.wait - now.kept;
    })
    .toBe(0);
  return (await umoria(page))!;
}

/** A new page in the same browser, as after closing the tab. */
export async function comeBack(context: BrowserContext, page: Page, at = 'map'): Promise<Page> {
  await page.close();
  const next = await context.newPage();
  await openUmoria(next, at);
  return next;
}

/** Walks until the character is somewhere else; the way is not always free. */
export async function walk(page: Page): Promise<Umoria> {
  const from = String((await umoria(page))!.ask!.scene!.at);
  for (const key of ['Down', 'Left', 'Right', 'Up'].map((to) => `Arrow${to}`)) {
    let now = await press(page, key);
    for (let i = 0; i < 4 && now.context !== 'map'; i++) now = await press(page, 'Escape');
    if (String(now.ask!.scene!.at) !== from) return now;
  }
  throw new Error('No way to go from here.');
}

/** To the map again, past whatever the game shows. */
async function backToMap(page: Page): Promise<void> {
  for (let i = 0; i < 20 && (await umoria(page))!.context !== 'map'; i++)
    await andWait(page, () => sendKeys(page, 'Escape'));
  expect((await umoria(page))!.context).toBe('map');
  // (A dialog on its way out still takes the taps.)
  await expect(gameSheet(page)).toHaveCount(0);
}

export interface Power {
  /** Doublings of the experience: 14 is about level 25, 26 the highest. */
  experience?: number;
  hp?: number;
  mana?: number;
  /** Levels of 50 feet. */
  depth?: number;
}

/** The game's own wizard mode, which every player has; who uses it gets no score. */
export async function wizard(page: Page, { experience = 0, hp, mana, depth }: Power): Promise<Umoria> {
  const line = (value: number) => andWait(page, () => sendKeys(page, ...String(value), 'Enter'));
  if (!(await umoria(page))!.ask!.status!.wizard) {
    let now = await andWait(page, () => sendKeys(page, '^W'));
    // (What it is for, and then whether you are sure.)
    if (now.ask!.ask.kind === 'more') now = await andWait(page, () => sendKeys(page, ' '));
    expect(now.ask!.ask.kind).toBe('yesno');
    await andWait(page, () => sendKeys(page, 'y'));
    await backToMap(page);
  }
  for (let i = 0; i < experience; i++) {
    await andWait(page, () => sendKeys(page, '+'));
    await backToMap(page);
  }
  await backToMap(page);
  if (hp !== undefined) {
    await andWait(page, () => sendKeys(page, '^E'));
    for (let i = 0; i < 6; i++) await line(118); // the six attributes: 18/100
    await line(hp);
    if (mana !== undefined) await line(mana);
    await backToMap(page);
  }
  if (depth !== undefined) {
    await andWait(page, () => sendKeys(page, '^D'));
    await line(depth);
    await backToMap(page);
    expect((await umoria(page))!.ask!.status!.depth).toBe(depth);
  }
  return (await umoria(page))!;
}

/** The option "Rogue like commands", the seventh of the list. */
export async function roguelikeKeys(page: Page, on: boolean): Promise<void> {
  for (const key of ['=', ...Array<string>(6).fill('Enter'), on ? 'y' : 'n'])
    await andWait(page, () => sendKeys(page, key));
  await backToMap(page);
  expect((await umoria(page))!.ask!.status!.roguelike ?? false).toBe(on);
}

/** Makes the game's objects (their numbers in src/data_treasure.cpp) near the character, who picks them up. */
export async function carry(page: Page, ...objects: number[]): Promise<Umoria> {
  await wizard(page, {});
  const count = async () => (await umoria(page))!.ask!.scene!.pack.reduce((all, item) => all + item.count, 0);
  const wanted = (await count()) + objects.length;
  // (The wizard's key for it is one of the roguelike set only.)
  await roguelikeKeys(page, true);
  for (const object of objects) {
    await andWait(page, () => sendKeys(page, '%'));
    await andWait(page, () => sendKeys(page, ...String(object), 'Enter'));
    await backToMap(page);
  }
  await roguelikeKeys(page, false);
  for (let i = 0; i < 4 * objects.length && (await count()) < wanted; i++) {
    const { at: from, monsters } = (await umoria(page))!.ask!.scene!;
    const far = ({ x, y }: Point) => Math.hypot(x - from[0], y - from[1]);
    const rows = await levelText(page);
    const known = {
      characters: Uint8Array.from(rows.join(''), (symbol) => symbol.charCodeAt(0)),
      width: rows[0]!.length,
      height: rows.length,
    };
    const [thing] = rows
      .flatMap((row, there) => [...row.matchAll(/[!?_\-~]/g)].map(({ index }) => ({ x: index, y: there })))
      .filter(({ x, y }) => firstStep(known, from, [x, y], monsters) !== null)
      .sort((a, b) => far(a) - far(b));
    if (!thing) break;
    const at = await squareAt(page, thing.x, thing.y);
    const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
    await andWait(page, () => (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y)));
    await expect.poll(async () => (await umoria(page))!.walking).toBe(false);
    await backToMap(page);
  }
  expect(await count(), `${objects} are in the pack`).toBe(wanted);
  return (await umoria(page))!;
}
