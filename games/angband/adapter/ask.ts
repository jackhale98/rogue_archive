// SPDX-License-Identifier: GPL-2.0-only
/**
 * Angband's own menus, questions and texts as the shell's sheets.
 *
 * port/ask.c describes what the game waits on from the game's own structures
 * (its menus with every row, a prompt's legal answers, a text block). Here
 * that becomes a GameSheet, and the player's answer becomes the keys (or the
 * menu row) the game expects. Only presentation is decided here: what can be
 * chosen comes from the game.
 */
import type { GameSheet, GameSheetAnswer, GameSheetItem, TextRun } from '@rogue-archive/game-api';
import type { Run } from '@rogue-archive/term-view';
import { KC, clickEvent, keyEvent, pickEvent, promptKeys, spokenChoices, textToAngband } from './input.ts';
import { HISTORY_LENGTH, birthSheet, characterSheet, deathSheet, helpSheet, leaveHelp } from './pages.ts';
import { KEY, keyAction } from './sheet-key.ts';

/** A column of a drawn row: where it starts, its colour, its text. */
export type AskColumn = [x: number, color: number, text: string];

export interface AskRow {
  /** Position in the menu (pickEvent). */
  i: number;
  key?: string;
  /** Can't be chosen now. */
  off?: 1;
  cols: AskColumn[];
  /** What the menu says about the row when the cursor is on it. */
  about?: string;
}

/** What the game asks (port/ask.c ask_json). */
export interface Ask {
  kind:
    | 'menu'
    | 'text'
    | 'string'
    | 'quantity'
    | 'name'
    | 'check'
    | 'char'
    | 'key'
    | 'direction'
    | 'aim'
    | 'accept'
    /** Looking or targeting, the cursor on a square. */
    | 'look'
    /** A page that any key closes. */
    | 'any'
    /** The character sheet, and the help. */
    | 'character'
    | 'help'
    /** A wait the game does not describe, within a known screen (`scope`). */
    | 'other';
  /** New for each question. */
  id: number;
  /** How many questions are open, this one included. */
  depth: number;
  /** The screen it belongs to. */
  scope?: 'birth' | 'store' | 'item' | 'death';
  prompt?: string;
  /** The character's name, on their sheet. */
  name?: string;
  // Menus.
  title?: string;
  header?: string;
  /** Keys the menu takes besides its rows'. */
  keys?: string;
  /** Keys that leave the menu for another list. */
  switch?: string;
  cursor?: number;
  x?: number;
  y?: number;
  rows?: AskRow[];
  /** A shop's name ("General Store", "Home"), keeper and the most it pays. */
  store?: string;
  owner?: string;
  purse?: number;
  /** A question's letters ("yrn"), or those of the help's contents. */
  options?: string;
  /** For a question answered with one key: the monsters in view by letter. */
  symbols?: [symbol: string, name: string][];
  /** Typed answers: what is there now, and the longest allowed (a quantity's: the most). */
  value?: string;
  max?: number;
  /** A text, as runs of one colour. */
  text?: [color: number, text: string][];
}

export function parseAsk(json: string): Ask | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Ask;
  } catch {
    return null;
  }
}

/** What the sheet needs besides the question: the screen it is drawn on. */
export interface AskScreen {
  /** Text of a screen row. */
  row(y: number): string;
  /** The same in its colours, or a part of it (columns `from` up to `to`). */
  runs(y: number, from?: number, to?: number): Run[];
  /** CSS colour of an Angband colour index. */
  color(index: number): string;
  gold: number;
  /** Something is open over the map (or there is no map): a question alone needs its own sheet. */
  covered: boolean;
  /** The row with the cursor. */
  cursorRow?: number;
}

/** An action that types an answer and sends it. */
const TEXT = 'text:';

const capital = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/** "Drop which item? " → "Drop which item?"; "Item for command: " → "Item for command". */
const question = (text: string) =>
  text
    .replace(/\s*\((?:'\?' to toggle description|Enter to select|Esc to cancel|ESC to cancel)[^)]*\)/gi, '')
    .replace(/[:\s]+$/, '')
    .trim();

/**
 * The title of a menu the game opens on the prompt line: "(Enter to select,
 * ESC) Command for a Dagger:" → "A Dagger", "(Enter to select command, ESC to
 * cancel) You see a kobold:" → "You see a kobold".
 */
export function menuTitle(top: string): string {
  const text = question(top.replace(/^\s*\([^)]*\bESC\b[^)]*\)\s*/, '').replace(/\s{2,}.*$/, ''));
  const subject = /^Command for (.+)$/.exec(text);
  if (subject) return capital(subject[1]!);
  return text === 'Command' ? 'What to do' : capital(text);
}

/** Columns of a header line ("Name   Lv Mana Fail Info"): each word and where it stands. */
function headings(header: string, x: number): { text: string; from: number; to: number }[] {
  return [...header.matchAll(/\S+(?: \S+)*?(?=\s|$)/g)].map((match) => ({
    text: match[0],
    from: x + match.index,
    to: x + match.index + match[0].length,
  }));
}

/** The words of a row's columns with where they stand (columns can hold several numbers). */
function words(cols: readonly AskColumn[]): { text: string; from: number; to: number }[] {
  return cols.flatMap(([x, , text]) =>
    [...text.matchAll(/\S+/g)].map((match) => ({
      text: match[0],
      from: x + match.index,
      to: x + match.index + match[0].length,
    })),
  );
}

/** A spell's row under "Name  Lv Mana Fail Info": level, mana, fail rate, and what the game adds. */
function spellDetail(
  cols: readonly AskColumn[],
  header: string,
  x: number,
): { label: string; detail: string } {
  const heads = headings(header, x);
  const level = heads.find((head) => head.text === 'Lv');
  const all = words(cols);
  const label = all.filter((word) => level && word.to < level.from - 1).map((word) => word.text);
  const rest = all.slice(label.length);
  const [lv, mana, fail, ...info] = rest.map((word) => word.text);
  if (!lv || !mana || !fail) return { label: all.map((word) => word.text).join(' '), detail: '' };
  return {
    label: label.join(' '),
    detail: [`level ${lv}`, `${mana} mana`, `${fail} fail`, info.join(' ')].filter(Boolean).join(' · '),
  };
}

const isSpells = (header?: string) => !!header && /\bLv\b.*\bMana\b.*\bFail\b/.test(header);

/** Character creation's help for a race or a class, in a line: what differs from plain. */
export function birthDetail(about: string): string {
  const parts: string[] = [];
  const stats = [...about.matchAll(/\b(Str|Int|Wis|Dex|Con):\s*([+-]\d+)/g)]
    .filter((match) => Number(match[2]) !== 0)
    .map((match) => `${match[1]} ${match[2]}`);
  parts.push(stats.length ? stats.join(', ') : 'no change to stats');
  const die = /Hit die:\s*(\d+)/.exec(about)?.[1];
  if (die) parts.push(`hit die ${die}`);
  const exp = /XP mod:\s*(\d+)%/.exec(about)?.[1];
  if (exp && exp !== '100') parts.push(`needs ${exp}% experience`);
  const sight = /Infravision:\s*(\d+) ft/.exec(about)?.[1];
  if (sight && sight !== '0') parts.push(`infravision ${sight} ft`);
  // After the numbers: what it can do ("Hold Life", "Learns arcane magic").
  const abilities = about
    .split('\n')
    .filter((line) => !/:\s*[+-]?\d/.test(line))
    .map((line) => line.trim());
  return [parts.join(' · '), abilities.join(', ')].filter(Boolean).join('\n');
}

/** An item's further columns: its price (selling), its weight, a fail rate. */
function itemDetail(cols: readonly AskColumn[]): string {
  return cols
    .map(([, , text]) => text.replace(/^(\d+) au$/, '$1 gold').trim())
    .filter(Boolean)
    .join(' · ');
}

/** A row's first column and the rest, split also where the colour changes ("On back (nothing)"). */
function plainRow(cols: readonly AskColumn[]): { label: string; detail: string } {
  const [first, ...rest] = cols;
  if (!first) return { label: '', detail: '' };
  return {
    // "^Center Map": the caret stands for Ctrl with the key.
    label: first[2].trim().replace(/^\^(?=[A-Z])/, ''),
    // Options read "Description : yes  (option_name)".
    detail: rest
      .map(([, , text]) => text.replace(/^:\s*/, '').trim())
      .filter(Boolean)
      .join(' '),
  };
}

function rowItem(ask: Ask, row: AskRow, screen: AskScreen): GameSheetItem | null {
  const item: Omit<GameSheetItem, 'label'> = {
    id: String(row.i),
    ...(row.key && row.key !== ' ' ? { key: row.key } : {}),
    ...(row.i === ask.cursor ? { current: true } : {}),
  };
  const tint = (label: string, color: number | undefined): string | TextRun[] =>
    // White is the default; anything else is the game's own colour for it.
    color === undefined || color === 1 ? label : [{ text: label, color: screen.color(color) }];
  if (ask.scope === 'item') {
    const cols = [...row.cols];
    // Worn things stand behind their slot ("On body", "Soft Leather Armour").
    const slot =
      cols.length > 1 && !/^[\d.]+ lb$/.test(cols[1]![2]) && cols[0]![1] === 1 ? cols.shift() : undefined;
    const name = cols.shift();
    if (!name) return null;
    const label = name[2].trim();
    if (row.off || !label || label === '(nothing)') return null;
    const where = slot?.[2].replace(/\s*:?\s*$/, '');
    return {
      ...item,
      label: tint(label, name[1]),
      detail: [where, itemDetail(cols)].filter(Boolean).join(' · '),
    };
  }
  if (ask.store) {
    const [name, weight, price] = row.cols;
    if (!name) return null;
    const cost = price ? /^(\d+)( avg)?$/.exec(price[2].trim()) : null;
    const gold = cost ? Number(cost[1]) : null;
    return {
      ...item,
      label: tint(name[2].trim(), name[1]),
      detail: [
        gold === null ? '' : `${gold} gold${cost![2] ? ' each, on average' : ''}`,
        weight?.[2].trim() ?? '',
        gold !== null && gold > screen.gold ? 'more than you have' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    };
  }
  if (isSpells(ask.header)) {
    const { label, detail } = spellDetail(row.cols, ask.header!, ask.x ?? 0);
    const level = /^level (\d+)/.exec(detail)?.[1];
    // The game's own word for why a spell can't be cast or learned (ui-spell.c spell_menu_display).
    const reason = / difficult$/.test(detail)
      ? `Needs level ${level}`
      : / unknown$/.test(detail)
        ? 'Not learned'
        : / forgotten$/.test(detail)
          ? 'Forgotten'
          : 'Not now';
    const about = row.about?.replace(/\s*\n\s*/g, ' ').trim();
    return {
      ...item,
      label: tint(label, row.cols[0]?.[1]),
      detail: [detail, about].filter(Boolean).join('\n'),
      ...(row.off ? { disabled: reason } : {}),
    };
  }
  if (ask.scope === 'birth' && !ask.title) {
    const { label } = plainRow(row.cols);
    return { ...item, label, ...(row.about ? { detail: birthDetail(row.about) } : {}) };
  }
  const { label, detail } = plainRow(row.cols);
  if (!label) return null;
  return {
    ...item,
    label: tint(label, row.cols[0]![1]),
    ...(detail || row.about ? { detail: [detail, row.about].filter(Boolean).join('\n') } : {}),
    ...(row.off ? { disabled: 'Not now' } : {}),
  };
}

/** A menu's own text for every row is not about the row: leave it out. */
function withoutSharedHelp(ask: Ask): Ask {
  const rows = ask.rows ?? [];
  if (rows.length < 2 || !rows[0]!.about || rows.some((row) => row.about !== rows[0]!.about)) return ask;
  return { ...ask, rows: rows.map(({ about: _about, ...row }) => row) };
}

const LISTS: Record<string, string> = {
  Inven: 'Pack',
  Equip: 'Worn and wielded',
  Quiver: 'Quiver',
  Floor: 'On the floor',
  'Throwing items': 'To throw',
};

function menuSheet(given: Ask, screen: AskScreen): GameSheet | null {
  const ask = withoutSharedHelp(given);
  const id = `ask-${ask.id}`;
  const rows = ask.rows ?? [];
  const items = rows
    .map((row) => rowItem(ask, row, screen))
    .filter((item): item is GameSheetItem => item !== null);
  const top = screen.row(0);
  const base = { id, items, select: 'one' as const, size: 'list' as const };

  if (ask.store) {
    // The top line of a shop holds what was just said ("You bought ...").
    const said = top.trim();
    const home = !ask.owner;
    return {
      ...base,
      title: ask.store,
      subtitle: [ask.owner, ask.purse ? `pays up to ${ask.purse}` : '', `you have ${screen.gold} gold`]
        .filter(Boolean)
        .join(' · '),
      ...(said && ask.depth === 1 ? { text: [said] } : {}),
      ...(items.length ? {} : { text: [home ? 'Nothing is stored here.' : 'Nothing is for sale.'] }),
      ...(ask.depth > 1 ? { title: menuTitle(top) || ask.store } : {}),
      actions:
        ask.depth > 1
          ? []
          : [
              keyAction('s', home ? 'Store something' : 'Sell'),
              keyAction('i', 'Pack'),
              keyAction('e', 'Worn'),
              keyAction('I', 'Examine my things'),
            ],
      cancel: ask.depth > 1 ? 'Cancel' : 'Leave',
      size: 'full',
    };
  }
  if (ask.scope === 'item') {
    const shown = /\((Inven|Equip|Quiver|Floor|Throwing items):([^)]*)\)/.exec(top);
    const others = shown?.[2] ?? '';
    const list = LISTS[shown?.[1] ?? ''] ?? 'Items';
    const asked = question(ask.prompt ?? '');
    // The listings (i, e, |) ask "Select Item:": the list's name says more.
    const listing = !asked || /^Select Item$/i.test(asked);
    return {
      ...base,
      title: listing ? list : asked,
      ...(listing ? {} : { subtitle: list }),
      ...(items.length ? {} : { text: ['Nothing here.'] }),
      actions: [
        ...(/\/ for Inven/.test(others) ? [keyAction('/', 'Pack')] : []),
        ...(/\/ for Equip/.test(others) ? [keyAction('/', 'Worn')] : []),
        ...(/\| for Quiver/.test(others) ? [keyAction('|', 'Quiver')] : []),
        ...(/- for floor/.test(others) ? [keyAction('-', 'Floor')] : []),
      ],
      cancel: listing ? 'Close' : 'Cancel',
    };
  }
  if (ask.scope === 'birth' && !ask.title) {
    const hint = screen.row(Math.max(0, (ask.y ?? 2) - 2)).trim();
    const what = /^(Race|Class)\b/.exec(hint)?.[1];
    return {
      ...base,
      title: what ? `Choose a ${what.toLowerCase()}` : 'Choose how to set your stats',
      ...(hint ? { text: [hint] } : {}),
      actions: [
        ...(what ? [keyAction('*', 'Random')] : []),
        keyAction('@', 'Random for the rest'),
        keyAction('=', 'Birth options'),
      ],
      cancel: 'Back',
      size: 'full',
    };
  }
  if (isSpells(ask.header)) {
    const title = menuTitle(top);
    const browsing = /^Browsing/.test(title);
    return {
      ...base,
      title: title || 'Spells',
      select: browsing ? 'none' : 'one',
      cancel: browsing ? 'Close' : 'Cancel',
    };
  }
  const popup = /^\s*\([^)]*\bESC\b/.test(top) || (ask.depth > 1 && !ask.title);
  const title =
    ask.title?.trim() || (popup ? menuTitle(top) : '') || question(ask.header ?? '') || menuTitle(top);
  const extra = promptKeys(ask.prompt ?? '').filter((key) => ask.keys?.includes(key.key));
  return {
    ...base,
    title: title || 'Choose',
    ...(ask.prompt && !extra.length ? { subtitle: question(ask.prompt) } : {}),
    actions: extra.map(({ key, label }) => keyAction(key, label)),
    cancel: popup ? 'Cancel' : 'Close',
    size: popup && items.length <= 8 ? 'question' : 'list',
  };
}

/** A text's lines, each as its runs of colour. */
function paragraphs(text: readonly [number, string][], screen: AskScreen): TextRun[][] {
  const lines: TextRun[][] = [[]];
  for (const [color, part] of text)
    part.split('\n').forEach((piece, i) => {
      if (i > 0) lines.push([]);
      if (piece) lines.at(-1)!.push({ text: piece, ...(color === 1 ? {} : { color: screen.color(color) }) });
    });
  while (lines.length > 1 && !lines.at(-1)!.length) lines.pop();
  while (lines.length > 1 && !lines[0]!.length) lines.shift();
  return lines;
}

function textSheet(ask: Ask, screen: AskScreen): GameSheet {
  const lines = paragraphs(ask.text ?? [], screen);
  const plain = (line: TextRun[]) => line.map((run) => run.text).join('');
  // The monster list's heading is a key ("Press 'x' to turn ON 'sort by exp'").
  const heading = ask.prompt?.trim() ?? '';
  const hint = /^Press '(\S)' to (.+)$/.exec(heading);
  // Lists and recall have no heading: their first line says what they are.
  const title =
    (hint ? '' : heading) ||
    (lines.length > 1 && plain(lines[0]!).length < 60
      ? plain(lines.shift()!).replace(/:\s*$/, '')
      : 'Details');
  return {
    id: `ask-${ask.id}`,
    title: capital(title),
    text: lines,
    ...(hint ? { actions: [keyAction(hint[1]!, capital(hint[2]!.replaceAll("'", '')))] } : {}),
    select: 'none',
    cancel: 'Close',
    size: 'list',
  };
}

/** Half and all of a stack, as amounts to tap. */
export function amounts(max: number): string[] {
  return [...new Set([1, Math.floor(max / 2), max].filter((n) => n >= 1))].map(String);
}

/**
 * The sheet for what the game asks, or null for what stays on the map with
 * buttons (directions, targets, a plain yes or no there).
 */
export function askSheet(ask: Ask | null, screen: AskScreen): GameSheet | null {
  if (!ask) return null;
  const id = `ask-${ask.id}`;
  switch (ask.kind) {
    case 'menu':
      // The tombstone and its menu are drawn together: they stay as they are, with buttons.
      if (ask.scope === 'death') return null;
      return menuSheet(ask, screen);
    case 'text':
      return textSheet(ask, screen);
    case 'quantity': {
      const max = ask.max ?? 1;
      const title = question((ask.prompt ?? '').replace(/\((?:0-\d+, \*=all|max \d+)\)/g, ''));
      return {
        id,
        title: !title || title === 'Quantity' ? 'How many?' : title,
        input: {
          label: `How many (up to ${max})`,
          value: ask.value ?? '1',
          numeric: true,
          maxLength: 6,
          suggestions: amounts(max),
          submit: 'OK',
        },
        cancel: 'Cancel',
        size: 'question',
      };
    }
    case 'string':
    case 'name': {
      // "Rest (0-9999, '!' for HP or SP, '*' for HP and SP, '&' as needed):"
      const rest = /^Rest \(0-(\d+)/.exec(ask.prompt ?? '');
      if (rest)
        return {
          id,
          title: 'Rest how long?',
          input: { label: 'Turns', value: '', numeric: true, maxLength: rest[1]!.length, submit: 'Rest' },
          actions: [
            { id: `${TEXT}&`, key: '&', label: 'As needed', primary: true },
            { id: `${TEXT}*`, key: '*', label: 'Until health and mana are full' },
            { id: `${TEXT}!`, key: '!', label: 'Until health or mana is full' },
          ],
          cancel: 'Cancel',
          size: 'question',
        };
      return {
        id,
        title: question(ask.prompt ?? '') || 'Type an answer',
        input: {
          label: ask.kind === 'name' ? 'Name' : question(ask.prompt ?? '') || 'Answer',
          value: ask.value ?? '',
          ...(ask.max ? { maxLength: ask.max } : {}),
          submit: 'OK',
        },
        ...(ask.kind === 'name' ? { actions: [keyAction('*', 'Random name')] } : {}),
        cancel: ask.scope === 'birth' ? 'Back' : 'Cancel',
        size: 'question',
      };
    }
    case 'accept': {
      const verb = /^(Buy|Sell|Give)\b/.exec(ask.prompt ?? '')?.[1] ?? 'Yes';
      const price = screen.row(1).trim();
      return {
        id,
        title: question((ask.prompt ?? '').replace(/\[ESC, any other key to accept\]/, '')),
        ...(price ? { text: [price.replace(/^Price: (\d+)$/, 'Price: $1 gold')] } : {}),
        actions: [keyAction('y', verb, { primary: true })],
        cancel: 'No',
        size: 'question',
      };
    }
    case 'check':
      if (!screen.covered) return null;
      return {
        id,
        title: question(ask.prompt ?? '') || 'Sure?',
        actions: [keyAction('y', 'Yes', { primary: true }), keyAction('n', 'No')],
        cancel: 'Cancel',
        size: 'question',
      };
    case 'char':
      if (!screen.covered) return null;
      return {
        id,
        title: question(ask.prompt ?? '') || 'Which?',
        actions: spokenChoices(ask.prompt ?? '', ask.options ?? '').map(({ key, label }) =>
          keyAction(key, label),
        ),
        cancel: 'Cancel',
        size: 'question',
      };
    case 'character':
      return characterSheet(ask, screen);
    case 'help':
      return helpSheet(ask);
    case 'any':
      return ask.scope === 'death' ? deathSheet(ask, screen) : null;
    case 'other':
      return ask.scope === 'birth' ? birthSheet(ask, screen) : null;
    default:
      return null;
  }
}

/** A message to go past (-more-) while a menu or a page is open. */
export function moreSheet(count: number, ask: Ask | null, screen: AskScreen): GameSheet {
  return {
    id: `more-${count}`,
    title: ask?.scope === 'store' ? 'In the shop' : 'Message',
    text: [
      screen
        .row(0)
        .replace(/\s*-more-\s*$/, '')
        .trim(),
    ],
    cancel: 'Continue',
    size: 'question',
  };
}

/** The character written to a file (ui-input.c get_file_text), which waits for a key without a word. */
export function savedSheet(screen: AskScreen): GameSheet | null {
  const [, file] = /^Saving as (?:.*\/)?([^/]+)\.\s*$/.exec(screen.row(0)) ?? [];
  if (!file) return null;
  return {
    id: 'saved-file',
    title: 'Character saved',
    text: [`The file is called ${file}. To take it out of the browser, choose Export saves in the menu.`],
    cancel: 'Continue',
    size: 'question',
  };
}

/** A menu's rows with letters of their own, as buttons for the dock. */
export function askChoices(ask: Ask, screen: AskScreen): { key: string; label: string }[] {
  return (withoutSharedHelp(ask).rows ?? []).flatMap((row) => {
    if (row.off || !row.key || row.key === ' ') return [];
    const item = rowItem(ask, row, screen);
    if (!item) return [];
    const label = typeof item.label === 'string' ? item.label : item.label.map((run) => run.text).join('');
    return [{ key: row.key, label }];
  });
}

/**
 * Typed text and Enter. What is there is taken back first, from its end: right
 * whether or not something was typed before (Angband's first key would replace
 * the default, a later one would not).
 */
function typedEvents(ask: Ask, text: string): number[] {
  // A new character's history, which Angband edits in place (ui-birth.c edit_text).
  if (ask.kind === 'other')
    return [
      keyEvent(KC.END),
      ...Array<number>(HISTORY_LENGTH).fill(keyEvent(KC.BACKSPACE)),
      ...textToAngband(text.replace(/\s+/g, ' ')),
      keyEvent(KC.ENTER),
    ];
  if (text === (ask.value ?? '')) return [keyEvent(KC.ENTER)];
  const old = [...(ask.value ?? '')];
  return [
    ...old.map(() => keyEvent(KC.ARROW_RIGHT)),
    ...old.map(() => keyEvent(KC.BACKSPACE)),
    ...textToAngband(text.replace(/\n/g, ' ')),
    keyEvent(KC.ENTER),
  ];
}

/**
 * Leaving what is open: Escape, except in the menu for one of a shop's wares
 * ("Examine, Buy"). That menu has a switch key ('g'), and 4.2.6 takes Escape
 * for it (menu_select compares only the low byte of the key, which is 0), so
 * Escape would do what the cursor is on; a right-click leaves, as it says.
 */
export function leaveEvent(ask: Ask | null): number {
  return ask?.kind === 'menu' && ask.scope === 'store' && ask.switch
    ? clickEvent(0, 0, 2)
    : keyEvent(KC.ESCAPE);
}

/** The events for a sheet's answer. */
export function answerEvents(ask: Ask, answer: GameSheetAnswer): number[] {
  switch (answer.type) {
    case 'cancel':
      // (Any key goes on where any key does: Enter, which nothing takes for a way out.)
      return [
        ask.kind === 'help'
          ? keyEvent(leaveHelp(ask))
          : ask.kind === 'any'
            ? keyEvent(KC.ENTER)
            : leaveEvent(ask),
      ];
    case 'item':
      return [ask.kind === 'help' ? keyEvent(answer.id.charCodeAt(0)) : pickEvent(ask.id, Number(answer.id))];
    case 'action':
      if (answer.id.startsWith(TEXT)) return typedEvents(ask, answer.id.slice(TEXT.length));
      return answer.id.startsWith(KEY) ? [keyEvent(Number(answer.id.slice(KEY.length)))] : [];
    case 'text':
      return typedEvents(ask, answer.text);
  }
}
