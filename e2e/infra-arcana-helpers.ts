import { expect, type BrowserContext, type Page } from '@playwright/test';
import { gameSheet, tapInSheet } from './sheet-helpers.ts';

interface Run {
  0: string;
  1: string;
}

export interface InfraArcana {
  context: string | null;
  inGame: boolean;
  waits: number;
  problem: string | null;
  /** The map is drawn with tiles. */
  tiled: boolean;
  ask: {
    screen: string | null;
    kind?: string;
    title?: string;
    /** The main menu: there is a game to resurrect. */
    saved?: boolean;
    query?: string;
    at?: [number, number];
    mark?: [number, number];
    foes?: number;
    log?: Run[][];
    hud?: { name: string; hp: number; hpMax: number; depth: number; turn: number; shock: number };
  } | null;
  text: string;
}

type DebugWindow = {
  __rogueArchive?: {
    adapter: {
      debug: Omit<InfraArcana, 'text'> & {
        screenText(): string;
        squareAt(x: number, y: number): string;
        squareToClient(x: number, y: number): { x: number; y: number } | null;
      };
      sendInput(input: unknown): void;
    };
  };
};

export function infraArcana(page: Page): Promise<InfraArcana | null> {
  return page.evaluate(() => {
    const d = (window as unknown as DebugWindow).__rogueArchive?.adapter.debug;
    return d
      ? {
          context: d.context,
          inGame: d.inGame,
          waits: d.waits,
          problem: d.problem,
          tiled: d.tiled,
          ask: d.ask,
          text: d.screenText(),
        }
      : null;
  });
}

/** The game's screen (a State of the game), once it waits there. */
export async function gameScreen(page: Page): Promise<string | null> {
  const ask = (await infraArcana(page))?.ask;
  return ask?.query ? `${ask.screen}: ${ask.query}` : (ask?.screen ?? null);
}

export async function waitForGameScreen(page: Page, screen: string, timeout = 30_000): Promise<void> {
  await expect
    .poll(() => gameScreen(page), { timeout, message: `waiting for the ${screen} screen` })
    .toBe(screen);
}

/** The latest messages, as the game words them. */
export async function messages(page: Page): Promise<string> {
  const log = (await infraArcana(page))?.ask?.log ?? [];
  return log.map((line) => line.map((run) => run[0]).join('')).join(' ');
}

export async function openInfraArcana(page: Page, screen = 'main'): Promise<void> {
  await page.goto('?debug=1#/play/infra-arcana');
  await waitForGameScreen(page, screen, 120_000);
}

/** Sends a command as the touch controls do, and waits until the game is done with it. */
export async function command(page: Page, commandId: string): Promise<void> {
  const before = (await infraArcana(page))!.waits;
  await page.evaluate((id) => {
    (window as unknown as DebugWindow).__rogueArchive!.adapter.sendInput({ type: 'command', commandId: id });
  }, commandId);
  await expect
    .poll(async () => {
      const now = await infraArcana(page);
      return !!now?.ask?.screen && now.waits > before;
    })
    .toBe(true);
}

/** A key, and the next time the game waits. */
export async function press(page: Page, key: string): Promise<void> {
  const before = (await infraArcana(page))!.waits;
  await page.keyboard.press(key);
  await expect
    .poll(async () => {
      const now = await infraArcana(page);
      return !!now?.ask?.screen && now.waits > before;
    })
    .toBe(true);
}

/** A new War Veteran by keyboard, with the first trait on the list, as far as the map. */
export async function newCharacter(page: Page, name: string): Promise<void> {
  await openInfraArcana(page);
  await page.locator('canvas').first().focus();
  await press(page, 'n');
  await waitForGameScreen(page, 'background');
  // The background's own letter marks it, Enter takes it.
  await expect(async () => {
    if (/War Veteran/.test(await marked(page))) return;
    await press(page, 'ArrowDown');
    expect(await marked(page)).toMatch(/War Veteran/);
  }).toPass({ timeout: 20_000, intervals: [50] });
  await press(page, 'Enter');
  await waitForGameScreen(page, 'trait');
  await press(page, 'Enter');
  await waitForGameScreen(page, 'name');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  // The story so far.
  await waitForGameScreen(page, 'note');
  await press(page, 'Space');
  await waitForGameScreen(page, 'map');
}

/** The entry the game has marked in the list on show. */
async function marked(page: Page): Promise<string> {
  const ask = (await infraArcana(page))?.ask as { y?: number; items?: { label?: string }[] } | null;
  return ask?.items?.[ask.y ?? 0]?.label ?? '';
}

/** A new character through the site's dialogs, as far as the map. */
export async function createByTaps(page: Page, name: string, background = 'War Veteran'): Promise<void> {
  await openInfraArcana(page);
  await tapInSheet(page, /New journey/);
  await tapInSheet(page, new RegExp(background));
  await tapInSheet(page, /^Be an? /);
  await waitForGameScreen(page, 'trait');
  await tapInSheet(page, /Vigilant/);
  await tapInSheet(page, /^Take this trait/);
  await waitForGameScreen(page, 'name');
  const dialog = gameSheet(page);
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: /^Begin/ }).tap();
  await waitForGameScreen(page, 'note');
  await expect(dialog).toContainText(/I stand at|The story so far/);
  await page.waitForTimeout(250);
  await tapInSheet(page, /^Continue/);
  await waitForGameScreen(page, 'map');
  await expect(dialog).toHaveCount(0);
}

/** The character the game draws on a square of the map. */
export function squareAt(page: Page, x: number, y: number): Promise<string> {
  return page.evaluate(
    ([sx, sy]) => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.squareAt(sx!, sy!),
    [x, y],
  );
}

/** Where a square of the map is on the page. */
export async function squareToClient(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(
    ([sx, sy]) => (window as unknown as DebugWindow).__rogueArchive!.adapter.debug.squareToClient(sx!, sy!),
    [x, y],
  );
  if (!point) throw new Error(`square ${x},${y} is not shown`);
  return point;
}

/** The first step to the stairs, or to the nearest square with something unseen next to it. */
function nextStep(page: Page, stood: string[], blocked: string[]): Promise<string | null> {
  return page.evaluate(
    ([been, shut]) => {
      const { debug } = (window as unknown as DebugWindow).__rogueArchive!.adapter;
      const [width, height] = [80, 80];
      const [atX, atY] = debug.ask!.at!;
      const at = (x: number, y: number) =>
        x > 0 && y > 0 && x < width - 1 && y < height - 1 ? debug.squareAt(x, y) : '#';
      const ways = {
        n: [0, -1],
        s: [0, 1],
        e: [1, 0],
        w: [-1, 0],
        ne: [1, -1],
        nw: [-1, -1],
        se: [1, 1],
        sw: [-1, 1],
      } as const;
      const first = new Map([[`${atX},${atY}`, '']]);
      const queue: [number, number][] = [[atX, atY]];
      let nearest: string | null = null;
      for (let here; (here = queue.shift());) {
        const [x, y] = here;
        const step = first.get(`${x},${y}`)!;
        if (at(x, y) === '>') return step;
        for (const [way, [dx, dy]] of Object.entries(ways)) {
          const square = `${x + dx},${y + dy}`;
          const shown = at(x + dx, y + dy);
          if (shown === '' && step && !been!.includes(`${x},${y}`)) nearest ??= step;
          if (first.has(square) || shown === '' || '#█|[0&~=O;'.includes(shown)) continue;
          if (shut!.includes(`${x},${y} ${way}`)) continue;
          first.set(square, step || way);
          queue.push([x + dx, y + dy]);
        }
      }
      return nearest;
    },
    [stood, blocked],
  );
}

/** Walks to the stairs down (the first level has no monsters), and onto them. */
export async function walkToStairs(page: Page): Promise<void> {
  const stood: string[] = [];
  const failed = new Map<string, number>();
  for (let i = 0; i < 400; i++) {
    const now = (await infraArcana(page))!;
    if (now.ask?.query === 'more') {
      await command(page, 'continue');
      continue;
    }
    if (now.ask?.screen === 'menu') return;
    if (now.ask?.screen !== 'map' || now.ask.query) {
      await command(page, 'cancel');
      continue;
    }
    const from = now.ask.at!.join();
    stood.push(from);
    const blocked = [...failed].filter(([, times]) => times > 1).map(([move]) => move);
    const step = await nextStep(page, stood, blocked);
    if (!step) throw new Error(`no way to the stairs from ${from}`);
    await command(page, `move-${step}`);
    // Something can be in the way that does not look like it, or takes two moves (a door).
    if ((await infraArcana(page))!.ask!.at?.join() === from) {
      const move = `${from} ${step}`;
      failed.set(move, (failed.get(move) ?? 0) + 1);
    }
  }
  throw new Error('the stairs are too far away');
}

/** Chooses Text or Tiles in the shell's menu, as a player does, and waits until the map is drawn so. */
export async function chooseDisplay(page: Page, display: 'text' | 'tiles'): Promise<void> {
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByLabel('Display').selectOption(display);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await infraArcana(page))!.tiled).toBe(display === 'tiles');
}

/** How far apart two neighbouring squares of the map are, in the screen's own pixels. */
export async function squarePixels(page: Page, x: number, y: number): Promise<[number, number]> {
  const [from, right, below] = [
    await squareToClient(page, x, y),
    await squareToClient(page, x + 1, y),
    await squareToClient(page, x, y + 1),
  ];
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  return [(right.x - from.x) * ratio, (below.y - from.y) * ratio];
}

/** The colours the page shows on a square of the map: how many there are but for black. */
export function colorsOn(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(
    async ([sx, sy]) => {
      const { debug } = (window as unknown as DebugWindow).__rogueArchive!.adapter;
      const canvas = document.querySelector<HTMLCanvasElement>('.infra-arcana-canvas')!;
      const box = canvas.getBoundingClientRect();
      const scale = canvas.width / box.width;
      const middle = debug.squareToClient(sx!, sy!)!;
      const next = debug.squareToClient(sx! + 1, sy!)!;
      const size = Math.round((next.x - middle.x) * scale);
      const copy = new OffscreenCanvas(size, size).getContext('2d')!;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      copy.drawImage(
        canvas,
        Math.round((middle.x - box.left) * scale - size / 2),
        Math.round((middle.y - box.top) * scale - size / 2),
        size,
        size,
        0,
        0,
        size,
        size,
      );
      const { data } = copy.getImageData(0, 0, size, size);
      const colors = new Set<number>();
      for (let i = 0; i < data.length; i += 4) {
        const color = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
        if (color) colors.add(color);
      }
      return colors.size;
    },
    [x, y],
  );
}

/** The browser drops the page without a word, and the player comes back. */
export async function comeBack(context: BrowserContext, old: Page, screen = 'map'): Promise<Page> {
  await old.close({ runBeforeUnload: false });
  const page = await context.newPage();
  await openInfraArcana(page, screen);
  return page;
}
