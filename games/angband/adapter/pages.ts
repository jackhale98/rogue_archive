// SPDX-License-Identifier: GPL-2.0-only
/**
 * Angband's full pages as native dialogs: the character sheet, where it is
 * shown (the 'C' command, the steps of a new character, a dead one), and the
 * help. The game lays them out side by side for 80 columns; here the columns
 * stand one under another, in text large enough for a phone. The numbers are
 * read off the page the game drew, the help from the file it has open.
 */
import type { GameSheet, GameSheetItem, TextRun } from '@rogue-archive/game-api';
import { fieldLines, fieldOf, paragraph, runsText, type Run } from '@rogue-archive/term-view';
import type { Ask, AskScreen } from './ask.ts';
import { KC } from './input.ts';
import { keyAction } from './sheet-key.ts';

/** How wide the lines are: the widest of the tables (an attribute and what it is made of). */
const WIDTH = 31;
/** The colour of the headings (COLOUR_L_UMBER: nothing on the sheet is this but a slow speed). */
const HEADING = 15;
/** The letters over the columns of the second page: a place in the equipment each, and the character. */
const PLACES = 'abcdefgimnop@';

/** A part of the screen, row by row. */
const part = (screen: AskScreen, x: number, y: number, width: number, height: number): Run[][] =>
  Array.from({ length: height }, (_, i) => screen.runs(y + i, x, x + width));

const fields = (rows: Run[][]) => fieldLines(rows.map(fieldOf), WIDTH);

/** The longest history a character can have (ui-birth.c: 240 bytes with the end). */
export const HISTORY_LENGTH = 239;
const history = (screen: AskScreen) =>
  paragraph([19, 20, 21, 22].map((y) => runsText(screen.runs(y, 0, 74))));

type Line = string | TextRun[];

/** Sections with a heading each, an empty line between them; those with nothing to say are left out. */
const sections = (screen: AskScreen, parts: [heading: string, lines: Line[]][]): Line[] =>
  parts
    .filter(([, lines]) => lines.length)
    .flatMap(([heading, lines], i) => [
      ...(i > 0 ? [''] : []),
      [{ text: heading, color: screen.color(HEADING) }],
      ...lines,
    ]);

/** The first page (ui-player.c panels[]): the numbers and the history. */
function characterText(screen: AskScreen): Line[] {
  const text = history(screen);
  return [
    ...sections(screen, [
      // Health and mana, then armour, melee and shooting.
      ['Combat', [...fields(part(screen, 1, 5, 19, 2)), ...fields(part(screen, 29, 9, 19, 9))]],
      ['Attributes', part(screen, 42, 1, 38, 6)],
      ['Skills', fields(part(screen, 52, 9, 20, 8))],
      ['Progress', fields(part(screen, 1, 9, 24, 9))],
      ['Background', fields(part(screen, 21, 1, 18, 7))],
    ]),
    ...(text ? ['', text] : []),
  ];
}

/** The second page: what each thing worn gives, a column of marks for each. */
function equipmentText(screen: AskScreen): Line[] {
  const pad = (row: Run[], width: number): Run[] => [
    ...row,
    { text: ' '.repeat(Math.max(0, width - runsText(row).length)) },
  ];
  const attributes = part(screen, 26, 1, 13, 6).map((row, i) => [
    ...pad(i > 0 ? screen.runs(1 + i, 42, 46) : [], 6),
    ...row,
  ]);
  // Four tables side by side: two and two fit a phone.
  const tables = [0, 1, 2, 3].map((n) => part(screen, n * 20, 7, 19, 16));
  const pair = (a: Run[][], b: Run[][]) =>
    a
      .map((row, y) => (b[y]!.length ? [...pad(row, 21), ...b[y]!] : row))
      .filter((row, y) => row.length || y === 0);
  return [
    [{ text: 'Attributes', color: screen.color(HEADING) }],
    ...attributes,
    '',
    ...pair(tables[0]!, tables[1]!),
    '',
    ...pair(tables[2]!, tables[3]!),
  ];
}

/** Who it is: "Dwarf Priest, Believer". */
function who(screen: AskScreen): string {
  const [race, trade, title] = [2, 3, 4].map((y) => runsText(fieldOf(screen.runs(y, 1, 21))?.value ?? []));
  return [`${race} ${trade}`.trim(), title].filter(Boolean).join(', ');
}

const nameOf = (ask: Ask, screen: AskScreen) =>
  ask.name ?? runsText(fieldOf(screen.runs(1, 1, 21))?.value ?? []);

/** The page itself, for any of the places it is shown in. */
const character = (ask: Ask, screen: AskScreen): GameSheet => ({
  id: `ask-${ask.id}`,
  title: nameOf(ask, screen) || 'Your character',
  ...(who(screen) ? { subtitle: who(screen) } : {}),
  text: characterText(screen),
  preformatted: true,
  select: 'none',
  cancel: 'Close',
  size: 'full',
});

/** The character sheet (ui-player.c do_cmd_change_name): two pages, 'h' turns them. */
export function characterSheet(ask: Ask, screen: AskScreen): GameSheet {
  if (screen.row(1).slice(26, 39) !== PLACES)
    return {
      ...character(ask, screen),
      actions: [
        keyAction('h', 'Resistances'),
        keyAction('c', 'Change name'),
        keyAction('f', 'Save to a file'),
      ],
    };
  return {
    ...character(ask, screen),
    title: 'Resistances and abilities',
    subtitle: 'The letters are the places in your equipment; @ is you.',
    text: equipmentText(screen),
    actions: [keyAction('h', 'Back to the character')],
  };
}

/** The steps of a new character that show the sheet (ui-birth.c waits for those itself). */
export function birthSheet(ask: Ask, screen: AskScreen): GameSheet | null {
  const top = screen.row(0).trim();
  const bottom = screen.row(23);
  // Being edited, where it is drawn (the question stays above it).
  if (/^Accept character history\?/.test(top) && (screen.cursorRow ?? 0) >= 19)
    return {
      id: 'birth-history-edit',
      title: 'Your history',
      input: {
        label: 'What you are, in a few sentences',
        value: history(screen),
        maxLength: HISTORY_LENGTH,
        submit: 'OK',
      },
      cancel: 'Back',
      size: 'question',
    };
  if (/^Accept character history\?/.test(top))
    return {
      id: 'birth-history',
      title: 'Accept character history?',
      text: [history(screen)],
      select: 'none',
      actions: [keyAction('n', 'Edit'), keyAction('y', 'Accept', { primary: true })],
      cancel: 'Back',
      size: 'question',
    };
  if (/'ESC' to step back, 'S' to start over/.test(bottom))
    return {
      ...character(ask, screen),
      id: 'birth-confirm',
      actions: [keyAction('S', 'Start over'), keyAction(KC.ENTER, 'Start playing', { primary: true })],
      cancel: 'Back',
    };
  // (The same dialog while the numbers change.)
  if (/\['r' to reroll/.test(bottom))
    return {
      ...character(ask, screen),
      id: 'birth-roll',
      title: 'Your character',
      actions: [
        ...(/'p' for previous roll/.test(bottom) ? [keyAction('p', 'Previous roll')] : []),
        keyAction('r', 'Reroll'),
        keyAction(KC.ENTER, 'Accept', { primary: true }),
      ],
      cancel: 'Back',
    };
  if (/^New character based on previous one/.test(top))
    return {
      ...character(ask, screen),
      id: 'birth-quickstart',
      actions: [
        keyAction('=', 'Options'),
        keyAction('c', 'Change name or history'),
        keyAction('n', 'Another character'),
        keyAction('y', 'Play this one', { primary: true }),
      ],
      // (Angband takes no other answer here.)
      cancel: null,
    };
  return null;
}

/** What a dead character is shown by (ui-death.c death_info): the sheet, then all they had. */
export function deathSheet(ask: Ask, screen: AskScreen): GameSheet | null {
  const top = screen.row(0).trim();
  if (/^Hit any key to see more information/.test(top))
    return { ...character(ask, screen), cancel: 'Continue' };
  const [, title, page] =
    /^(You are using|You are carrying|Your quiver holds|Your home contains)(?: \(page (\d+)\))?: -more-/.exec(
      top,
    ) ?? [];
  if (!title) return null;
  const items: GameSheetItem[] = [];
  for (let y = 1; y < 24; y++) {
    const [, start, key, rest] = /^(\s*)([a-z0-9])\) (.*)$/.exec(screen.row(y).trimEnd()) ?? [];
    if (!key) continue;
    const [, name, weight] = /^(.*?)(?:\s+([\d.]+ lb))?$/.exec(rest!)!;
    // "Light source  a Wooden Torch": where it is worn, in a column of its own.
    const place = title === 'You are using' ? name!.slice(0, 14).trim() : '';
    const detail = [place, weight].filter(Boolean).join(' · ');
    items.push({
      id: `${start!.length} ${y}`,
      key,
      label: (place ? name!.slice(14) : name!).replace(/^Slot \d+ : /, '').trim(),
      ...(detail ? { detail } : {}),
    });
  }
  return {
    id: `ask-${ask.id}`,
    title,
    ...(page ? { subtitle: `Page ${page}` } : {}),
    ...(items.length ? { items } : { text: ['Nothing.'] }),
    select: 'none',
    cancel: 'Continue',
    size: 'full',
  };
}

// ---------------------------------------------------------------------------

/** "a    Aim a wand                      A    Activate an object": a key and what it does, once or twice in a line. */
const KEYED = /^\s*\S{1,2} {2,}\S/;

/** The lines of a table of keys, its left column and then its right one. */
function keyed(lines: readonly string[]): { key: string; label: string }[] {
  // Where the right column starts: after a gap, at the same place in most lines.
  const starts = new Map<number, number>();
  for (const line of lines)
    for (const gap of line.matchAll(/ {2,}(?=\S{1,2} {2,}\S)/g)) {
      const at = gap.index + gap[0].length;
      if (at > 20) starts.set(at, (starts.get(at) ?? 0) + 1);
    }
  const [column = Infinity] = [...starts].sort((a, b) => b[1] - a[1])[0] ?? [];
  const halves = lines.map((line) => {
    const at = [column, column + 1, column - 1].find(
      (x) => /^ {2}$/.test(line.slice(x - 2, x)) && /\S/.test(line[x] ?? ''),
    );
    return at === undefined ? [line] : [line.slice(0, at), line.slice(at)];
  });
  return [0, 1].flatMap((side) =>
    halves.flatMap((half) => {
      const [, key, label] = /^\s*(\S{1,2}) {2,}(.*\S)\s*$/.exec(half[side] ?? '') ?? [];
      // ("-": the key does nothing.)
      return key && label !== '-' ? [{ key, label: label!.replace(/^- (?=\()/, '') }] : [];
    }),
  );
}

/** The help (ui-help.c show_file): the contents, or one of its files, whole. */
export function helpSheet(ask: Ask): GameSheet {
  const lines = (ask.text ?? [])
    .map(([, text]) => text)
    .join('')
    .split('\n')
    .map((line) => line.trimEnd());
  const blocks: string[][] = [[]];
  for (const line of lines) {
    if (line) blocks.at(-1)!.push(line);
    else if (blocks.at(-1)!.length) blocks.push([]);
  }
  const letters = ask.options ?? '';
  const text: string[] = [];
  const items: GameSheetItem[] = [];
  let title = 'Help';
  let group: string | undefined;
  for (const block of blocks.filter((rows) => rows.length)) {
    // A heading is underlined; the first is the file's.
    if (/^[-=]{4,}$/.test(block[1] ?? '')) {
      if (block[1]!.startsWith('=')) title = block[0]!.trim();
      else group = block[0]!.trim();
      block.splice(0, 2);
      if (!block.length) continue;
    }
    // The keys of Angband's own pager: here the whole file is on show.
    if (/^Browser\/help commands:/.test(block[0]!)) continue;
    const files = block.map((line) => /^\s*\((\w)\) (.+)$/.exec(line));
    if (letters && files.every((file) => file && letters.includes(file[1]!)))
      for (const file of files) items.push({ id: file![1]!, key: file![1], label: file![2]! });
    else if (block.every((line) => KEYED.test(line)))
      for (const { key, label } of keyed(block))
        items.push({ id: `${items.length}`, key, label, ...(group ? { group } : {}) });
    else text.push(paragraph(block));
  }
  return {
    id: `ask-${ask.id}`,
    title,
    text,
    items,
    select: letters ? 'one' : 'none',
    ...(letters ? {} : { actions: [keyAction(KC.ESCAPE, 'Contents')] }),
    cancel: 'Close',
    size: 'full',
  };
}

/** Out of the help altogether: a file's Escape goes back to the contents, '?' does not. */
export const leaveHelp = (ask: Ask): number => (ask.options ? KC.ESCAPE : '?'.charCodeAt(0));
