import type { TextRun } from '@rogue-archive/game-api';

/**
 * Text laid out in columns for a wide screen, on one too narrow for it.
 *
 * Games write their help, tables and lists for 80 columns. Where those do not
 * fit at a readable size, nothing may be cut off or left past the edge:
 * paragraphs flow to the width there is, and the rows of a table are wrapped
 * one by one, their columns moved together.
 */

export type Text = string | readonly TextRun[];

export interface WrappedLine {
  /** `row`: of a table, its spaces count. `prose`: words to read. `rule`: a line drawn across, as long as fits. */
  kind: 'row' | 'prose' | 'rule' | 'blank';
  text: readonly TextRun[];
  /** Characters in from the left. */
  indent: number;
}

const COLUMNS = /[^\s.!?:;] {2,}\S|\S {3,}\S|\t/;
const RULE = /^[\s\-=_~*#+|.]{4,}$/;
const BULLET = /^(?:[-*•·]\s|\(?[A-Za-z0-9]{1,2}[).]\s)/;
/** "Ctrl-F : find items": what a key does, a list whose keys stand in a column. */
const KEYED = /^\S{1,12}(?:,? \S{1,12})? *: \S/;
/** Shorter lines than this are verse, or a list: they end where they end. */
const PROSE = 44;

export const plain = (text: Text): string =>
  typeof text === 'string' ? text : text.map((run) => run.text).join('');

const runs = (text: Text): readonly TextRun[] => (typeof text === 'string' ? [{ text }] : text);

/** The text without the characters from..to of each range (in order). */
function without(text: readonly TextRun[], ranges: readonly (readonly [number, number])[]): TextRun[] {
  let at = 0;
  return text.flatMap((run) => {
    let kept = '';
    for (const char of run.text.split('')) {
      if (!ranges.some(([from, to]) => at >= from && at < to)) kept += char;
      at++;
    }
    return kept ? [{ ...run, text: kept }] : [];
  });
}

/** Words, not a table or a drawing. */
const isProse = (line: string) => {
  const body = line.trim();
  return (
    !COLUMNS.test(body) &&
    !KEYED.test(body) &&
    (body.match(/[A-Za-z0-9 ]/g) ?? []).length / body.length > 0.75
  );
};

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Trimmed at both ends; gaps between columns closed up to two spaces. */
function closed(text: Text): TextRun[] {
  const line = plain(text);
  const ranges: [number, number][] = [
    [0, indentOf(line)],
    [line.trimEnd().length, line.length],
  ];
  for (const gap of line.matchAll(/ {3,}/g))
    if (gap.index >= indentOf(line) && gap.index < line.trimEnd().length)
      ranges.push([gap.index + 2, gap.index + gap[0].length]);
  return without(runs(text), ranges);
}

/** `fits`: how many characters go on a line at a readable size. */
export function wrapColumns(lines: readonly Text[], fits: number): WrappedLine[] {
  const texts = lines.map(plain).map((line) => line.trimEnd());
  const margin = Math.min(...texts.filter(Boolean).map(indentOf), 80);
  const result: WrappedLine[] = [];
  let start = 0;
  while (start < texts.length) {
    if (!texts[start]) {
      result.push({ kind: 'blank', text: [], indent: 0 });
      start++;
      continue;
    }
    let end = start;
    while (end < texts.length && texts[end]) end++;
    const block = texts.slice(start, end);
    if (Math.max(...block.map((line) => line.length)) - margin <= fits) {
      // This part has the room it was written for.
      const indents = block.map(indentOf);
      const kind = block.every(isProse) && Math.max(...indents) - Math.min(...indents) <= 5 ? 'prose' : 'row';
      for (let i = start; i < end; i++)
        result.push(
          kind === 'row'
            ? { kind, text: without(runs(lines[i]!), [[0, margin]]), indent: 0 }
            : { kind, text: closed(lines[i]!), indent: Math.min(indents[i - start]! - margin, 4) },
        );
      start = end;
      continue;
    }
    const longest = Math.max(...block.filter((line) => !COLUMNS.test(line.trim())).map((l) => l.length), 0);
    // Where the last column of the row before starts: a line starting there goes on with it.
    let column = Infinity;
    for (let i = start; i < end; i++) {
      const line = texts[i]!;
      const body = line.trim();
      const before = i > start ? texts[i - 1]! : null;
      const last = result.at(-1);
      const indent = indentOf(line);
      const table = COLUMNS.test(body);
      if (RULE.test(line)) {
        result.push({ kind: 'rule', text: closed(lines[i]!), indent: 0 });
        column = Infinity;
        continue;
      }
      const goesOn =
        before !== null &&
        last !== undefined &&
        (last.kind === 'prose' || last.kind === 'row') &&
        !table &&
        (indent >= Math.max(4, column - 2) ||
          (!COLUMNS.test(before.trim()) &&
            before.length >= Math.max(PROSE, longest * 0.7) &&
            // (A paragraph's first line may start further in.)
            indentOf(before) - indent <= (i === start + 1 ? 12 : 5) &&
            indent - indentOf(before) <= 5 &&
            !BULLET.test(body) &&
            !KEYED.test(body)));
      if (goesOn) {
        last.text = [...last.text, { text: ' ' }, ...closed(lines[i]!)];
        if (last.kind === 'row' && column === Infinity) last.kind = 'prose';
        continue;
      }
      const gap = table ? Math.max(line.lastIndexOf('  '), line.lastIndexOf('\t')) : -1;
      column = gap > 0 ? gap + 2 : Infinity;
      // (The next line of this paragraph, if it goes on, starts at the paragraph's own margin.)
      const hanging = i === start && end - start > 1 ? Math.min(indent, indentOf(texts[i + 1]!)) : indent;
      result.push({
        kind: isProse(line) ? 'prose' : 'row',
        text: closed(lines[i]!),
        indent: Math.min((table ? indent : hanging) - margin, 4),
      });
    }
    start = end;
  }
  return result;
}
