// SPDX-License-Identifier: GPL-2.0-only
/**
 * Sil-Q's own menus, questions and texts as the shell's sheets.
 *
 * port/ask.c describes what the game waits on from what it holds: the items a
 * prompt accepts, the abilities with their prices, a question's answers. Here
 * that becomes a GameSheet, and the player's answer becomes the keys (or the
 * item, points or menu line) the game expects. Only presentation is decided
 * here: what can be chosen comes from the game.
 */
import type { GameSheet, GameSheetAnswer, GameSheetItem, TextRun } from '@rogue-archive/game-api';
import type { Run } from '@rogue-archive/term-view';
import { belongingsSheet, birthSheet, characterSheet } from './character.ts';
import { ESCAPE, KEYMAP_BYPASS, itemPick, linePick, pointsPick, type Choice } from './input.ts';
import { KEY, keyAction } from './sheet-key.ts';

/** A line of what the game asks; which fields it has depends on the question. */
export interface AskRow {
  name: string;
  key?: string;
  /** The engine's colour for it. */
  color?: number;
  about?: string;
  // Items (the inventory array's slot; FLOOR for the item underfoot).
  slot?: number;
  /** "Wielding", "On body": where a worn item is. */
  use?: string;
  /** Weight of the stack, in tenths of a pound. */
  lb?: number;
  /** Command keys that take this item, the likeliest first. */
  acts?: string;
  /** Where it would be worn or wielded (INVEN_WIELD, INVEN_BOW...). */
  fits?: number;
  /** It is a note to read. */
  read?: 1;
  // Skills and abilities.
  points?: number;
  have?: number;
  total?: number;
  open?: number;
  cost?: number;
  state?: 'on' | 'off' | 'open' | 'closed';
  /** Only borrowed from an item. */
  lent?: 1;
  level?: number;
  needs?: string | number;
  met?: 1;
  /** The bane or the oath taken. */
  chosen?: string;
  kills?: number;
  vow?: string;
  reward?: string;
  broken?: 1;
  // Points to share out.
  value?: number | string;
  added?: number;
  most?: number;
  next?: number;
  // Menus read from the lines the game drew.
  line?: number;
  current?: 1;
}

/** What the game asks (port/ask.c ask_json). */
export interface Ask {
  kind:
    | 'item'
    /** The pack or the worn things, at Sil's "(Inventory) Command:". */
    | 'pack'
    | 'text'
    | 'log'
    | 'string'
    | 'name'
    | 'quantity'
    | 'check'
    | 'choice'
    | 'key'
    | 'song'
    | 'skills'
    | 'abilities'
    | 'bane'
    | 'oath'
    | 'points'
    | 'options'
    | 'menu'
    /** A wait the game does not describe: `func` says where. */
    | 'wait';
  /** New for each question. */
  id: number;
  /** The game's function that waits. */
  func?: string;
  prompt?: string;
  title?: string;
  /** The character's name, on their sheet. */
  name?: string;
  x?: number;
  y?: number;
  rows?: AskRow[];
  /** Typed answers: what is there now, and the longest (a quantity's: the most). */
  value?: string;
  max?: number;
  other?: string;
  text?: string;
  log?: [color: number, text: string][];
  weight?: number;
  limit?: number;
  song1?: number;
  song2?: number;
  exp?: number;
  cost?: number;
  points?: number;
  left?: number;
  row?: number;
  locked?: 1;
  // Smithing: the item on the anvil, what it takes, turns left of work begun.
  item?: string;
  lb?: number;
  costs?: [color: number, text: string][];
  progress?: number;
}

export function parseAsk(json: string): Ask | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Ask;
  } catch {
    return null;
  }
}

/** The slot port/ask.c gives the item underfoot. */
export const FLOOR = 64;
/** The first slot of the inventory array that is worn or wielded (INVEN_WIELD). */
const WIELD = 24;

/** What the sheet needs besides the question. */
export interface AskScreen {
  /** Text of a screen row. */
  row(y: number): string;
  /** The same in its colours, or a part of it (columns `from` up to `to`). */
  runs(y: number, from?: number, to?: number): Run[];
  /** CSS colour of an Angband colour index. */
  color(index: number): string;
  /** Something is open over the map (or there is no map): a question alone needs its own sheet. */
  covered: boolean;
  inDungeon: boolean;
  /** What was chosen in the sheet before this one: "gain this ability?" does not say which. */
  picked?: string;
  /** Saved characters, for the title screen's name prompt. */
  saves?: readonly string[];
  /** There is experience enough to raise a skill. */
  raise?: boolean;
}

const capital = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);
const number = (n: number) => n.toLocaleString('en-US');
const pounds = (tenths: number) => `${Math.floor(tenths / 10)}.${tenths % 10} lb`;
/** White is the text's own colour; anything else is the game's colour for the thing. */
const tint = (text: string, color: number | undefined, screen: AskScreen): string | TextRun[] =>
  color === undefined || color === 1 || color === 9 ? text : [{ text, color: screen.color(color) }];

/** "Drop which item? " → "Drop which item?"; "Note: " → "Note". */
export function question(prompt: string): string {
  return prompt
    .replace(/\s*[[(](?:ESC|Escape) to (?:cancel|exit)[\])]/i, '')
    .replace(/^\s*[a-z]\)\s*/, '')
    .replace(/[:\s]+$/, '')
    .trim();
}

/** Half and all of a stack, as amounts to tap. */
export function amounts(max: number): string[] {
  return [...new Set([1, Math.floor(max / 2), max].filter((n) => n >= 1))].map(String);
}

// ---------------------------------------------------------------------------
// Items.

const place = (slot: number) => (slot === FLOOR ? 'floor' : slot >= WIELD ? 'worn' : 'pack');
const PLACES = { pack: 'Pack', worn: 'Worn and wielded', floor: 'On the floor' } as const;

function itemRow(row: AskRow, screen: AskScreen): GameSheetItem {
  const slot = row.slot ?? 0;
  return {
    id: String(slot),
    label: tint(capital(row.name), row.color, screen),
    detail: [row.use ? capital(row.use.toLowerCase()) : '', row.lb === undefined ? '' : pounds(row.lb)]
      .filter(Boolean)
      .join(' · '),
    group: PLACES[place(slot)],
  };
}

/** Items in the order of their groups, the given one first. */
function byPlace(rows: readonly AskRow[], first: 'pack' | 'worn' | 'floor'): AskRow[] {
  const order = [first, ...(['floor', 'pack', 'worn'] as const).filter((name) => name !== first)];
  return [...rows].sort((a, b) => order.indexOf(place(a.slot ?? 0)) - order.indexOf(place(b.slot ?? 0)));
}

/** What a command does with an item, by its key (port/ask.c put_actions). */
function actLabel(key: string, row: AskRow): string {
  switch (key) {
    case 'g':
      return 'Pick up';
    case 'E':
      return 'Eat';
    case 'q':
      return 'Quaff';
    case 'a':
      return 'Use';
    case 'p':
      return 'Play';
    case 'u':
      // A note is read; a flask or a torch refuels the light in use.
      return row.read ? 'Read' : 'Refuel your light';
    case 'w':
      if (row.fits === 24 || row.fits === 25) return 'Wield';
      if (row.fits === 29) return 'Use as your light';
      return (row.fits ?? 0) >= 36 ? 'Put in the quiver' : 'Wear';
    case 'r':
      return 'Take off';
    case 'f':
    case 'F':
      return 'Fire';
    case 'x':
      return 'Examine';
    case 't':
      return 'Throw';
    case 'd':
      return 'Drop';
    case '{':
      return 'Inscribe';
    case 'k':
      return 'Destroy';
    default:
      return key;
  }
}

/** The keys that act on an item without asking for one. */
const NO_PICK = new Set(['f', 'F']);
const ACT = 'act:';

/** The pack: every item carried, worn or underfoot. `chosen` is the one whose actions show. */
function packSheet(ask: Ask, screen: AskScreen, chosen: number | null): GameSheet {
  const rows = ask.rows ?? [];
  const row = chosen === null ? undefined : rows.find((candidate) => candidate.slot === chosen);
  if (row)
    return {
      id: `ask-${ask.id}-${row.slot}`,
      title: capital(row.name),
      subtitle: [PLACES[place(row.slot!)], pounds(row.lb ?? 0)].join(' · '),
      items: [...(row.acts ?? '')].map((key) => ({
        id: `${ACT}${key}`,
        key,
        label: actLabel(key, row),
      })),
      cancel: 'Back',
      size: 'question',
    };
  const gear = ask.func === 'do_cmd_equip';
  return {
    id: `ask-${ask.id}`,
    title: gear ? 'Gear' : 'Pack',
    subtitle: `${pounds(ask.weight ?? 0)} carried · slower above ${pounds(ask.limit ?? 0)}`,
    items: byPlace(rows, gear ? 'worn' : 'pack').map((item) => itemRow(item, screen)),
    ...(rows.length ? {} : { text: ['You carry nothing.'] }),
    cancel: 'Close',
    size: 'full',
  };
}

// ---------------------------------------------------------------------------
// Skills and abilities.

function skillItem(row: AskRow, exp: number): GameSheetItem {
  const reach = (row.open ?? 0) > 0 && (row.cost ?? 0) <= exp;
  return {
    id: row.key!,
    key: row.key,
    label: row.name,
    detail: [
      `Skill ${row.points}`,
      `${row.have} of ${row.total} abilities`,
      (row.have ?? 0) >= (row.total ?? 0)
        ? ''
        : row.cost
          ? `the next costs ${number(row.cost)}`
          : 'the next is free',
      reach ? `${row.open} within reach` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

function abilityItem(row: AskRow, ask: Ask): GameSheetItem {
  const cost = ask.cost ?? 0;
  const exp = ask.exp ?? 0;
  const detail = [
    row.about,
    row.chosen && row.kills !== undefined ? `${row.chosen}: ${row.kills} slain.` : '',
    row.chosen && row.vow ? `${row.chosen}: not to ${row.vow}.${row.broken ? ' Broken.' : ''}` : '',
  ];
  const item = { id: row.key!, key: row.key, label: row.name };
  switch (row.state) {
    case 'on':
    case 'off':
      return {
        ...item,
        detail: [row.lent ? 'From an item.' : '', row.state === 'on' ? 'In use.' : 'Switched off.', ...detail]
          .filter(Boolean)
          .join('\n'),
        group: 'Yours: a tap switches one on or off',
      };
    case 'open':
      return {
        ...item,
        detail: [cost ? `Costs ${number(cost)} experience.` : 'Costs nothing.', ...detail]
          .filter(Boolean)
          .join('\n'),
        group: 'Within reach',
        ...(cost > exp ? { disabled: `You have ${number(exp)} experience to spend` } : {}),
      };
    default: {
      const short = (ask.points ?? 0) < (row.level ?? 0) ? `${ask.title} ${row.level}` : '';
      const needs = row.needs && !row.met ? String(row.needs) : '';
      return {
        ...item,
        detail: detail.filter(Boolean).join('\n'),
        group: 'Not yet',
        disabled: `Needs ${[short, needs].filter(Boolean).join(' and ')}`,
      };
    }
  }
}

const ABILITY_ORDER = { on: 0, off: 0, open: 1, closed: 2 } as const;

/** Points to share out: attributes and skills, one line each, with what they cost. */
function pointsSheet(ask: Ask, screen: AskScreen): GameSheet {
  const skills = ask.func === 'gain_skills';
  const left = ask.left ?? 0;
  const unit = skills ? 'experience' : 'points';
  return {
    id: `ask-${ask.id}`,
    title: skills ? 'Skills' : 'Attributes',
    subtitle: `${number(left)} ${unit} left`,
    ...(skills && !screen.inDungeon
      ? { text: ['Experience buys skills here, and abilities later. What you leave stays yours.'] }
      : {}),
    select: 'many',
    items: (ask.rows ?? []).map((row, i) => {
      const added = row.added ?? 0;
      const most = row.most ?? 0;
      return {
        id: String(i),
        label: capital(row.name),
        detail: `${row.value} now · one more costs ${number(row.next ?? 0)}`,
        count: added,
        max: most,
        ...(i === ask.row && added > 0 ? { current: true } : {}),
        ...(most <= 0 ? { disabled: `Not enough ${unit} left` } : {}),
      };
    }),
    actions: [
      {
        id: `${KEY}13`,
        label: left > 0 ? `Accept (${number(left)} left)` : 'Accept',
        // While a character is made: once everything is spent. Later: once something is.
        ...((screen.inDungeon ? ask.rows?.some((row) => row.added) : left === 0) ? { primary: true } : {}),
      },
    ],
    cancel: screen.inDungeon ? 'Cancel' : 'Start over',
    size: 'full',
  };
}

// ---------------------------------------------------------------------------
// Menus and options, as the game drew them.

const MENU_TITLES: Record<string, string> = {
  main_menu_aux: 'Main menu',
  options_menu: 'Options',
  do_cmd_knowledge: 'Knowledge',
  do_cmd_macros: 'Macros',
  do_cmd_visuals: 'Visuals',
  do_cmd_colors: 'Colours',
  smithing_menu_aux: 'Smithing',
  create_tval_menu_aux: 'Base item',
  create_sval_menu_aux: 'Base item',
  numbers_menu_aux: 'Numbers',
  enchant_menu_aux: 'Enchant',
  artefact_menu_aux: 'Artifice',
  artefact_flag_menu_aux: 'Artifice',
  artefact_ability_menu_aux: 'Artifice',
  melt_menu_aux: 'Melt mithril',
};

/** What smithing's own menu says about each of its lines when the cursor is on it. */
const SMITHING_HELP: Record<string, string> = {
  'Base Item': 'Start with a new base item.',
  Enchant: 'Choose a special enchantment to add.',
  Artifice: 'Design your own artefact.',
  Numbers: 'Change the item’s key numbers.',
  Melt: 'Melt a mithril item down.',
  Accept: 'Make the item as designed.',
  Resume: 'Go on with the item you began.',
};

/** Colours that carry meaning in the smithing menus (cmd4.c). */
const TERM_SLATE = 2;
const TERM_RED = 4;
const TERM_BLUE = 6;
const TERM_L_DARK = 8;

const SMITHING = /^(smithing|create|numbers|enchant|artefact|melt)_/;

/** What a line's colour says in the smithing menus. */
const SMITHING_NOTES: Record<number, string> = {
  [TERM_RED]: 'You lack the ability for it: you can look, not make.',
  [TERM_SLATE]: 'More than you can make now.',
  [TERM_BLUE]: 'On the item. A tap takes it off again.',
};

function menuItem(row: AskRow, ask: Ask, note: string | undefined): GameSheetItem {
  const smithing = SMITHING.test(ask.func ?? '');
  const top = ask.func === 'smithing_menu_aux';
  // "Mithril Corslet      12.0 lb": the weight stands in a column of its own.
  const [name, ...rest] = row.name.split(/\s{2,}/);
  const detail = [top ? SMITHING_HELP[name!] : '', ...rest, note].filter(Boolean).join('\n');
  return {
    id: String(row.line ?? row.key),
    ...(row.key ? { key: row.key } : {}),
    label: capital(name!),
    ...(detail ? { detail } : {}),
    ...(row.current && !smithing ? { current: true } : {}),
    ...(smithing && row.color === TERM_L_DARK
      ? { disabled: top ? 'Not with the item as it is' : 'Not for this item' }
      : {}),
  };
}

/** The item on the anvil: its name and weight, what it does, how hard it is and what it takes. */
function smithingText(ask: Ask, screen: AskScreen): (string | TextRun[])[] {
  const lines: (string | TextRun[])[] = [];
  if (ask.item) lines.push(`${capital(ask.item)} · ${pounds(ask.lb ?? 0)}`);
  if (ask.text) lines.push(...paragraphs(ask.text));
  const costs = ask.costs ?? [];
  const at = costs.findIndex(([, text]) => text === 'Cost:');
  const line = (label: string, part: readonly [number, string][]) => {
    if (part.length === 0) return;
    lines.push([
      { text: `${label} ` },
      ...part.flatMap(([color, text], i): TextRun[] => {
        // The screen's right edge cuts "(of 3)".
        const whole = /\(of \d+$/.test(text) ? `${text})` : text;
        const said =
          color === TERM_RED
            ? `${whole} (not learned)`
            : color === TERM_L_DARK
              ? `${whole} (${label === 'Difficulty' ? 'too hard' : 'not enough'})`
              : whole;
        return [
          ...(i > 0 ? [{ text: ' · ' }] : []),
          {
            text: said.replace(/\s{2,}/g, ' '),
            ...(color === TERM_SLATE ? {} : { color: screen.color(TERM_RED) }),
          },
        ];
      }),
    ]);
  };
  const before = (at < 0 ? costs : costs.slice(0, at)).filter(([, text]) => text !== 'Difficulty:');
  line('Difficulty', before);
  if (at >= 0) line('Takes', costs.slice(at + 1));
  if (ask.progress) lines.push(`Begun: ${ask.progress} turns of work left.`);
  return lines;
}

function menuSheet(ask: Ask, screen: AskScreen): GameSheet {
  const func = ask.func ?? '';
  const smithing = SMITHING.test(func);
  const notice = func === 'smithing_menu_aux' ? screen.row(0).trim() : '';
  const exploring = /^Exploration mode/.test(notice);
  const rows = (ask.rows ?? []).filter((row) => !/^Return to game$/i.test(row.name));
  const notes = rows.map((row) => (smithing ? SMITHING_NOTES[row.color ?? 0] : undefined));
  // The same for every line: said once.
  const shared = notes.length > 1 && notes[0] && notes.every((note) => note === notes[0]) ? notes[0] : null;
  const text = smithing
    ? [...(exploring ? [notice] : []), ...smithingText(ask, screen), ...(shared ? [shared] : [])]
    : [];
  return {
    id: `ask-${ask.id}`,
    title: MENU_TITLES[func] ?? 'Choose',
    ...(text.length ? { text } : {}),
    items: rows.map((row, i) => menuItem(row, ask, shared ? undefined : notes[i])),
    cancel:
      func === 'smithing_menu_aux'
        ? exploring
          ? 'Close'
          : 'Leave the forge'
        : smithing
          ? 'Back'
          : func === 'main_menu_aux'
            ? 'Back to the game'
            : 'Close',
    size: smithing ? 'full' : 'list',
  };
}

function optionItem(row: AskRow): GameSheetItem {
  const value = String(row.value ?? '');
  const item = { id: String(row.line), label: row.name };
  if (/^\d/.test(value)) {
    // 0 to 9; the warning level is shown as tens of percent.
    const percent = /^(\d+)%$/.exec(value);
    const count = percent ? Number(percent[1]) / 10 : Number(value);
    return { ...item, ...(percent ? { detail: `${value} (each step is 10%)` } : {}), count, max: 9 };
  }
  return { ...item, selected: value === 'yes' };
}

// ---------------------------------------------------------------------------
// Texts.

/** Lines of a text; Sil spaces its own paragraphs apart with blanks. */
function paragraphs(text: string): string[] {
  const lines = text
    .split('\n')
    .flatMap((line) => line.split(/\s{12,}/))
    .map((line) => line.trim());
  while (lines.length && !lines.at(-1)) lines.pop();
  while (lines.length && !lines[0]) lines.shift();
  return lines;
}

function textSheet(ask: Ask): GameSheet {
  // Files keep their columns; descriptions and notes flow.
  const file = ask.func === 'show_file' || ask.func === 'show_buffer';
  const lines = file ? (ask.text ?? '').replace(/\s+$/, '').split('\n') : paragraphs(ask.text ?? '');
  return {
    id: `ask-${ask.id}`,
    title: capital(question(ask.prompt ?? '')) || 'Text',
    text: lines.some((line) => line.trim()) ? lines : ['Nothing yet.'],
    ...(file ? { preformatted: true } : {}),
    select: 'none',
    cancel: 'Close',
    size: file ? 'full' : 'list',
  };
}

// ---------------------------------------------------------------------------

/**
 * The sheet for what the game asks, or null for what stays on the map (or the
 * page) with buttons. `chosen`: the pack item whose actions show.
 */
export function askSheet(ask: Ask | null, screen: AskScreen, chosen: number | null = null): GameSheet | null {
  if (!ask) return null;
  const id = `ask-${ask.id}`;
  const rows = ask.rows ?? [];
  switch (ask.kind) {
    case 'item': {
      const places = new Set(rows.map((row) => place(row.slot ?? 0)));
      return {
        id,
        title: question(ask.prompt ?? '') || 'Which item?',
        items: byPlace(rows, 'pack').map((row) => {
          const { group, ...item } = itemRow(row, screen);
          return places.size > 1 ? { ...item, group } : item;
        }),
        cancel: 'Cancel',
        size: 'list',
      };
    }
    case 'pack':
      return packSheet(ask, screen, chosen);
    case 'text':
      return textSheet(ask);
    case 'log': {
      // Sil's log has blank lines and a "====" rule between games.
      const lines = (ask.log ?? []).filter(([, text]) => text.trim() && !/^=+$/.test(text.trim()));
      return {
        id,
        title: 'Messages',
        ...(lines.length ? { subtitle: 'The newest first' } : {}),
        text: lines.length ? lines.map(([color, text]) => tint(text, color, screen)) : ['Nothing yet.'],
        select: 'none',
        cancel: 'Close',
        size: 'full',
      };
    }
    case 'quantity': {
      const max = ask.max ?? 1;
      return {
        id,
        title: 'How many?',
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
      const asked = question(ask.prompt ?? '');
      const load = !screen.inDungeon && asked === 'Open saved character';
      // A new character's history: three questions without a word.
      const past = ask.func === 'get_history';
      return {
        id,
        title:
          ask.kind === 'name'
            ? 'Your name'
            : load
              ? 'Open a saved character'
              : asked || (past ? 'Your history' : 'Type an answer'),
        input: {
          label:
            ask.kind === 'name' || load
              ? 'Name'
              : asked || (past ? 'One line of three (empty for none)' : 'Answer'),
          value: load ? (screen.saves?.[0] ?? '') : (ask.value ?? ''),
          ...(ask.max ? { maxLength: ask.max } : {}),
          ...(load && screen.saves?.length ? { suggestions: [...screen.saves] } : {}),
          submit: load ? 'Open' : 'OK',
        },
        ...(ask.kind === 'name' ? { actions: [keyAction(9, 'Random name')] } : {}),
        cancel: ask.kind === 'name' && !screen.inDungeon ? 'Start over' : 'Cancel',
        size: 'question',
      };
    }
    case 'check':
      if (!screen.covered) return null;
      return {
        id,
        title: question(ask.prompt ?? '') || 'Sure?',
        ...(screen.picked ? { text: [screen.picked] } : {}),
        actions: [keyAction('y', 'Yes', { primary: true })],
        cancel: 'No',
        size: 'question',
      };
    case 'choice':
      if (!screen.covered) return null;
      return {
        id,
        title: question(ask.prompt ?? '') || 'Which?',
        actions: [
          keyAction('y', 'Yes', { primary: true }),
          keyAction('n', 'No'),
          ...(ask.other ? [keyAction(ask.other, capital(ask.other))] : []),
        ],
        cancel: 'Cancel',
        size: 'question',
      };
    case 'song': {
      const singing = [ask.song1, ask.song2].filter((song) => song !== undefined && song < 26);
      const current = (row: AskRow) => singing.includes(row.key!.charCodeAt(0) - 97);
      return {
        id,
        title: 'Sing which song?',
        items: rows.map((row) => ({
          id: row.key!,
          key: row.key,
          label: row.name,
          detail: [current(row) ? 'You sing this now.' : '', row.about].filter(Boolean).join('\n'),
          ...(current(row) ? { current: true } : {}),
        })),
        actions: [
          ...(singing.length ? [keyAction('s', 'Stop singing')] : []),
          ...(singing.length > 1 ? [keyAction('x', 'Exchange the two themes')] : []),
        ],
        cancel: 'Cancel',
        size: 'list',
      };
    }
    case 'skills':
      return {
        id,
        title: 'Abilities',
        subtitle: `${number(ask.exp ?? 0)} experience to spend`,
        items: rows.map((row) => skillItem(row, ask.exp ?? 0)),
        cancel: 'Close',
        size: 'full',
      };
    case 'abilities':
      return {
        id: `${id}-${ask.title}`,
        title: `${ask.title} abilities`,
        subtitle: `Skill ${ask.points} · ${number(ask.exp ?? 0)} experience to spend`,
        items: rows
          .map((row) => ({ row, order: ABILITY_ORDER[row.state ?? 'closed'] }))
          .sort((a, b) => a.order - b.order)
          .map(({ row }) => abilityItem(row, ask)),
        cancel: 'Back',
        size: 'full',
      };
    case 'bane':
      return {
        id,
        title: 'Become the bane of which foes?',
        items: rows.map((row) => ({
          id: row.key!,
          label: capital(row.name),
          detail: `${row.kills} slain`,
          ...((row.kills ?? 0) < Number(row.needs ?? 0) ? { disabled: `Needs ${row.needs} slain` } : {}),
        })),
        cancel: 'Cancel',
        size: 'list',
      };
    case 'oath':
      return {
        id,
        title: 'Swear which oath?',
        items: rows.map((row) => ({
          id: row.key!,
          label: `The oath of ${row.name}`,
          detail: `You swear ${row.about}: never to ${row.vow}.\nReward: ${row.reward}`,
          ...(row.broken ? { disabled: 'You have broken it already' } : {}),
        })),
        cancel: 'Cancel',
        size: 'list',
      };
    case 'points':
      return pointsSheet(ask, screen);
    case 'options':
      return {
        id,
        title: ask.title ?? 'Options',
        ...(ask.locked
          ? { text: ['These can only be changed while a character is made, or on the very first turn.'] }
          : {}),
        items: rows.map((row) =>
          ask.locked ? { id: String(row.line), label: row.name, detail: String(row.value) } : optionItem(row),
        ),
        select: ask.locked ? 'none' : 'many',
        cancel: 'Done',
        size: 'full',
      };
    case 'menu':
      return menuSheet(ask, screen);
    case 'wait':
      return WAIT_SHEETS[ask.func ?? '']?.(ask, screen) ?? null;
    default:
      return null;
  }
}

/** The sheets for waits the game does not describe, by the function that waits. */
const WAIT_SHEETS: Record<string, (ask: Ask, screen: AskScreen) => GameSheet | null> = {
  do_cmd_help: (ask, screen) => helpSheet(`ask-${ask.id}`, screen),
  display_scores_aux: (ask, screen) => scoresSheet(`ask-${ask.id}`, screen),
  do_cmd_character_sheet: characterSheet,
  // The character, then what they wore and carried.
  show_info: (ask, screen) => belongingsSheet(ask, screen) ?? characterSheet(ask, screen),
  get_history: birthSheet,
  get_ahw: birthSheet,
};

/** The screen's rows, without what they say to press. */
function pageRows(screen: AskScreen): string[] {
  return Array.from({ length: 24 }, (_, y) =>
    screen
      .row(y)
      .replace(/\(press any key\)/, '')
      .trimEnd(),
  );
}

/** The colour of Sil's titles (TERM_L_BLUE). */
const LIGHT_BLUE = 14;

/** The headings of Sil's three pages of help, by the first of each. */
const HELP_PAGES = ['Movement etc', 'Terrain', 'Superfluous'];

/**
 * Sil's help, written in columns beside each other for 80 characters: one
 * under the other, so that it can be read on a phone.
 */
function helpSheet(id: string, screen: AskScreen): GameSheet | null {
  const rows = pageRows(screen);
  const page = helpPage(screen);
  if (page < 0) return null;
  const headings = [...rows[1]!.matchAll(/\S+(?: \S+)*/g)];
  const text = headings.flatMap((heading, i) => {
    // (The columns start a little left of their headings.)
    const from = i === 0 ? 0 : heading.index - 2;
    const to = i + 1 < headings.length ? headings[i + 1]!.index - 2 : undefined;
    const column = rows.slice(2).map((row) => row.slice(from, to).trimEnd());
    while (column.length && !column[0]) column.shift();
    while (column.length && !column.at(-1)) column.pop();
    const margin = Math.min(...column.filter(Boolean).map((row) => row.length - row.trimStart().length));
    return [
      ...(i > 0 ? [''] : []),
      [{ text: heading[0], color: screen.color(LIGHT_BLUE) }],
      ...column.filter((row, y) => row || column[y - 1]).map((row) => row.slice(margin)),
    ];
  });
  return {
    id,
    title: 'Help',
    subtitle: `Page ${page + 1} of ${HELP_PAGES.length}`,
    text,
    preformatted: true,
    select: 'none',
    actions: [
      ...(page > 0 ? [{ id: `${KEY}${'-'.charCodeAt(0)}`, label: 'Previous page' }] : []),
      ...(page + 1 < HELP_PAGES.length ? [{ id: `${KEY}32`, label: 'Next page', primary: true }] : []),
    ],
    cancel: 'Close',
    size: 'full',
  };
}

/** Which page of the help is on the screen, from 0; -1: another screen. */
export const helpPage = (screen: AskScreen): number =>
  HELP_PAGES.findIndex((heading) => screen.row(1).trim().startsWith(heading));

/** "Names of the Fallen", five to a page: "  1.   250 ft  Thumbs of..." and what became of them, under it. */
function scoresSheet(id: string, screen: AskScreen): GameSheet {
  const rows = pageRows(screen);
  const [title = '', from = ''] = rows[1]!.trim().split(/ {2,}/);
  const items: GameSheetItem[] = [];
  for (const row of rows.slice(2).map((line) => line.trim())) {
    if (!row) continue;
    const entry = /^(\d+)\. +(\S+ ft) +(.*)$/.exec(row);
    const last = items.at(-1);
    if (entry) items.push({ id: entry[1]!, key: entry[1], label: entry[3]!, detail: entry[2] });
    else if (last) last.detail = `${last.detail as string} · ${row}`.replace(/( ft · .*) · /, '$1 ');
    else items.push({ id: row, label: row });
  }
  return {
    id,
    title,
    ...(from ? { subtitle: from.replace(/[()]/g, '') } : {}),
    items,
    select: 'none',
    ...(items.length === 5 ? { actions: [{ id: `${KEY}32`, label: 'Next page' }] } : {}),
    cancel: 'Continue',
    size: 'full',
  };
}

/** A message to go past (-more-) while a menu or a page is open. */
export function moreSheet(count: number, screen: AskScreen): GameSheet {
  return {
    id: `more-${count}`,
    title: 'Message',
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

/**
 * Typed text and Enter. What was typed before is taken back first (Sil's first
 * key replaces the default, a later one would not).
 */
function typedKeys(ask: Ask, text: string): number[] {
  if (text === (ask.value ?? '')) return [13];
  return [
    ...Array<number>([...(ask.value ?? '')].length).fill(8),
    ...[...text].map((char) => char.charCodeAt(0)).filter((code) => code >= 32 && code < 127),
    13,
  ];
}

/** What an answer to a sheet does: keys for the game, or another page of the same question. */
export type AskAnswer = { keys: number[] } | { chosen: number | null };

/** The keys (or the page) for a sheet's answer. */
export function answerAsk(
  ask: Ask,
  answer: GameSheetAnswer,
  options: { chosen?: number | null; keyset?: number; page?: number } = {},
): AskAnswer {
  const { chosen = null, keyset = 0 } = options;
  if (answer.type === 'cancel') {
    if (ask.kind === 'pack' && chosen !== null) return { chosen: null };
    // Any key but '-' goes to the next page of the help, Escape too: through those that are left.
    if (ask.kind === 'wait' && ask.func === 'do_cmd_help')
      return { keys: Array<number>(Math.max(1, HELP_PAGES.length - (options.page ?? 0))).fill(ESCAPE) };
    // "No" to a question: Escape is Sil's own no.
    return { keys: [ESCAPE] };
  }
  if (answer.type === 'text') return { keys: typedKeys(ask, answer.text) };
  if (answer.type === 'action')
    return { keys: answer.id.startsWith(KEY) ? [Number(answer.id.slice(KEY.length))] : [] };
  const { id, count } = answer;
  const row = ask.rows?.find((candidate) => String(candidate.line) === id);
  switch (ask.kind) {
    case 'item':
      return { keys: [itemPick(Number(id))] };
    case 'pack': {
      if (chosen === null) return { chosen: Number(id) };
      if (!id.startsWith(ACT)) return { keys: [] };
      const key = id.slice(ACT.length);
      // Sil takes any key here as a command, with the keyset's meaning.
      return {
        keys: [
          ...(keyset === 0 ? [] : [KEYMAP_BYPASS]),
          key.charCodeAt(0),
          ...(NO_PICK.has(key) ? [] : [itemPick(chosen)]),
        ],
      };
    }
    case 'abilities':
      // A letter moves the cursor; Enter takes (or switches) the ability.
      return { keys: [id.charCodeAt(0), 13] };
    case 'points': {
      const line = ask.rows?.[Number(id)];
      if (!line) return { keys: [] };
      const added = line.added ?? 0;
      const most = line.most ?? 0;
      // A tap on the line itself adds one (or takes the only one back).
      const to = count ?? (added < most ? added + 1 : added === 1 ? 0 : added);
      return { keys: [pointsPick(Number(id), Math.max(0, Math.min(most, to)))] };
    }
    case 'options': {
      if (!row) return { keys: [] };
      const value = String(row.value ?? '');
      if (!/^\d/.test(value)) return { keys: [linePick(row.line!, 't'.charCodeAt(0))] };
      const now = value.endsWith('%') ? parseInt(value, 10) / 10 : Number(value);
      const steps = (count ?? Math.min(9, now + 1)) - now;
      if (!steps) return { keys: [] };
      const key = (steps > 0 ? 'y' : 'n').charCodeAt(0);
      return { keys: [linePick(row.line!, key), ...Array<number>(Math.abs(steps) - 1).fill(key)] };
    }
    case 'menu':
      if (!row) return { keys: [] };
      // Menus with a cursor take Enter on a line (smithing's letters mean something else on some);
      // numbered ones take the number.
      return ask.rows!.some((candidate) => candidate.current)
        ? { keys: [linePick(row.line!, 13)] }
        : { keys: [row.key!.charCodeAt(0)] };
    default:
      return { keys: id ? [id.charCodeAt(0)] : [] };
  }
}

/** What the game asks as buttons for the dock, for players who keep the menus as the game draws them. */
export function askChoices(ask: Ask): Choice[] {
  if (ask.kind === 'menu') {
    const cursor = ask.rows?.some((row) => row.current);
    return (ask.rows ?? [])
      .filter((row) => row.color !== TERM_L_DARK)
      .flatMap((row) =>
        row.key ? [{ key: row.key, label: row.name, ...(cursor ? { line: row.line } : {}) }] : [],
      );
  }
  if (ask.kind === 'item')
    return byPlace(ask.rows ?? [], 'pack').map((row) => ({
      key: row.key ?? '-',
      label: row.name,
      slot: row.slot,
    }));
  if (ask.kind === 'song' || ask.kind === 'skills' || ask.kind === 'abilities')
    return (ask.rows ?? []).flatMap((row) => (row.key ? [{ key: row.key, label: row.name }] : []));
  if (ask.kind === 'bane' || ask.kind === 'oath')
    return (ask.rows ?? []).flatMap((row) =>
      row.broken || (row.kills ?? 0) < Number(row.needs ?? 0) ? [] : [{ key: row.key!, label: row.name }],
    );
  return [];
}
