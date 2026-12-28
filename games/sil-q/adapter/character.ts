// SPDX-License-Identifier: GPL-2.0-only
/**
 * Sil's character sheet as a native dialog. Sil draws it in three columns of
 * numbers for 80 characters (files.c display_player), and shows it in four
 * places: the sheet itself, the history and the body of a new character, and
 * the first page about a dead one. Here the columns stand one under another,
 * in text large enough for a phone; every number is Sil's own.
 */
import type { GameSheet, GameSheetAction, TextRun } from '@rogue-archive/game-api';
import { fieldLines, fieldOf, paragraph, runsText, type Run } from '@rogue-archive/term-view';
import type { Ask, AskScreen } from './ask.ts';
import { keyAction } from './sheet-key.ts';

/** How wide the lines are: the widest of the tables (a skill and what it is made of). */
const WIDTH = 31;
/** The colour of the headings (TERM_L_UMBER: nothing on the sheet has it). */
const HEADING = 15;

/** A part of the screen, row by row. */
const part = (screen: AskScreen, x: number, y: number, width: number, height: number): Run[][] =>
  Array.from({ length: height }, (_, i) => screen.runs(y + i, x, x + width));

/** A table keeps its columns; its empty rows go. */
const table = (rows: Run[][]): Run[][] => rows.filter((row) => row.length);

/** The three columns of the lower half, and who the character is above them. */
const left = (screen: AskScreen) => part(screen, 1, 7, 20, 8).map(fieldOf);
const middle = (screen: AskScreen) => part(screen, 22, 7, 17, 8).map(fieldOf);
const body = (screen: AskScreen) => part(screen, 22, 2, 14, 3).map(fieldOf);
const history = (screen: AskScreen) =>
  paragraph(Array.from({ length: 5 }, (_, i) => runsText(screen.runs(16 + i, 0, 74))));

/** "Noldor · Feanor". */
function kin(screen: AskScreen): string {
  return part(screen, 1, 3, 20, 2)
    .map((row) => runsText(fieldOf(row)?.value ?? []))
    .filter(Boolean)
    .join(' · ');
}

function characterText(screen: AskScreen): (string | TextRun[])[] {
  const sections: [string, Run[][]][] = [
    ['Combat', fieldLines(middle(screen).filter(Boolean), WIDTH)],
    ['Attributes', table(part(screen, 41, 2, 38, 4))],
    ['Skills', table(part(screen, 41, 7, 38, 8))],
    ['Progress', fieldLines(left(screen), WIDTH)],
    ['Background', fieldLines(body(screen), WIDTH)],
  ];
  const text = history(screen);
  return [
    ...sections.flatMap(([heading, lines], i) =>
      lines.length
        ? [...(i > 0 ? [''] : []), [{ text: heading, color: screen.color(HEADING) }], ...lines]
        : [],
    ),
    ...(text ? ['', text] : []),
  ];
}

/** The sheet (cmd4.c do_cmd_character_sheet), or the first page about a dead character (files.c show_info). */
export function characterSheet(ask: Ask, screen: AskScreen): GameSheet {
  const dead = ask.func === 'show_info';
  const name = ask.name ?? runsText(fieldOf(screen.runs(2, 1, 21))?.value ?? []);
  const who = kin(screen);
  const actions: GameSheetAction[] = dead
    ? [keyAction(32, 'Next page', { primary: true })]
    : [
        keyAction('i', 'Raise skills', screen.raise ? { primary: true } : {}),
        keyAction('a', 'Abilities'),
        keyAction('n', 'Notes'),
        keyAction('c', 'Change name'),
        keyAction('s', 'Save to a file'),
      ];
  return {
    id: `ask-${ask.id}`,
    title: name || 'Character',
    ...(who ? { subtitle: who } : {}),
    text: characterText(screen),
    preformatted: true,
    select: 'none',
    actions,
    cancel: 'Close',
    size: 'full',
  };
}

/** What a dead character wore and carried, after the sheet: "You are using:" and its rows. */
export function belongingsSheet(ask: Ask, screen: AskScreen): GameSheet | null {
  const title = /^You are (?:using|carrying)(?=:)/.exec(screen.row(0))?.[0];
  if (!title) return null;
  const items = Array.from({ length: 23 }, (_, y) => screen.row(y + 1)).flatMap((row, y) => {
    const [, key, rest] = /^\s*([a-z])\) (.*)$/.exec(row) ?? [];
    if (!key) return [];
    // "Wielding  : a Longsword ...    3.0 lb"
    const [, name, weight] = /^(.*?)(?:\s+([\d.]+ lbs?))?\s*$/.exec(rest!)!;
    const [, place, item] = /^(\S[^:]*?)\s*: (.*)$/.exec(name!) ?? [];
    const detail = [place, weight].filter(Boolean).join(' · ');
    return [{ id: String(y), key, label: (item ?? name!).trim(), ...(detail ? { detail } : {}) }];
  });
  const armour = Array.from({ length: 23 }, (_, y) => /armour: +([\d.]+ lb)/.exec(screen.row(y + 1))?.[1]);
  const weight = armour.find(Boolean);
  return {
    id: `ask-${ask.id}-${title}`,
    title,
    ...(weight ? { subtitle: `Armour ${weight}` } : {}),
    ...(items.length ? { items } : { text: ['Nothing.'] }),
    select: 'none',
    actions: [keyAction(32, 'Next page', { primary: true })],
    cancel: 'Close',
    size: 'full',
  };
}

/** The history and the body Sil makes up for a new character (birth.c get_history, get_ahw). */
export function birthSheet(ask: Ask, screen: AskScreen): GameSheet {
  const past = ask.func === 'get_history';
  return {
    id: `ask-${ask.id}`,
    title: past ? 'Your history' : 'Your age, height and weight',
    text: past ? [history(screen)] : fieldLines(body(screen), WIDTH - 9),
    ...(past ? {} : { preformatted: true }),
    select: 'none',
    actions: [
      keyAction('m', past ? 'Write your own' : 'Choose your own'),
      keyAction(32, 'Reroll'),
      keyAction(13, 'Accept', { primary: true }),
    ],
    cancel: 'Start over',
    size: 'question',
  };
}
