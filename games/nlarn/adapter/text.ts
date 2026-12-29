// SPDX-License-Identifier: GPL-3.0-or-later
/** The game's texts, written for a terminal, for a page. */

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const count = (many: number, one: string): string => `${many} ${one}${many === 1 ? '' : 's'}`;

/** "a) Strong character", "w)ithdraw", "(d)rop", "go u)p" and "(,) get": without the marks around the key. */
export function plain(label: string): string {
  const text = label.trim();
  const listed = /^\(?\S\)\s+(.*)$/.exec(text);
  return capital(listed ? listed[1]! : text.replace(/\(?(\S)\)/, '$1'));
}

/** The game breaks its texts itself where it wants to; the page has space between paragraphs. */
export const paragraphs = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** Columns, figures or rows of numbers: the places of the characters matter. */
export const isTable = (text: string): boolean =>
  text.split('\n').filter((line) => /\S {2,}\S|^ {3,}\S/.test(line)).length > 1;

/**
 * The story of the dead has a drawing of the level in it, 67 characters wide.
 * A phone has no room for it, and a map cannot be wrapped.
 */
export function withoutLevel(lines: readonly string[]): string[] {
  const from = lines.findIndex((line) => /^-- The current level -/.test(line));
  if (from < 0) return [...lines];
  const next = lines.slice(from + 1).findIndex((line) => /^-- /.test(line));
  return [
    ...lines.slice(0, from + 1),
    '',
    'It is drawn in the memorial file.',
    '',
    ...(next < 0 ? [] : lines.slice(from + 1 + next)),
  ];
}

/** "an uncursed potion of healing": what a button has room for. */
export function shortName(text: string): string {
  const bare = text
    .replace(/\s*\(noted\)$/, '')
    .replace(/^(?:an?|the|\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen) /, '')
    .replace(/^(?:blessed|uncursed|cursed) /, '')
    .replace(/ [+-]\d+$/, '');
  const known = /^(?:potions?|scrolls?|books?) of (.*)$/.exec(bare)?.[1];
  return capital(known ?? bare);
}

/** Mobuls, as the game counts what is left: only whole ones that are not over yet. */
export const mobuls = (turns: number, mobul: number): number => Math.max(0, Math.floor(turns / mobul));
