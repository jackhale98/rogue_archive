/**
 * A page of numbers drawn for 80 columns (a character sheet), read off the
 * grid for a dialog on a narrow screen: its columns one under another. The
 * labels of such pages are in the text's own colour and what they say in
 * others, so that the two can be told apart whatever the words are.
 */
import type { Grid } from './index.ts';

/** Text of one colour; without one it has the text's own. */
export interface Run {
  text: string;
  color?: string;
}

/** A row of the grid as runs of one colour. `color`: the CSS colour of a palette index, undefined for the text's own. */
export function rowRuns(
  grid: Grid,
  y: number,
  color: (index: number) => string | undefined,
  from = 0,
  to = grid.cols,
): Run[] {
  const runs: Run[] = [];
  for (let x = from; x < to; x++) {
    const at = (y * grid.cols + x) * 2;
    const code = grid.cells[at]!;
    const text = code >= 32 && code < 127 ? String.fromCharCode(code) : ' ';
    const last = runs.at(-1);
    // (A space has no colour to see: it goes on with what is before it.)
    const css = text === ' ' ? last?.color : color(grid.cells[at + 1]!);
    if (last && last.color === css) last.text += text;
    else runs.push(css === undefined ? { text } : { text, color: css });
  }
  return trimRuns(runs);
}

/** Without the spaces at the end (and, with `start`, those at the start). */
export function trimRuns(runs: readonly Run[], start = false): Run[] {
  const result = runs.map((run) => ({ ...run }));
  while (result.length) {
    const last = result.at(-1)!;
    last.text = last.text.trimEnd();
    if (last.text) break;
    result.pop();
  }
  while (start && result.length) {
    result[0]!.text = result[0]!.text.trimStart();
    if (result[0]!.text) break;
    result.shift();
  }
  return result;
}

export const runsText = (runs: readonly Run[]): string => runs.map((run) => run.text).join('');

/** "Level            1": a label, then what it says. */
export interface Field {
  /** Empty where a value goes on with the row above. */
  label: string;
  value: Run[];
}

/** A row of a page as a field; null: an empty row. */
export function fieldOf(row: readonly Run[]): Field | null {
  const at = row.findIndex((run) => run.color !== undefined);
  const label = runsText(at < 0 ? row : row.slice(0, at)).trim();
  const value = trimRuns(at < 0 ? [] : row.slice(at), true);
  return label || value.length ? { label, value } : null;
}

/** Fields as lines `width` wide, the labels on the left and the values on the right; null is an empty line. */
export function fieldLines(fields: readonly (Field | null)[], width: number): Run[][] {
  const kept = fields.slice();
  while (kept.length && !kept[0]) kept.shift();
  while (kept.length && !kept.at(-1)) kept.pop();
  return kept.map((field) => {
    if (!field) return [];
    if (!field.value.length) return [{ text: field.label }];
    const gap = Math.max(1, width - field.label.length - runsText(field.value).length);
    return [{ text: field.label + ' '.repeat(gap) }, ...field.value];
  });
}

/** Rows drawn a line at a time, as the text they are: words divided between lines go together again. */
export function paragraph(rows: readonly string[]): string {
  return rows
    .map((row) => row.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/ {2,}/g, ' ');
}
