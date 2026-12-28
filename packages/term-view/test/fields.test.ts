import { describe, expect, it } from 'vitest';
import { fieldLines, fieldOf, paragraph, rowRuns, runsText, trimRuns } from '../src/index.ts';

const COLS = 24;
/** A grid of one row: the text, and the palette index of each character's colour. */
const grid = (text: string, colors: string) => {
  const cells = new Uint16Array(COLS * 2);
  for (let x = 0; x < COLS; x++) {
    cells[x * 2] = text.charCodeAt(x) || 32;
    cells[x * 2 + 1] = Number(colors[x] ?? 1);
  }
  return { cols: COLS, rows: 1, cells, cursor: null } as unknown as Parameters<typeof rowRuns>[0];
};
const color = (index: number) => (index === 1 ? undefined : `c${index}`);

describe('rows as fields', () => {
  const level = grid(' Level         12  Speed', '111111111111111221111111');

  it('reads a part of a row in its colours, without the spaces after it', () => {
    expect(rowRuns(level, 0, color, 1, 18)).toEqual([
      { text: 'Level         ' },
      { text: '12', color: 'c2' },
    ]);
    expect(rowRuns(level, 0, color, 19)).toEqual([{ text: 'Speed' }]);
    expect(rowRuns(level, 0, color, 7, 14)).toEqual([]);
    expect(runsText(rowRuns(level, 0, color))).toBe(' Level         12  Speed');
  });

  it('draws a space for what is not a character (a tile)', () => {
    const tiled = grid('a\u0080b', '111');
    expect(rowRuns(tiled, 0, color)).toEqual([{ text: 'a b' }]);
  });

  it('tells a label from its value by the colour', () => {
    const field = fieldOf(rowRuns(level, 0, color, 0, 18));
    expect(field).toEqual({ label: 'Level', value: [{ text: '12', color: 'c2' }] });
    expect(fieldOf([{ text: 'Turns used:' }])).toEqual({ label: 'Turns used:', value: [] });
    expect(fieldOf([{ text: '  ' }, { text: '(+1,2d5)', color: 'c3' }])?.label).toBe('');
    expect(fieldOf([])).toBeNull();
  });

  it('lines fields up, with an empty line between groups but not around them', () => {
    const field = (label: string, text: string) => ({ label, value: [{ text, color: 'c2' }] });
    const lines = fieldLines([null, field('HP', '14/14'), null, field('A long label', '1'), null], 14);
    expect(lines.map(runsText)).toEqual(['HP       14/14', '', 'A long label 1']);
  });

  it('trims both ends, runs that are only spaces included', () => {
    const runs = [{ text: '  ' }, { text: ' a ', color: 'c2' }, { text: ' ' }];
    expect(trimRuns(runs, true)).toEqual([{ text: 'a', color: 'c2' }]);
    expect(trimRuns([{ text: '  ' }], true)).toEqual([]);
    expect(runs[1]).toEqual({ text: ' a ', color: 'c2' });
  });

  it('puts the lines of a paragraph together', () => {
    expect(paragraph([' You are the only child of a', ' Dwarven Miner.  You are ', '', ' tall.'])).toBe(
      'You are the only child of a Dwarven Miner. You are tall.',
    );
  });
});
