// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The way to a square the player points at, over the part of the level the
 * character knows, one ordinary step of the game at a time. The game itself
 * has none (Umoria can only run along a corridor).
 */
import type { Direction } from './input.ts';
import { stepOf } from './input.ts';

/** The level as the player knows it, a character for each square; 0 is nothing. */
export interface Level {
  characters: Uint8Array;
  width: number;
  height: number;
}

const code = (symbol: string) => symbol.charCodeAt(0);
const WALL = new Set([...'#%'].map(code));
/** Whoever steps there is in the shop. */
const SHOP = new Set([...'123456'].map(code));
export const DOOR = code('+');
const RUBBLE = code(':');
const TRAP = code('^');
/** Treasure in a wall, or gems on the floor. */
const GEMS = code('*');

export const symbolAt = ({ characters, width, height }: Level, x: number, y: number): number =>
  x < 0 || y < 0 || x >= width || y >= height ? 0 : characters[y * width + x]!;

/** What a step there costs; Infinity where no one can go. */
function cost(symbol: number): number {
  if (WALL.has(symbol) || symbol === RUBBLE || SHOP.has(symbol)) return Infinity;
  // The dark, which may hold a wall; doors, which take a turn to open.
  if (symbol === 0) return 6;
  if (symbol === DOOR) return 4;
  if (symbol === TRAP) return 60;
  if (symbol === GEMS) return 9;
  return 1;
}

/** Straight steps before diagonal ones, so that the way looks like one. */
const DIRECTIONS: readonly Direction[] = [2, 4, 6, 8, 1, 3, 7, 9];

/**
 * The first step of the shortest way from one square to another, or null if
 * none is known. What stands on the way (`taken`) is walked around.
 */
export function firstStep(
  level: Level,
  [fromX, fromY]: readonly [number, number],
  [toX, toY]: readonly [number, number],
  taken: readonly { x: number; y: number }[] = [],
): Direction | null {
  const { width, height } = level;
  const from = fromY * width + fromX;
  const to = toY * width + toX;
  if (from === to || toX < 0 || toY < 0 || toX >= width || toY >= height) return null;
  const blocked = new Set(taken.map(({ x, y }) => y * width + x));
  blocked.delete(to);
  // From the goal outwards, so that the character's square then knows where to go.
  const far = new Float64Array(width * height).fill(Infinity);
  far[to] = 0;
  // Costs are small whole numbers: a list of squares for each distance.
  const rings: number[][] = [[to]];
  for (let distance = 0; distance < rings.length; distance++) {
    for (const square of rings[distance] ?? []) {
      if (far[square]! < distance) continue;
      if (square === from) return best(square);
      const own = square === to ? 1 : cost(level.characters[square]!);
      if (own === Infinity) continue;
      for (const direction of DIRECTIONS) {
        const [dx, dy] = stepOf(direction);
        const x = (square % width) + dx;
        const y = Math.floor(square / width) + dy;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const next = y * width + x;
        const total = distance + own;
        if (total >= far[next]! || blocked.has(next)) continue;
        if (next !== from && cost(level.characters[next]!) === Infinity) continue;
        far[next] = total;
        (rings[total] ??= []).push(next);
      }
    }
  }
  return null;

  function best(square: number): Direction {
    let found: Direction = 5;
    let least = Infinity;
    for (const direction of DIRECTIONS) {
      const [dx, dy] = stepOf(direction);
      const x = (square % width) + dx;
      const y = Math.floor(square / width) + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const next = y * width + x;
      const total = far[next]! + (next === to ? 1 : cost(level.characters[next]!));
      if (total < least) {
        least = total;
        found = direction;
      }
    }
    return found;
  }
}

/** The nearest square with this symbol that the player knows of. */
export function nearest(
  { characters, width }: Level,
  [x, y]: readonly [number, number],
  symbol: string,
): [number, number] | null {
  const wanted = code(symbol);
  let found: [number, number] | null = null;
  let least = Infinity;
  characters.forEach((here, i) => {
    if (here !== wanted) return;
    const distance = Math.max(Math.abs((i % width) - x), Math.abs(Math.floor(i / width) - y));
    if (distance === 0 || distance >= least) return;
    least = distance;
    found = [i % width, Math.floor(i / width)];
  });
  return found;
}

/**
 * The direction in which something at `to` can be hit by what is thrown, shot
 * or cast from here: the game knows only the eight directions, and what flies
 * stops at a wall or at the first monster.
 */
export function aimAt(
  level: Level,
  [x, y]: readonly [number, number],
  to: { x: number; y: number },
  others: readonly { x: number; y: number }[],
  range: number,
): Direction | null {
  const dx = to.x - x;
  const dy = to.y - y;
  const distance = Math.max(Math.abs(dx), Math.abs(dy));
  if (distance === 0 || distance > range) return null;
  if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) return null;
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  for (let i = 1; i < distance; i++) {
    const [atX, atY] = [x + stepX * i, y + stepY * i];
    const symbol = symbolAt(level, atX, atY);
    if (WALL.has(symbol) || symbol === RUBBLE || symbol === DOOR) return null;
    if (others.some((other) => other.x === atX && other.y === atY)) return null;
  }
  return (5 + stepX - 3 * stepY) as Direction;
}
