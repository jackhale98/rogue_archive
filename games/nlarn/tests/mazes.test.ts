// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COUNT, DEAD_ENDS, HEIGHT, Level, makeAll, WIDTH } from '../tools/mazes.mjs';

const file = readFileSync(new URL('../data/mazes', import.meta.url), 'utf8');
const levels = file
  .trimEnd()
  .split('\n\n')
  .map((text) => new Level(text.split('\n')));

describe('the levels of data/mazes', () => {
  it('are what the generator makes', () => {
    expect(makeAll()).toBe(file);
    expect(levels).toHaveLength(COUNT);
  });

  it.each(levels.map((level, i) => [i + 1, level] as const))('%i meets the rules', (_, level) => {
    // The size and the symbols src/map.c knows, and a wall all around.
    expect(level.rows).toHaveLength(HEIGHT);
    for (const row of level.rows) {
      expect(row).toHaveLength(WIDTH);
      expect(row.join('')).toMatch(/^#[ #+~=!mo]*#$/);
    }
    for (const row of [level.rows.at(0)!, level.rows.at(-1)!]) expect(row.join('')).toMatch(/^#+$/);
    // Dead ends for the stairs, three places for what the last level hides, things and monsters.
    expect(level.deadEnds().length).toBeGreaterThanOrEqual(DEAD_ENDS);
    const count = (symbol: string) => level.squares((found) => found === symbol).length;
    expect(count('!')).toBe(3);
    expect(count('o')).toBeGreaterThan(5);
    expect(count('m')).toBeGreaterThan(40);
    // On foot from any place to every other, in the four directions.
    const [start] = level.deadEnds();
    const steps = level.steps([start!]);
    const cutOff = level.squares((_, x, y) => level.open(x, y) && steps[y]![x] === Infinity);
    expect(cutOff).toEqual([]);
  });

  it('are all different, also turned around', () => {
    const rock = (level: Level): string[] =>
      level.rows.map((row) => row.map((symbol) => (symbol === '#' ? '#' : '.')).join(''));
    const mirrored = (row: string) => [...row].toReversed().join('');
    const ways = (rows: string[]) =>
      [rows, rows.map(mirrored), rows.toReversed(), rows.toReversed().map(mirrored)].map((way) =>
        way.join(''),
      );
    const alike = (a: string, b: string) => {
      let same = 0;
      for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
      return same / a.length;
    };
    const all = levels.map((level) => ways(rock(level)));
    let most = 0;
    for (const [i, one] of all.entries())
      for (const other of all.slice(i + 1))
        for (const way of other) most = Math.max(most, alike(one[0]!, way));
    expect(most).toBeLessThan(0.9);
  });
});
