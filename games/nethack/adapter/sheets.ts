// SPDX-License-Identifier: NGPL
/**
 * NetHack's menus, questions, typed answers and texts as native dialogs
 * (GameSheet): built from what the window port was given (whole lists, the
 * question's own answers, the whole text), and the player's answer turned
 * back into the window port's. The game decides everything; this only shows
 * it and passes the choice on.
 *
 * Directions, map positions and --More-- stay on the map.
 */
import type { GameSheet, GameSheetAction, GameSheetAnswer, GameSheetItem } from '@rogue-archive/game-api';
import type { MenuItemView, NhAnswer, NhFrame } from './windowport.ts';

/** What a sheet is made from. */
export type SheetSource = Pick<
  NhFrame,
  'context' | 'dialog' | 'ask' | 'line' | 'list' | 'text' | 'commands' | 'messages' | 'prompt'
>;

export interface SheetOptions {
  /** The game is over: its questions, lists and the tombstone (end.c). */
  ending?: boolean;
  /** Strategy shortcuts (Elbereth suggested when engraving). */
  shortcuts?: boolean;
}

const PICK_NONE = 0;
const PICK_ONE = 1;

/** One of a question's answers. */
export interface Choice {
  char: string;
  label: string;
  /** What Enter gives (the game's own default). */
  default: boolean;
  /** What Escape gives. */
  escape: boolean;
}

const YN_LABELS: Record<string, string> = { y: 'Yes', n: 'No', q: 'Cancel' };
/** "... [ynaq]": about one thing after another. */
const EACH_LABELS: Record<string, string> = { y: 'Yes', n: 'No', a: 'Yes to all', q: 'Stop' };
/** The end-of-game questions ("Do you want to see your attributes? [ynq]"): `q` skips the rest. */
const ENDING_LABELS: Record<string, string> = {
  y: 'Yes',
  n: 'No',
  a: 'Yes, by kind',
  q: 'Skip to the end',
};
/** "Shall I pick a character for you? [ynaq]": what each answer does there. */
const PICK_LABELS: Record<string, string> = {
  y: 'Pick for me',
  n: 'Let me choose',
  a: 'Pick, no questions',
  q: 'Quit',
};
/** Opening a container without its menu ("Do what with your bag? [:oibrsq]"). */
const LOOT_LABELS: Record<string, string> = {
  ':': 'Look inside',
  o: 'Take out',
  i: 'Put in',
  b: 'Take out, then put in',
  r: 'Put in, then take out',
  s: 'Stash one thing',
  n: 'Next container',
  q: 'Cancel',
};
const BILL_LABELS: Record<string, string> = {
  y: 'One by one',
  n: 'Pay it all',
  m: 'Choose from a menu',
  q: 'Cancel',
};

/** Labels a question writes itself: "Hide [h] or spin a web [s]?". */
function writtenLabels(query: string): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const [, words, char] of query.matchAll(/([A-Za-z][A-Za-z' ]*?) \[(\S)\]/g)) {
    const label = words!.replace(/^or /, '').trim();
    labels[char!] = label.charAt(0).toUpperCase() + label.slice(1);
  }
  return labels;
}

/** A question's answers with their labels, the game's default and its Escape. */
export function choicesFor(ask: NonNullable<NhFrame['ask']>, ending = false): Choice[] {
  const chars = [...new Set([...ask.choices].filter((char) => char > ' ' && char !== '#'))];
  const written = writtenLabels(ask.query);
  const labels: Record<string, string> = /^Shall I pick/.test(ask.query)
    ? PICK_LABELS
    : ending
      ? ENDING_LABELS
      : ask.choices === 'rl'
        ? { r: 'Right', l: 'Left' }
        : /^Do what with /.test(ask.query)
          ? LOOT_LABELS
          : /^Itemized billing/.test(ask.query)
            ? BILL_LABELS
            : chars.includes('a')
              ? EACH_LABELS
              : YN_LABELS;
  const escape = chars.includes('q') ? 'q' : chars.includes('n') ? 'n' : ask.default;
  return chars.map((char) => ({
    char,
    label: written[char] ?? labels[char] ?? char,
    default: char === ask.default,
    escape: char === escape,
  }));
}

/** "Really ...?", "Are you sure ...?": yes is the drastic answer. */
const SEVERE = /^(Really|Are you sure|Beware)/;

/**
 * The answer to highlight: what Enter gives, or the first where Enter only
 * backs out. None when the game's own default is No: it asks to be careful.
 */
export function leadChoice(ask: NonNullable<NhFrame['ask']>, choices: readonly Choice[]): Choice | undefined {
  if (ask.default === 'n' || SEVERE.test(ask.query)) return undefined;
  return (
    choices.find((choice) => choice.default && !choice.escape) ?? choices.find((choice) => !choice.escape)
  );
}

/** The question without its list of answers ("Really attack? [yn] (n)"). */
export function questionText(query: string): string {
  return query
    .replace(/\s*\[(yn[a-z#]*|[^\]]* or [^\]]*|yes\|n[^\]]*)\]\s*(\([^)]*\))?\s*$/, '')
    .replace(/ \[\S\]/g, '')
    .trim();
}

/** A table's heading ("Name  Level Category  Fail Retention"), as column names. */
const fields = (text: string): string[] =>
  text
    .trim()
    .split(/\t+| {2,}/)
    .map((field) => field.trim())
    .filter(Boolean);

/**
 * A menu line as a label and a quieter detail. Lines of a table ("force bolt
 * 1  attack  0%  100%") name their columns when the heading above has as many.
 */
export function labelled(text: string, columns: readonly string[] = []): { label: string; detail?: string } {
  const parts = fields(text);
  if (parts.length < 2) return { label: text.trim() };
  const [label, ...rest] = parts;
  // An option that is on or off ("autopickup   [X]").
  const state = /^\[(.)\]$/.exec(rest.join(' '))?.[1];
  if (state === 'X' || state === ' ') return { label: label!, detail: state === 'X' ? 'On' : 'Off' };
  const names = columns.length === parts.length ? columns.slice(1) : null;
  return { label: label!, detail: rest.map((part, i) => (names ? `${names[i]} ${part}` : part)).join(' · ') };
}

/** The object classes that head an inventory list. */
const CLASS_HEADING =
  /^(Amulets|Weapons|Armor|Rings|Coins|Comestibles|Scrolls|Spellbooks|Potions|Tools|Wands|Gems|Boulders|Iron balls|Chains|Venoms)/;

function menuTitle(list: NonNullable<NhFrame['list']>): { title: string; rest: MenuItemView[] } {
  // ("Is this ok? [ynq]": the keys are the menu's own rows.)
  const title = list.title
    .replace(/\s*\[[a-z]{2,5}\]\s*$/, '')
    .replace(/:\s*$/, '')
    .trim();
  if (title) return { title, rest: list.items };
  const [first, second] = list.items;
  // The menu's first line is its title when more headings (or a blank line) follow it.
  if (first?.heading && !CLASS_HEADING.test(first.text) && (!second || second.heading) && first.text.trim())
    return { title: first.text.trim().replace(/:$/, ''), rest: list.items.slice(1) };
  if (list.items.some((item) => item.title && CLASS_HEADING.test(item.text)))
    return { title: 'Inventory', rest: list.items };
  return { title: 'NetHack', rest: list.items };
}

/** The confirming button of a choose-many menu: the verb of its title ("Pick up what?"). */
export function confirmLabel(title: string): string {
  const what = /^(.+?) (?:what|which)\b.*\?$/i.exec(title.trim());
  if (what) return what[1]!;
  const verb = /^What (?:do you want to|would you like to) (.+?)\?/i.exec(title.trim());
  if (verb) return verb[1]!.charAt(0).toUpperCase() + verb[1]!.slice(1);
  if (/^Put in/i.test(title)) return 'Put in';
  if (/^Take out/i.test(title)) return 'Take out';
  return 'Done';
}

const RANDOM = '*'.charCodeAt(0);

const keyName = (key: number): string | undefined =>
  key > 32 && key < 127 ? String.fromCharCode(key) : undefined;

function menuSheet(source: SheetSource, options: SheetOptions): GameSheet {
  const list = source.list!;
  const { title, rest } = menuTitle(list);
  const id = `menu-${source.dialog}`;
  const reading = list.how === PICK_NONE || rest.every((item) => item.heading);
  const browsing = reading || /^(Inventory|Options|Select one item)$/.test(title);
  const cancel = options.ending ? 'Continue' : browsing ? 'Close' : 'Cancel';
  if (reading && !rest.some((item) => item.title)) {
    return { id, title, ...textBody(rest.map((item) => item.text)), cancel };
  }
  const many = !reading && list.how !== PICK_ONE;
  let group: string | undefined;
  let columns: string[] = [];
  const items: GameSheetItem[] = [];
  const says: string[] = [];
  for (const item of rest) {
    if (item.heading && item.title) {
      columns = fields(item.text);
      group = columns.length > 2 ? columns[0] : item.text.trim() || undefined;
      continue;
    }
    if (item.heading && !item.text.trim()) continue;
    // (Above the choices: "Valkyrie <race> <gender> <alignment>", what is chosen so far.)
    if (item.heading && !reading && !items.length) {
      says.push(item.text.trim());
      continue;
    }
    items.push({
      id: String(item.index),
      key: keyName(item.key),
      ...labelled(item.text, columns),
      group,
      ...(many && !item.heading
        ? {
            selected: item.selected,
            ...(item.max > 1
              ? { max: item.max, count: !item.selected ? 0 : item.count < 0 ? item.max : item.count }
              : {}),
          }
        : // (Not "Random", the default of the creation menus: the list would open at its end.)
          list.how === PICK_ONE && item.selected && item.key !== RANDOM
          ? { current: true }
          : {}),
      // (A line to read among the choices.)
      ...(item.heading && !reading ? { disabled: '' } : {}),
    });
  }
  const text = says.length ? { text: says } : {};
  if (!many) return { id, title, ...text, items, select: reading ? 'none' : 'one', cancel };
  const marked = rest.some((item) => item.selected);
  const actions: GameSheetAction[] = [
    { id: 'all', label: 'All', key: '.' },
    ...(marked ? [{ id: 'none', label: 'None', key: '-' }] : []),
    { id: 'accept', label: confirmLabel(title), key: 'Enter', primary: true },
  ];
  return { id, title, ...text, items, select: 'many', actions, cancel };
}

/**
 * Text to read. Paragraphs written for 80 columns flow to the screen's width;
 * anything whose spacing matters (tables, the tombstone, key lists) is kept.
 */
export function textBody(lines: readonly string[]): { text: string[]; preformatted?: boolean } {
  const blocks: string[][] = [[]];
  for (const line of lines.map((l) => l.trimEnd()))
    if (line) blocks.at(-1)!.push(line);
    else if (blocks.at(-1)!.length) blocks.push([]);
  const full = blocks.filter((block) => block.length > 0);
  const spaced = (line: string) => /\S {3,}\S/.test(line) || line.includes('\t');
  const indentOf = (line: string) => line.length - line.trimStart().length;
  // (Verse and lists have short lines; prose fills them, up to the last.)
  const flows = (block: string[]) => {
    if (block.some(spaced)) return false;
    if (block.length === 1) return indentOf(block[0]!) < 4;
    const lengths = block.slice(0, -1).map((line) => line.length);
    return (
      Math.min(...lengths) >= 44 &&
      lengths.reduce((sum, length) => sum + length, 0) / lengths.length >= 50 &&
      block.slice(1).every((line) => indentOf(line) === indentOf(block[1]!)) &&
      indentOf(block[0]!) <= Math.max(indentOf(block[1]!), 3)
    );
  };
  if (full.length > 0 && full.every(flows))
    return { text: full.map((block) => block.map((line) => line.trim()).join(' ')) };
  while (lines.length > 0 && !lines[0]!.trim()) lines = lines.slice(1);
  while (lines.length > 0 && !lines.at(-1)!.trim()) lines = lines.slice(0, -1);
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length), 80);
  return { text: lines.map((line) => line.slice(indent).trimEnd()), preformatted: true };
}

function textSheet(source: SheetSource, options: SheetOptions): GameSheet {
  let { title, lines } = source.text!;
  title = title.trim();
  // A window whose first line is its title ("Things that are here:").
  const first = lines.findIndex((line) => line.trim());
  if (!title && first >= 0) {
    const line = lines[first]!.trim();
    const next = lines[first + 1];
    if (
      line.length < 60 &&
      // (Not the first row of a table: "y k u   7 8 9   Move commands:".)
      line.split(/ {3,}/).length < 3 &&
      (/:$/.test(line) || next?.trim() === '') &&
      lines.slice(first + 1).some((l) => l.trim())
    ) {
      title = line.replace(/:$/, '');
      lines = lines.slice(first + 1);
    }
  }
  const body = textBody(lines);
  return {
    id: `text-${source.dialog}`,
    title: title || 'NetHack',
    ...body,
    size: lines.length > 14 ? 'full' : 'list',
    cancel: options.ending ? 'Continue' : 'Close',
  };
}

function questionSheet(source: SheetSource, options: SheetOptions): GameSheet {
  const ask = source.ask!;
  const id = `question-${source.dialog}`;
  const title = questionText(ask.query);
  const text = source.messages.length > 0 ? [...source.messages] : undefined;
  if (source.line)
    return {
      id,
      title,
      text,
      input: { label: source.line.query, value: source.line.text, numeric: true, maxLength: 8 },
      cancel: 'Back',
      size: 'question',
    };
  const choices = choicesFor(ask, options.ending);
  const escape = choices.find((choice) => choice.escape && choice.char !== 'y');
  const lead = leadChoice(ask, choices);
  const actions: GameSheetAction[] = choices
    .filter((choice) => choice !== escape)
    .map((choice) => ({
      id: choice.char,
      label: choice.label,
      key: choice.char,
      ...(choice === lead ? { primary: true } : {}),
      ...(choice.char === 'y' && SEVERE.test(ask.query) ? { destructive: true } : {}),
    }));
  if (ask.choices.includes('#')) actions.push({ id: '#', label: 'How many…', key: '#' });
  return {
    id,
    title,
    text,
    actions,
    cancel: escape?.label ?? 'Cancel',
    size: 'question',
  };
}

/** Typed answers offered with the question ("[yes|no]": NetHack's own words). */
function suggestionsFor(query: string, options: SheetOptions): string[] {
  const written = /\[(yes)\|(no?)[^\]]*\]/.exec(query);
  if (written) return ['yes', written[2] === 'no' ? 'no' : 'n'];
  if (
    options.shortcuts &&
    /^(?:Do you want to )?.*\b(write|engrave|burn|melt|scribble)\b.*\bhere\?/i.test(query)
  )
    return ['Elbereth'];
  return [];
}

function lineSheet(source: SheetSource, options: SheetOptions): GameSheet {
  const { query, text } = source.line!;
  const suggestions = suggestionsFor(query, options);
  const tune = /\[5 notes, A-G\]/.test(query);
  return {
    id: `line-${source.dialog}`,
    title: questionText(query) || 'NetHack',
    text: source.messages.length > 0 ? [...source.messages] : undefined,
    input: {
      label: suggestions[0] === 'yes' ? 'Type the whole word yes to go on' : 'Your answer',
      value: text,
      ...(tune ? { maxLength: 5 } : {}),
      ...(suggestions.length > 0 ? { suggestions } : {}),
    },
    cancel: 'Cancel',
    size: 'question',
  };
}

/** Any one character ("What do you look for?", "Adjust letter to what [a-zA-Z]?"). */
function keySheet(source: SheetSource): GameSheet {
  return {
    id: `key-${source.dialog}`,
    title: source.ask!.query.trim() || 'NetHack',
    text: source.messages.length > 0 ? [...source.messages] : undefined,
    input: { label: 'One character', maxLength: 1 },
    cancel: 'Cancel',
    size: 'question',
  };
}

function commandSheet(source: SheetSource): GameSheet {
  const typed = (source.line?.text ?? '').toLowerCase();
  // ("#" itself is among them: this list is what it opens.)
  const commands = source.commands!.filter(
    (command) => command.name !== '#' && command.name.startsWith(typed),
  );
  return {
    id: `commands-${source.dialog}`,
    title: 'Extended commands',
    subtitle: typed ? `#${typed}` : undefined,
    text: commands.length === 0 ? [`No command begins with ${typed}.`] : undefined,
    items: commands.map((command) => ({
      id: command.name,
      key: command.key.startsWith('#') ? undefined : command.key,
      label: `#${command.name}`,
      detail: command.description,
    })),
    select: 'one',
    cancel: 'Cancel',
  };
}

/** The dialog for what NetHack is showing or asking, or null when it stays on the map. */
export function sheetFor(source: SheetSource, options: SheetOptions = {}): GameSheet | null {
  switch (source.context) {
    case 'menu':
      return source.list ? menuSheet(source, options) : null;
    case 'text':
      return source.text ? textSheet(source, options) : null;
    case 'yn':
      return source.ask ? questionSheet(source, options) : null;
    case 'key':
      return source.ask ? keySheet(source) : null;
    case 'getlin':
      return source.line ? lineSheet(source, options) : null;
    case 'extcmd':
      return source.commands ? commandSheet(source) : null;
    default:
      return null;
  }
}

const ESC = 27;

/** The window port's answer for the player's, or null when it isn't one for what is on show. */
export function answerFor(source: SheetSource, answer: GameSheetAnswer): NhAnswer | null {
  const { dialog, context } = source;
  if (answer.type === 'cancel') return { dialog, key: ESC };
  if (answer.type === 'text')
    return context === 'getlin' || context === 'key' || context === 'yn'
      ? { dialog, line: answer.text }
      : null;
  if (answer.type === 'action') {
    if (context === 'yn') return { dialog, key: answer.id.charCodeAt(0) };
    if (context !== 'menu') return null;
    if (answer.id === 'accept') return { dialog, key: 13 };
    if (answer.id === 'all' || answer.id === 'none') return { dialog, mark: answer.id };
    return null;
  }
  if (context === 'extcmd') return { dialog, line: answer.id };
  if (context !== 'menu' || !source.list) return null;
  const item = source.list.items[Number(answer.id)];
  if (!item || item.heading) return null;
  return { dialog, item: item.index, ...(answer.count === undefined ? {} : { count: answer.count }) };
}
