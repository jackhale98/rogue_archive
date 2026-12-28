// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * DCSS's pages of text as native dialogs: the help, the character overview,
 * the dungeon overview and the character file. The game lays them out for 80
 * columns; here what stood side by side comes one under the other, so that on
 * a phone every word can be read without panning. The words are the game's.
 *
 * (Its message history and notes wrap where upstream's client draws them.)
 */
import type { GameSheet, GameSheetItem, TextRun } from '@rogue-archive/game-api';
import { parseTextKeys } from './keyhelp.ts';
import { formattedToRuns, plainText, type Run } from './messages.ts';
import { hintActions, label, press, slice, textOf } from './sheet-parts.ts';

/** cio.h CK_HOME: the first page of the help. */
const HOME = -249;

const codeOf = (key: string) => key.codePointAt(0)!;

const OVERVIEW = /^\s*Dungeon Overview\b/;

/** The dungeon overview (dgn-overview.cc): 80 columns of text, with keys to go to what it lists. */
function overviewSheet(text: string, id: string): GameSheet {
  const runs = formattedToRuns(text);
  const plain = textOf(runs);
  const lines: TextRun[][] = [];
  let title = '';
  let list: TextRun[] | null = null;
  for (const match of plain.matchAll(/[^\n]+/g)) {
    const line = match[0];
    if (!line.trim()) {
      list = null;
      continue;
    }
    if (!title) {
      title = line.trim();
      continue;
    }
    const heading = /^\s*[A-Z][A-Za-z ]*:(?=\s*(?:\(press |$))/.exec(line);
    if (heading) {
      lines.push(slice(runs, match.index, match.index + heading[0].length));
      list = null;
      continue;
    }
    // Entries stand in columns: here one after another, so that they wrap.
    for (const entry of line.matchAll(/\S+(?: \S+)*/g)) {
      const from = match.index + entry.index;
      if (list) list.push({ text: ' · ' });
      else lines.push((list = []));
      list.push(...slice(runs, from, from + entry[0].length));
    }
  }
  return {
    id,
    title: title || 'Dungeon Overview',
    text: lines,
    actions: hintActions(parseTextKeys(text)),
    cancel: 'Close',
    size: 'list',
  };
}

const HELP = /^\s*Dungeon Crawl Help {2,}Manual Contents\b/;

/** The first page of the help (command.cc): keys to other pages, in two columns of 40. */
function helpSheet(text: string, id: string): GameSheet {
  const lines = plainText(text).split('\n');
  const split = lines[0]!.indexOf('Manual Contents');
  const items: GameSheetItem[] = [];
  const read = (group: string, column: (line: string) => string, pattern: RegExp) => {
    for (const line of lines) {
      const [, key = '', label] = pattern.exec(column(line)) ?? [];
      // ("Home: This screen" is this one.)
      if (label) items.push({ id: press(key.codePointAt(0)!), key, label, group });
    }
  };
  read('Help', (line) => line.slice(0, split).trimEnd(), /^(\S): (.+)$/);
  read('Manual', (line) => line.slice(split).trimEnd(), /^(\S)\.?\s+(\S.*)$/);
  return {
    id,
    title: 'Dungeon Crawl Help',
    items,
    select: 'one',
    cancel: 'Close',
    size: 'list',
  };
}

type Line = Run[];

/** The page's lines, each with its colours. */
function linesOf(text: string): Line[] {
  const lines: Line[] = [[]];
  for (const run of formattedToRuns(text))
    run.text.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines.at(-1)!.push({ ...run, text: part });
    });
  return lines;
}

const blank = (line: Line) => !textOf(line).trim();

/** Without blank lines at its ends. */
function trimmed(lines: Line[]): Line[] {
  const first = lines.findIndex((line) => !blank(line));
  return first < 0 ? [] : lines.slice(first, lines.findLastIndex((line) => !blank(line)) + 1);
}

/**
 * Where the right half of two, side by side, starts: at least a third of the
 * lines have it, and on no line do words cross into it.
 */
function halfAt(lines: readonly string[], from: number, to: number): number {
  const written = lines.filter((line) => line.trim());
  let best = 0;
  let most = written.length / 3;
  for (let at = from; at < to; at++) {
    if (written.some((line) => line.length > at && line[at - 1] !== ' ')) continue;
    const starting = written.filter((line) => line.length > at && line[at] !== ' ').length;
    if (starting > most) [best, most] = [at, starting];
  }
  return best;
}

/** The halves of text laid out side by side, one after the other. */
function halves(lines: Line[], from = 30, to = 60): Line[][] {
  const at = halfAt(lines.map(textOf), from, to);
  if (!at) return [lines];
  return [lines.map((line) => slice(line, 0, at)), lines.map((line) => slice(line, at, Infinity))].map(
    trimmed,
  );
}

const written = (lines: readonly Line[]) => lines.map((line) => label(line, undefined));

/** A page of columns: `text` one entry per line, as the game has them where they fit. */
const page = (id: string, title: string, lines: readonly Line[]): GameSheet => ({
  id,
  title,
  text: written(lines),
  preformatted: true,
  cancel: 'Close',
  size: 'full',
});

const RULE = /^-{60,}$/;
const SECTION = /^([A-Z0-9])\.\s+(\S.*?)\s*$/;

/** The part of the manual the game went to ("A. OVERVIEW" between two rules), or all of it from the top. */
function manualSheet(lines: Line[], id: string, scroll: number): GameSheet {
  const plain = lines.map(textOf);
  const headings = plain.flatMap((line, i) =>
    SECTION.test(line) && RULE.test(plain[i - 1] ?? '') && RULE.test(plain[i + 1] ?? '') ? [i] : [],
  );
  // (The game scrolls to the rule over the heading.)
  const current = scroll > 0 ? headings.findLastIndex((at) => at <= scroll + 2) : -1;
  if (current < 0) return page(id, 'Manual', trimmed(lines));
  const from = headings[current]!;
  const [, key = '', name = ''] = SECTION.exec(plain[from]!)!;
  const next = headings[current + 1];
  const [, nextKey] = next === undefined ? [] : SECTION.exec(plain[next]!)!;
  return {
    ...page(id, `${key}. ${sentence(name)}`, trimmed(lines.slice(from + 2, next && next - 1))),
    actions: nextKey ? [{ id: press(codeOf(nextKey)), label: 'Next section', key: nextKey }] : [],
  };
}

const sentence = (text: string) => text.charAt(0) + text.slice(1).toLowerCase();

const SKILL = /([A-Z][A-Za-z&]{1,2}) *- (\S+(?: \S+)*)/g;

/**
 * The tables of aptitudes: a line for each species, with the name of what each
 * number is for beside it, because on a phone the headings are not above them.
 */
function aptitudeSheet(lines: Line[], id: string): GameSheet | null {
  const plain = lines.map(textOf);
  const names = new Map<string, string>();
  const groups: string[] = [];
  const items: GameSheetItem[] = [];
  let heads: string[] = [];
  let kind = '';
  let start = -1;
  let table = -1;
  plain.forEach((line, i) => {
    // "General skills, Experience   Melee and Ranged Combat ...": what each table is of.
    if (/^-{5,}(?: +-{5,})+$/.test(line)) groups.push(...plain[i - 1]!.trim().split(/ {2,}/));
    if (!heads.length) for (const [, short = '', name = ''] of line.matchAll(SKILL)) names.set(short, name);
    // "                 Arm Ddg Sth ...", with a rule under it.
    if (/^ {10,}[A-Z]/.test(line) && RULE.test(plain[i + 1] ?? '')) {
      heads = line.trim().split(/\s+/);
      table++;
      if (start < 0) start = i;
    }
    const row = heads.length
      ? /^(\s*)([A-Z][A-Za-z ]*?) +((?:(?:[+-]\d+%?|0%?|--)(?:\s+|$))+)$/.exec(line)
      : null;
    if (!row) return;
    const values = row[3]!.trim().split(/\s+/);
    if (values.length !== heads.length) return;
    // "         Black", under Draconian.
    if (!row[1]) kind = row[2]!;
    items.push({
      id: `${heads[0]} ${items.length}`,
      label: row[1] ? `${row[2]!} ${kind}` : row[2]!,
      detail: values.map((value, n) => `${names.get(heads[n]!) ?? heads[n]!} ${value}`).join(' · '),
      group: groups[table] ?? `Table ${table + 1}`,
    });
  });
  if (!items.length) return null;
  const legend = plain.findIndex((line) => /^The abbreviations\b/.test(line));
  const { preformatted, text } = page(id, '', trimmed(lines.slice(1, legend < 0 ? start : legend)));
  return {
    id,
    title: 'Table of aptitudes',
    text,
    preformatted,
    items,
    select: 'none',
    cancel: 'Close',
    size: 'full',
  };
}

/**
 * The character overview (output.cc): who, the numbers and the resistances
 * beside the equipment, whose letters describe it, and what else applies.
 */
function characterSheet(lines: Line[], id: string): GameSheet {
  const [name = '', turns] = textOf(lines[0] ?? [])
    .trim()
    .split(/ {2,}/);
  const items: GameSheetItem[] = [];
  const text: Line[] = [];
  for (const block of blocks(lines.slice(1))) {
    for (const half of characterHalves(block)) {
      const worn = /^(?:[A-Za-z] - |\()/.test(textOf(half[0] ?? []));
      if (text.length && !worn) text.push([]);
      for (const line of half) {
        const plain = textOf(line).trimEnd();
        const key = /^([A-Za-z]) - /.exec(plain)?.[1];
        if (!worn) text.push(line);
        else if (key)
          items.push({
            id: press(codeOf(key)),
            key,
            label: label(slice(line, 4, plain.length), undefined),
            group: 'Equipment',
          });
        // "(no helmet)": nothing to describe.
        else if (plain)
          items.push({ id: `none ${items.length}`, label: plain, disabled: '', group: 'Equipment' });
      }
    }
  }
  const { preformatted, ...rest } = page(id, name, text);
  return {
    ...rest,
    preformatted,
    ...(turns ? { subtitle: turns } : {}),
    items,
    select: items.some((item) => item.key) ? 'one' : 'none',
  };
}

/** The numbers of the character (three columns of them, then the level and god) and, below, what it resists beside what it wears. */
const NUMBERS = /^Health: /;
const RESISTS = /^rFire /;

function characterHalves(block: Line[]): Line[][] {
  const start = textOf(block[0]!);
  return NUMBERS.test(start) ? halves(block, 36, 48) : RESISTS.test(start) ? halves(block, 20, 32) : [block];
}

/** Lines with none blank between them. */
function blocks(lines: Line[]): Line[][] {
  const result: Line[][] = [[]];
  for (const line of lines) {
    if (!blank(line)) result.at(-1)!.push(line);
    else if (result.at(-1)!.length) result.push([]);
  }
  return result.filter((block) => block.length);
}

/** The character file (chardump.cc). */
function dumpSheet(lines: Line[], id: string): GameSheet {
  const parts = blocks(lines).flatMap(characterHalves);
  return page(
    id,
    'Character file',
    parts.flatMap((part, i) => (i > 0 ? [[], ...part] : part)),
  );
}

/** "Macros and Keymaps", underlined: the title of a guide. */
function guideTitle(lines: Line[]): string {
  return /^=+$/.test(textOf(lines[1] ?? [])) ? textOf(lines[0]!).trim() : '';
}

/** Pages of the help, and of the help about looking, targeting and the level map. */
function helpPageSheet(text: string, id: string, popup: Record<string, unknown>): GameSheet {
  const lines = linesOf(text);
  const start = textOf(lines[0] ?? []).trim();
  // (Of the help's own pages, not of those that any key closes.)
  const contents = popup.easy_exit === true ? [] : [{ id: press(HOME), label: 'Contents' }];
  const guide = guideTitle(lines);
  const sheet = /^DUNGEON CRAWL Stone Soup\b/.test(start)
    ? manualSheet(lines, id, Number(popup.scroll ?? 0))
    : ((/^TABLES OF APTITUDES/.test(start) ? aptitudeSheet(lines, id) : null) ??
      (guide
        ? page(id, guide, trimmed(lines.slice(2)))
        : page(
            id,
            contents.length ? 'List of commands' : 'Help',
            halves(lines).flatMap((half, i) => (i > 0 ? [[], ...half] : half)),
          )));
  // (Each page starts at its top.)
  return { ...sheet, id: `${sheet.id}-${sheet.title}`, actions: [...(sheet.actions ?? []), ...contents] };
}

/** The dialog for a page of text, or null where upstream's client draws it well (its lines wrap: messages, notes). */
export function textPageSheet(popup: Record<string, unknown>): GameSheet | null {
  if (popup.type !== 'formatted-scroller' || typeof popup.text !== 'string') return null;
  const { text, tag } = popup;
  const id = `popup-${String(popup.generation_id ?? 0)}`;
  const plain = plainText(text);
  if (OVERVIEW.test(plain)) return overviewSheet(text, id);
  if (HELP.test(plain)) return helpSheet(text, id);
  if (tag === 'help') return helpPageSheet(text, id, popup);
  if (tag === 'resists') return characterSheet(linesOf(text), id);
  return tag === 'dump' || tag === 'morgue' ? dumpSheet(linesOf(text), id) : null;
}
