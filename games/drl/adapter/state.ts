// SPDX-License-Identifier: GPL-2.0-only
/**
 * What is where on DRL's drawn screen: the 80x25 layout of its console mode
 * (drlio.pas, drlhudviews.pas): messages on rows 0-1, the map on rows 2-21
 * (row 2 also carries its right-aligned hints and prompts), the HUD on rows
 * 22-24; menus and screens are boxes drawn with the curses line characters.
 * For showing it (the status band's words, the view that follows the player,
 * a box over the map); what the game is doing comes from the engine itself
 * (adapter/engine.ts).
 */
import { rowText, type Grid, type Rect } from '@rogue-archive/term-view';

export const COLS = 80;
export const ROWS = 25;
export const MESSAGE_ROWS = [0, 1] as const;
export const MAP_TOP = 2;
export const MAP_BOTTOM = 21;
export const HUD_TOP = 22;

/** A cell's character code for the curses alternate character set: 128 + its letter (adapter/worker.ts). */
export const ACS = (letter: string) => 0x80 | letter.charCodeAt(0);

const ACS_GLYPHS: Record<string, string> = {
  j: '┘',
  k: '┐',
  l: '┌',
  m: '└',
  n: '┼',
  q: '─',
  t: '├',
  u: '┤',
  v: '┴',
  w: '┬',
  x: '│',
  a: '▒',
  '~': '·',
  f: '°',
  g: '±',
  '0': '█',
  '`': '◆',
};

/** The text drawn for a cell's character code (the console's code page: ASCII, and the line characters). */
export function glyph(code: number): string {
  if (code >= 0x80) return ACS_GLYPHS[String.fromCharCode(code & 0x7f)] ?? '?';
  return String.fromCharCode(code);
}

/** A row as text, with the line characters as they look. */
export function screenRow(grid: Grid, y: number): string {
  let text = '';
  for (let x = 0; x < grid.cols; x++) {
    const code = grid.cells[(y * grid.cols + x) * 2]!;
    text += code === 0 ? ' ' : glyph(code);
  }
  return text;
}

export function screenText(grid: Grid): string {
  return Array.from({ length: grid.rows }, (_, y) => screenRow(grid, y).trimEnd()).join('\n');
}

export interface DrlHud {
  name: string;
  armor: string;
  /** Health in percent (DRL shows a percentage, or current/maximum). */
  health: number;
  healthText: string;
  exp: string;
  weapon: string;
  level: string;
}

/**
 * DRL's HUD (rows 22-24, drawn by TDRLIO.DrawHud), or null when it is not
 * on screen. The console mode has the name and armour, then health and
 * weapon, then the level; the graphical mode the level first (above its
 * minimap), then the other two.
 */
export function parseHud(grid: Grid): DrlHud | null {
  if (grid.rows < ROWS) return null;
  const rows = [HUD_TOP, HUD_TOP + 1, HUD_TOP + 2].map((y) => rowText(grid, y));
  const topIndex = rows.findIndex((row) => /\bA:/.test(row));
  const middleIndex = rows.findIndex((row) => /^\s*Health:/.test(row));
  if (topIndex < 0 || middleIndex !== topIndex + 1) return null;
  const top = rows[topIndex]!;
  const middle = rows[middleIndex]!;
  const bottom = rows.find((_, i) => i !== topIndex && i !== middleIndex) ?? '';
  const health = /^\s*Health:\s*(\d+)(?:%|\s*\/\s*(\d+))/.exec(middle);
  if (!health) return null;
  const current = Number(health[1]);
  const max = health[2] ? Number(health[2]) : 0;
  const percent = max > 0 ? Math.round((current * 100) / max) : current;
  // The armour, up to a wide gap (the graphical mode's top row ends with the seed of a seeded game).
  const armor = /A:\s*(.*?)(?:\s{3,}|$)/.exec(top)?.[1]?.trim() ?? '';
  return {
    name: top.slice(0, top.indexOf('A:')).trim(),
    armor,
    health: percent,
    healthText: max > 0 ? `${current}/${max}` : `${current}%`,
    exp: /Exp:\s*([\d/%\s]+?)\s{2,}/.exec(`${middle}  `)?.[1]?.replace(/\s+/g, '') ?? '',
    weapon: /W:\s*(.*)$/.exec(middle)?.[1]?.trim() ?? '',
    level: bottom.trim(),
  };
}

/** Rows whose text has a run of at least `min` horizontal line characters. */
function lineRows(grid: Grid, min = 8): { y: number; from: number; to: number }[] {
  const q = ACS('q');
  const rows: { y: number; from: number; to: number }[] = [];
  for (let y = 0; y < grid.rows; y++) {
    let run = 0;
    let best = { from: 0, to: -1 };
    let start = 0;
    for (let x = 0; x <= grid.cols; x++) {
      const code = x < grid.cols ? grid.cells[(y * grid.cols + x) * 2]! : 0;
      if (code === q) {
        if (run === 0) start = x;
        run++;
      } else {
        if (run > best.to - best.from + 1) best = { from: start, to: x - 1 };
        run = 0;
      }
    }
    if (best.to - best.from + 1 >= min) rows.push({ y, ...best });
  }
  return rows;
}

/**
 * A box DRL draws (a menu, a list, a full screen such as the inventory): the
 * rectangle between its top and bottom line, or null.
 */
export function boxRect(grid: Grid): Rect | null {
  const rows = lineRows(grid);
  if (rows.length < 2) return null;
  const top = rows[0]!;
  const bottom = rows[rows.length - 1]!;
  if (bottom.y - top.y < 2) return null;
  const from = Math.min(...rows.map((row) => row.from));
  const to = Math.max(...rows.map((row) => row.to));
  return { x: from, y: top.y, width: to - from + 1, height: bottom.y - top.y + 1 };
}

/** The player on the map: the '@' DRL draws, else the terminal cursor. */
export function playerCell(grid: Grid): { x: number; y: number } | null {
  const at = '@'.charCodeAt(0);
  for (let y = MAP_TOP; y <= MAP_BOTTOM; y++)
    for (let x = 0; x < grid.cols; x++) if (grid.cells[(y * grid.cols + x) * 2] === at) return { x, y };
  return grid.cursor?.visible ? { x: grid.cursor.x, y: grid.cursor.y } : null;
}

/** The yellow (and dark yellow) DRL writes its hints and prompts in, over the map's first row. */
const isPromptColour = (attr: number) => (attr & 7) === 3;

/** Where DRL writes on the map's first row: a prompt, a hint, what is targeted or looked at. */
function promptRuns(grid: Grid): { from: number; to: number; text: string }[] {
  const row = rowText(grid, MAP_TOP).padEnd(grid.cols);
  // The keys in it (<m>ore) are of another colour.
  const keys = new Set<number>();
  for (const match of row.matchAll(/<\w+>/g))
    for (let i = 0; i < match[0].length; i++) keys.add(match.index + i);
  const says = [...row].map(
    (char, x) =>
      char !== ' ' && (keys.has(x) || isPromptColour(grid.cells[(MAP_TOP * grid.cols + x) * 2 + 1]!)),
  );
  // So are the words it stresses ("use numpad or arrows to move around"): those
  // between two of its own, or with its full stop.
  const tokens = [...row.matchAll(/\S+/g)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
    word: /^[A-Za-z][A-Za-z'/-]+[.,:;!?]*$/.test(match[0]),
    said: says.slice(match.index, match.index + match[0].length).includes(true),
  }));
  let last = -1;
  tokens.forEach((token, i) => {
    if (!token.said) return;
    const between = tokens.slice(last, i);
    const joined = tokens.slice(last, i + 1).every((t, j, all) => j === 0 || t.from === all[j - 1]!.to + 1);
    if (last >= 0 && joined && between.slice(1).every((t) => t.word))
      for (const { from, to } of between.slice(1)) says.fill(true, from, to);
    if (token.word) says.fill(true, token.from, token.to);
    last = i;
  });
  const written = says.map((said, x) => (said ? row[x]! : ' '));
  // The map has yellow things too, none of them a word.
  return [...written.join('').matchAll(/\S+(?: {1,2}\S+)*/g)]
    .filter((match) => /[A-Za-z]{3}/.test(match[0]))
    .map((match) => ({ from: match.index, to: match.index + match[0].length, text: match[0] }));
}

/** What DRL writes on the map's first row, without the map around it. */
export function promptText(grid: Grid): string {
  const words = promptRuns(grid).map((run) => run.text);
  // What is under the graphical mode's pointer, which a phone does not have.
  return (
    words
      .filter((text) => !text.startsWith('out of vision'))
      .join(' ')
      // The Info button.
      .replace(/\s*\|\s*<m>ore$/, '')
  );
}

/** The screen without that text, for the map around the player: the status band has it whole. */
export function withoutPrompt(grid: Grid): Grid {
  const runs = promptRuns(grid);
  if (!runs.length) return grid;
  const cells = grid.cells.slice();
  for (const { from, to } of runs) for (let x = from; x < to; x++) cells[(MAP_TOP * grid.cols + x) * 2] = 32;
  return { ...grid, cells };
}

/** The message lines (rows 0-1). */
export function messageLines(grid: Grid): string[] {
  return MESSAGE_ROWS.map((y) => rowText(grid, y).trim()).filter(Boolean);
}
