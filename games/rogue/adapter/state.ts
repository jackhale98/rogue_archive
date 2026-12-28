// SPDX-License-Identifier: BSD-3-Clause
/**
 * Rogue's state for the shell: the read-only snapshot port/curses-web.c sends
 * with each frame, and what the game is waiting for (from that snapshot and
 * the prompts Rogue prints).
 */
import { findText, rowText, type Grid, type Rect } from '@rogue-archive/term-view';

/** Screen layout (rogue.h NUMLINES x NUMCOLS): message line, map, status line. */
export const MESSAGE_ROW = 0;
export const STATUS_ROW = 23;

export interface RogueState {
  inGame: boolean;
  hp: number;
  maxHp: number;
  /** Dungeon level. */
  level: number;
  heroX: number;
  heroY: number;
  gold: number;
  waiting: boolean;
  /** A window other than the main screen is in front: a list, help, or a detection overlay. */
  overlay: boolean;
  /** The hero stands on the stairs. */
  onStairs: boolean;
  /** The hero carries the Amulet of Yendor. */
  amulet: boolean;
  /** 0 not hungry, 1 Hungry, 2 Weak, 3 Faint. */
  hunger: number;
  /** The symbol of an object lying under the hero, or '' (Rogue picks most up as it steps on them). */
  under: string;
  /** Armour is worn. */
  armor: boolean;
  /** Hallucinating: the monster and object symbols on screen are random. */
  hallucinating: boolean;
}

/** Mirrors the ST_* order in port/curses-web.c. */
export function parseState(raw: Int32Array): RogueState {
  return {
    inGame: raw[0] === 1,
    hp: raw[1] ?? 0,
    maxHp: raw[2] ?? 0,
    level: raw[3] ?? 0,
    heroX: raw[4] ?? 0,
    heroY: raw[5] ?? 0,
    gold: raw[6] ?? 0,
    waiting: raw[7] === 1,
    overlay: raw[8] === 1,
    onStairs: raw[9] === 1,
    amulet: raw[10] === 1,
    hunger: raw[11] ?? 0,
    under: raw[12] ? String.fromCharCode(raw[12]) : '',
    armor: raw[13] === 1,
    hallucinating: raw[14] === 1,
  };
}

/** The map area of the screen (between the message and status lines). */
export function mapRect(grid: Grid): Rect {
  return { x: 0, y: MESSAGE_ROW + 1, width: grid.cols, height: grid.rows - 2 };
}

/** The hero's screen cell (Rogue's map coordinates are screen coordinates). */
export function heroCell(state: RogueState): { x: number; y: number } | null {
  return state.inGame ? { x: state.heroX, y: state.heroY } : null;
}

/** The eight directions as Rogue's letters, clockwise from up-left, with arrows for labels. */
export const NEIGHBOURS = [
  { key: 'y', dx: -1, dy: -1, arrow: '↖' },
  { key: 'k', dx: 0, dy: -1, arrow: '↑' },
  { key: 'u', dx: 1, dy: -1, arrow: '↗' },
  { key: 'h', dx: -1, dy: 0, arrow: '←' },
  { key: 'l', dx: 1, dy: 0, arrow: '→' },
  { key: 'b', dx: -1, dy: 1, arrow: '↙' },
  { key: 'j', dx: 0, dy: 1, arrow: '↓' },
  { key: 'n', dx: 1, dy: 1, arrow: '↘' },
] as const;

export interface Adjacent {
  /** Rogue's direction letter towards it. */
  key: string;
  arrow: string;
  /** The monster's letter on screen; '' while hallucinating (the letters are random then). */
  letter: string;
}

/** What the map shows around the hero, for the dock's leads. */
export interface MapLeads {
  /** Monsters (capital letters) next to the hero, in pad order. */
  adjacent: Adjacent[];
  /** The nearest monster in a straight line with nothing in the way: a missile reaches it. */
  inLine: Adjacent | null;
  /** Any monster is in sight. */
  monsters: boolean;
  /** An aquator (A, which rusts armour) is in sight. */
  aquator: boolean;
}

const isMonster = (code: number) => code >= 65 && code <= 90;
/** Blank rock, walls and doors. */
const BLOCKS = new Set([0, 32, 45, 124, 43]);

/**
 * Monsters next to the hero and in sight, read from the map as the player sees
 * it (Rogue draws monsters as capital letters). While hallucinating the letters
 * are random: a letter still marks a monster, but not which one.
 */
export function mapLeads(grid: Grid, state: RogueState): MapLeads {
  const leads: MapLeads = { adjacent: [], inLine: null, monsters: false, aquator: false };
  if (!state.inGame) return leads;
  const map = mapRect(grid);
  const at = (x: number, y: number) =>
    x >= map.x && x < map.x + map.width && y >= map.y && y < map.y + map.height
      ? grid.cells[(y * grid.cols + x) * 2]!
      : 32;
  const letterOf = (code: number) => (state.hallucinating ? '' : String.fromCharCode(code));
  let nearest = Infinity;
  for (const { key, dx, dy, arrow } of NEIGHBOURS) {
    for (let step = 1; ; step++) {
      const code = at(state.heroX + dx * step, state.heroY + dy * step);
      if (isMonster(code)) {
        const foe = { key, arrow, letter: letterOf(code) };
        if (step === 1) leads.adjacent.push(foe);
        if (step < nearest) {
          nearest = step;
          leads.inLine = foe;
        }
        break;
      }
      // Rogue's missiles stop at walls, doors and rock (weapons.c do_motion).
      if (BLOCKS.has(code)) break;
    }
  }
  for (let y = map.y; y < map.y + map.height; y++)
    for (let x = map.x; x < map.x + map.width; x++) {
      const code = at(x, y);
      if (!isMonster(code)) continue;
      leads.monsters = true;
      if (code === 65 && !state.hallucinating) leads.aquator = true;
    }
  return leads;
}

/** The different symbols on the map now (letters are monsters), without the blanks. */
export function mapSymbols(grid: Grid): string[] {
  const map = mapRect(grid);
  const seen = new Set<string>();
  for (let y = map.y; y < map.y + map.height; y++)
    for (let x = map.x; x < map.x + map.width; x++) {
      const code = grid.cells[(y * grid.cols + x) * 2]!;
      if (code > 32 && code < 127) seen.add(String.fromCharCode(code));
    }
  return [...seen].sort();
}

/** What is written on the screen, without the blank margins: a page of help, the tombstone. */
export function writtenBox(grid: Grid, except?: RegExp): Rect | null {
  let top = -1;
  let bottom = 0;
  let left = grid.cols;
  let right = 0;
  for (let y = 0; y < grid.rows; y++) {
    const line = rowText(grid, y).trimEnd();
    if (!line.trim() || except?.test(line)) continue;
    if (top < 0) top = y;
    bottom = y;
    left = Math.min(left, line.length - line.trimStart().length);
    right = Math.max(right, line.length);
  }
  return top < 0 ? null : { x: left, y: top, width: right - left, height: bottom - top + 1 };
}

/** The numbers of Rogue's status line, short enough for a phone's band ("Hp 7/12", "Level 3"...). */
export function statusParts(line: string): string[] {
  const parts: string[] = [];
  for (const [, name, value, most] of line.matchAll(/(\w+): *([-\d/]+)(?:\( *(\d+)\))?/g)) {
    if (name === 'Hp') parts.push(`Hp ${value}/${most}`);
    else if (name === 'Gold') parts.push(`$${value}`);
    else if (name === 'Level') parts.push(`Level ${value}`);
    else parts.push(`${name} ${value}${most && most !== value ? `(${most})` : ''}`);
  }
  // Hit points first: they matter most.
  return parts.sort((a, b) => Number(b.startsWith('Hp ')) - Number(a.startsWith('Hp ')));
}

/**
 * Text drawn over the map (the inventory, discoveries, a help page), if any,
 * with its "a) " labels.
 */
export function mapOverlay(grid: Grid): Rect | null {
  const text = findText(grid, mapRect(grid), 3);
  if (!text) return null;
  // Lists label each line "a) " before the text proper.
  const x = Math.max(0, text.x - 3);
  return { x, y: text.y, width: text.x + text.width - x, height: text.height };
}

/**
 * A lettered list on screen (the inventory, "which object" lists): the box
 * from the first to the last "a) ..." line, labels included. Rogue draws them
 * from the top line down, over the map or on a cleared screen.
 */
export function listBox(grid: Grid): Rect | null {
  let top = -1;
  let bottom = -1;
  let left = grid.cols;
  let right = 0;
  for (let y = 0; y < grid.rows; y++) {
    const line = rowText(grid, y);
    const label = /(?:^|\s)([a-z])\) \S/.exec(line);
    if (!label) continue;
    const x = label.index + (label[0].startsWith(label[1]!) ? 0 : 1);
    if (top < 0) top = y;
    bottom = y;
    left = Math.min(left, x);
    right = Math.max(right, line.trimEnd().length);
  }
  if (top < 0) return null;
  return { x: left, y: top, width: right - left, height: bottom - top + 1 };
}

/**
 * The top ten Rogue prints once its screen is closed (rip.c score(): "Top Ten
 * Rogueists:", a heading and a line per score), without its prompt.
 */
export function scoreList(lines: readonly string[]): string {
  const start = lines.findLastIndex((line) => /^Top .*:$/.test(line.trim()));
  if (start < 0) return '';
  const list = lines.slice(start).map((line) => line.replace(/\[Press return to continue\]/, '').trimEnd());
  // (Nothing to show when no game has scored yet: only the heading.)
  return list.some((line) => /^\s*\d+\s+\d+ /.test(line)) ? list.join('\n').trim() : '';
}
