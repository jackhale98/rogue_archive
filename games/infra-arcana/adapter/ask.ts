// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What the game shows and asks (port/ask.cpp, as JSON), and the site's dialogs
 * for it. An answer becomes the game's own input: a list's entry is marked and
 * chosen in the game's list, whatever page of it the game shows.
 */
import type {
  GameSheet,
  GameSheetAction,
  GameSheetAnswer,
  GameSheetItem,
  TextRun,
} from '@rogue-archive/game-api';
import {
  SDLK,
  cmdEvent,
  keyEvent,
  pickEvent,
  plainLabel,
  specialLabel,
  textToEvents,
  type EngineEvent,
  type GameCmd,
} from './input.ts';
import { goesOn } from './history.ts';

/** A piece of text and its colour, as the game has them. */
export type Run = readonly [text: string, color: string];
export type Line = readonly Run[];

export interface AskItem {
  key?: string;
  label?: string;
  text?: readonly Line[];
  /** Traits: what they need; green where the character has it. */
  needs?: readonly Run[];
  /** Inventory. The id is the item's, the same on every screen. */
  id?: number;
  slot?: string;
  kind?: 'weapon' | 'armor' | 'head' | 'use' | 'other';
  throwable?: boolean;
  weight?: number;
  /** Spells. */
  cost?: string;
  skill?: string;
  domain?: string;
  shock?: string;
  affordable?: boolean;
  forgotten?: boolean;
  /** Options. */
  value?: string;
  /** High scores. */
  date?: string;
  bg?: string;
  level?: number;
  depth?: number;
  turns?: number;
  insanity?: number;
  win?: boolean;
  score?: number;
  latest?: boolean;
}

export interface Weapon {
  name: string;
  ranged: boolean;
  reach: number;
  /** Only firearms that take ammunition. */
  loaded?: number;
  max?: number;
  spare?: number;
}

export interface Hud {
  name: string;
  bg: string;
  hp: number;
  hpMax: number;
  sp: number;
  spMax: number;
  fervor?: number;
  fervorMax?: number;
  shock: number;
  insanity: number;
  level: number;
  /** Per cent of the way to the next level; missing at the last. */
  xp?: number;
  depth: number;
  turn: number;
  weight: number;
  armor: number;
  /** The game's own side panel: row, column, text. */
  panel: readonly (readonly [y: number, x: number, run: Run])[];
  props: readonly Run[];
  wpn?: Weapon;
  alt?: Weapon;
  lantern?: { on: boolean; turns: number };
  medical?: number;
  throwable: number;
  usable: number;
  /** Explosives and flares, which are lit by using them. */
  explosive?: number;
  thrown?: string;
  spells: number;
  /** The explosive that burns in the character's hand. */
  lit?: string;
}

export type Screen =
  | 'main'
  | 'background'
  | 'domain'
  | 'trait'
  | 'remove-trait'
  | 'name'
  | 'menu'
  | 'number'
  | 'note'
  | 'inventory'
  | 'spells'
  | 'manual'
  | 'page'
  | 'scores'
  | 'option-groups'
  | 'options'
  | 'minimap'
  | 'marker'
  | 'map'
  | 'other';

export interface Ask {
  /** A game is in progress. */
  playing: boolean;
  /** The player's input mode: the keys of the commands. */
  keys?: 'standard' | 'vi' | 'controller';
  /** Missing while the game is not waiting. */
  screen?: Screen;
  query?: 'yes-no' | 'dir' | 'more' | 'letter' | 'key';
  /** A yes-or-no question's third key. */
  special?: string;
  /** A direction may also be the character's own square. */
  center?: boolean;
  kind?: string;
  title?: string;
  text?: readonly Line[];
  items?: readonly AskItem[];
  /** The entry marked in the game's list. */
  y?: number;
  /** Whether Escape leaves the screen. */
  cancel?: boolean;
  /** The main menu: there is a game saved on stairs. */
  saved?: boolean;
  quote?: string;
  version?: string;
  /** Traits. */
  creation?: boolean;
  available?: boolean;
  others?: number;
  /** The inventory, spells: whether they can be used now, or only looked at. */
  allowed?: boolean;
  /** A name or a number. */
  value?: string;
  max?: number;
  min?: number;
  default?: number;
  /** The marker: its square, whether a creature is there, and other targets, nearest first. */
  mark?: readonly [number, number];
  creature?: boolean;
  targets?: readonly (readonly [number, number])[];
  hud?: Hud;
  /** The character's square, and the map's size. */
  at?: readonly [number, number];
  map?: readonly [number, number];
  centre?: boolean;
  foes?: number;
  adjacent?: number;
  inReach?: number;
  /** Those of them that have noticed the character. */
  aware?: number;
  /** Corpses within a kick's reach that will rise again. */
  rising?: number;
  item?: string;
  doors?: number;
  traps?: number;
  log?: readonly Line[];
  history?: { first: number; lines: readonly Run[] };
}

export function parseAsk(json: string | null): Ask | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Ask;
  } catch {
    return null;
  }
}

const CREATION = new Set<Screen | undefined>(['background', 'domain', 'trait', 'name']);

/**
 * Whether there is a character that would be lost: from the first choice to
 * the summary after death. The score list and the options belong to whatever
 * they were opened from.
 */
export function isInProgress(ask: Ask, before: boolean): boolean {
  if (ask.playing || CREATION.has(ask.screen)) return true;
  return ask.screen === 'main' ? false : before;
}

/** The game's ordinary text colour: left to the page, which knows its own background. */
const TEXT = '#c0c0c0';

export const runs = (line: Line): TextRun[] =>
  line.map(([text, color]) => (color === TEXT ? { text } : { text, color }));
export const plain = (line: Line): string => line.map(([text]) => text).join('');
const plainText = (lines: readonly Line[] | undefined): string =>
  (lines ?? []).map(plain).filter(Boolean).join(' ');

/** Lines without the empty ones around them. */
function trimmed(lines: readonly Line[]): readonly Line[] {
  const used = lines.map((line) => plain(line).trim() !== '');
  const first = used.indexOf(true);
  return first < 0 ? [] : lines.slice(first, used.lastIndexOf(true) + 1);
}

/**
 * A page with sentences one under another, which are not one paragraph: where
 * the next word would still have fitted, the game ended the line on purpose.
 */
function parted(lines: readonly Line[]): Line[] {
  const texts = lines.map((line) => plain(line).trimEnd());
  const width = Math.max(...texts.map((text) => text.length));
  const indent = (text: string) => text.length - text.trimStart().length;
  return lines.flatMap((line, i) => {
    const text = texts[i]!;
    const before = texts[i - 1];
    const isNew =
      !!before?.trim() &&
      /^\s*[A-Z]/.test(text) &&
      indent(before) === indent(text) &&
      before.length >= 44 &&
      before.length + 1 + text.trim().split(' ')[0]!.length <= width;
    return isNew ? [[], line] : [line];
  });
}

/** Text to read: a paragraph for each line that has any. The dialog spaces them itself. */
const prose = (lines: readonly Line[] | undefined): TextRun[][] =>
  (lines ?? []).filter((line) => plain(line).trim() !== '').map(runs);

// ---------------------------------------------------------------------------
// Answers

/**
 * Input over several of the game's screens: the next step is sent when the
 * game waits on the screen it is for, and the rest is dropped if it is not.
 */
export type Step =
  | { events: readonly EngineEvent[]; on?: Screen; kind?: string }
  /** Chooses the item with this id in the list on show. */
  | { item: number; on: Screen; kind?: string };

export type Reaction =
  | { steps: readonly Step[]; /** The dialog's page stays open. */ stay?: boolean }
  /** Another page of the dialog, without a word to the game. */
  | { page: Page | null };

/** A page the dialog adds to the game's own: one entry of a list, to read and use. */
export interface Page {
  /** The entry's item id, or its place in the list. */
  entry: number;
  screen: Screen;
}

const send = (...events: EngineEvent[]): Reaction => ({ steps: [{ events }] });
const ESCAPE = keyEvent(SDLK.ESCAPE);
const RETURN = keyEvent(SDLK.RETURN);

export interface Sheet {
  sheet: GameSheet;
  answer(answer: GameSheetAnswer): Reaction | null;
}

interface Local {
  page: Page | null;
  /** Taps on spells show what they do instead of casting them. */
  reading: boolean;
  /** Names to offer a new character. */
  names: readonly string[];
}

/** The next step of a plan, once the game waits again; null: the plan does not fit any more. */
export function stepEvents(step: Step, ask: Ask): readonly EngineEvent[] | null {
  // (A question asked over a screen is not that screen: only its own answer fits.)
  if (step.on && (ask.query || step.on !== ask.screen || (step.kind && step.kind !== ask.kind))) return null;
  if ('events' in step) return step.events;
  const index = (ask.items ?? []).findIndex((item) => item.id === step.item);
  return index < 0 ? null : [pickEvent(index)];
}

const command = (cmd: GameCmd): readonly EngineEvent[] => [cmdEvent(cmd)];

/** From the inventory: closes it, opens the game's own list for this command, and picks the item there. */
const withItem = (cmd: GameCmd, kind: string, id: number): Reaction => ({
  steps: [
    { events: [ESCAPE], on: 'inventory' },
    { events: command(cmd), on: 'map' },
    { item: id, on: 'inventory', kind },
  ],
});

// ---------------------------------------------------------------------------
// Sheets

const joined = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' · ');

function itemPage(ask: Ask, item: AskItem, index: number): Sheet {
  const id = item.id ?? 0;
  const items = ask.items ?? [];
  const emptySlot = (name: string) => items.findIndex((entry) => entry.slot === name && !entry.id);
  const usable = ask.allowed !== false;
  const actions: (GameSheetAction & { run: Reaction })[] = [];
  const add = (id: string, label: string, run: Reaction, extra: Partial<GameSheetAction> = {}) =>
    actions.push({ id, label, run, ...extra });
  // Enter on an entry of the game's inventory does the obvious thing with it.
  const obvious = send(pickEvent(index));
  if (usable && item.slot) {
    const off: Record<string, string> = { weapon: 'Put away', armor: 'Take off', head: 'Take off' };
    add('off', off[item.kind ?? ''] ?? 'Put away', obvious, { primary: true });
  } else if (usable && item.kind === 'weapon') {
    add('wield', 'Wield', obvious, { primary: true });
    const prepared = emptySlot('Ready');
    if (prepared >= 0)
      add('prepare', 'Make ready', {
        steps: [
          { events: [pickEvent(prepared)], on: 'inventory', kind: 'browse' },
          { item: id, on: 'inventory', kind: 'equip' },
        ],
      });
  } else if (usable && (item.kind === 'armor' || item.kind === 'head')) {
    add('wear', 'Wear', obvious, { primary: true });
  } else if (usable && item.kind === 'use') {
    add('use', 'Use', obvious, { primary: true });
  }
  if (usable && item.throwable) add('throw', 'Throw', withItem('throw_item', 'throw', id), { key: 't' });
  if (usable) add('drop', 'Drop', withItem('drop_item', 'drop', id), { key: 'd' });
  return {
    sheet: {
      id: '',
      title: item.label ?? '',
      subtitle: joined(item.slot, item.weight !== undefined && `${item.weight}% of the weight carried`),
      text: prose(item.text),
      actions: [...actions].reverse().map(({ run: _, ...action }) => action),
      cancel: 'Back',
    },
    answer(answer) {
      if (answer.type === 'cancel') return { page: null };
      if (answer.type !== 'action') return null;
      return actions.find((action) => action.id === answer.id)?.run ?? null;
    },
  };
}

function inventory(ask: Ask, local: Local): Sheet {
  const items = ask.items ?? [];
  const browse = ask.kind === 'browse';
  if (browse && local.page) {
    const index = items.findIndex((item) => item.id === local.page!.entry);
    if (index >= 0) return itemPage(ask, items[index]!, index);
  }
  const weight = ask.hud ? `Weight carried: ${ask.hud.weight}%` : '';
  return {
    sheet: {
      id: '',
      title: ask.title ?? '',
      subtitle: browse ? weight : undefined,
      items: items.map((item, index) => {
        const empty = !item.id;
        return {
          id: String(index),
          key: item.key || undefined,
          label: item.label ?? 'Nothing',
          detail:
            joined(
              item.slot,
              item.weight !== undefined && `weight ${item.weight}%`,
              empty && browse && ask.allowed !== false && 'choose something',
            ) || undefined,
          ...(browse ? { group: item.slot ? 'In use' : 'Carried' } : {}),
          current: index === ask.y,
          ...(empty && (!browse || ask.allowed === false) ? { disabled: 'Nothing there' } : {}),
        };
      }),
      ...(items.length ? {} : { text: ['Nothing suits.'] }),
      select: 'one',
      cancel: ask.cancel === false ? null : browse ? 'Close' : 'Cancel',
      size: browse ? 'full' : 'list',
    },
    answer(answer) {
      if (answer.type === 'cancel') return send(ESCAPE);
      if (answer.type !== 'item') return null;
      const item = items[Number(answer.id)];
      if (browse && item?.id) return { page: { entry: item.id, screen: 'inventory' } };
      return send(pickEvent(Number(answer.id)));
    },
  };
}

/** A choice of a new character, or a trait: the list, and a page for each entry to read and take. */
function choice(ask: Ask, local: Local, take: (item: AskItem) => string): Sheet {
  const items = ask.items ?? [];
  const canTake = ask.available !== false;
  const page = local.page?.screen === ask.screen ? items[local.page!.entry] : undefined;
  if (page) {
    const index = local.page!.entry;
    const needs = page.needs?.length
      ? [
          [
            { text: 'Needs: ' },
            ...page.needs.flatMap(([text, color], i) => [...(i ? [{ text: ', ' }] : []), { text, color }]),
          ],
        ]
      : [];
    return {
      sheet: {
        id: '',
        title: page.label ?? '',
        text: [...prose(page.text), ...needs],
        actions: canTake ? [{ id: 'take', label: take(page), primary: true, key: 'Enter' }] : [],
        cancel: 'Back',
        size: 'full',
      },
      answer(answer) {
        if (answer.type === 'cancel') return { page: null };
        return answer.type === 'action' ? send(pickEvent(index)) : null;
      },
    };
  }
  const isTrait = ask.screen === 'trait' || ask.screen === 'remove-trait';
  const actions: GameSheetAction[] =
    ask.screen === 'trait'
      ? [
          ...(ask.creation ? [] : [{ id: 'character', label: 'Character', key: 'i' }]),
          ...((ask.others ?? 0) > 0 || !canTake
            ? [
                {
                  id: 'others',
                  label: canTake ? `Not available yet (${ask.others})` : 'Available traits',
                  key: 'Tab',
                },
              ]
            : []),
        ]
      : [];
  return {
    sheet: {
      id: '',
      title: ask.title ?? '',
      items: items.map((item, index) => ({
        id: String(index),
        key: item.key || undefined,
        label: item.label ?? '',
        detail: isTrait ? plainText(item.text) : undefined,
        current: index === ask.y,
      })),
      ...(items.length ? {} : { text: ['There are none.'] }),
      select: 'one',
      actions,
      cancel: ask.cancel === false ? null : 'Back',
      size: 'full',
    },
    answer(answer) {
      switch (answer.type) {
        case 'cancel':
          return send(ESCAPE);
        case 'item':
          return { page: { entry: Number(answer.id), screen: ask.screen! } };
        case 'action':
          return send(answer.id === 'others' ? keyEvent(SDLK.TAB) : keyEvent('i'));
        default:
          return null;
      }
    },
  };
}

/** The options that do nothing here: there is no window, tile set, font or sound. */
const NO_OPTIONS =
  /^(Use tile set|Font|Fullscreen|Use hardware acceleration|Video scale factor|Double click fullscreen)$/;
/** Changed a step at a time, up and down; Enter, as a tap, would only go up (src/config.cpp). */
const STEPPED = /^Brightness$/;

function options(ask: Ask, local: Local): Sheet {
  const items = ask.items ?? [];
  /** The game draws a slider before the number. */
  const valueOf = (item: AskItem) => (item.value ?? '').replace(/^[-|]+ /, '');
  const page = local.page?.screen === 'options' ? items[local.page.entry] : undefined;
  if (page) {
    const down = local.page!.entry - (ask.y ?? 0);
    const there = Array.from({ length: Math.abs(down) }, () => keyEvent(down > 0 ? SDLK.DOWN : SDLK.UP));
    return {
      sheet: {
        id: '',
        title: page.label ?? '',
        text: [...prose(page.text), [{ text: valueOf(page) }]],
        actions: [
          { id: 'less', label: 'Darker', key: '←' },
          { id: 'more', label: 'Brighter', key: '→' },
        ],
        cancel: 'Back',
        size: 'question',
      },
      answer(answer) {
        if (answer.type === 'cancel') return { page: null };
        if (answer.type !== 'action') return null;
        const change = keyEvent(answer.id === 'less' ? SDLK.LEFT : SDLK.RIGHT);
        return { steps: [{ events: [...there, change] }], stay: true };
      },
    };
  }
  return {
    sheet: {
      id: '',
      title: ask.title ?? 'Options',
      items: items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !NO_OPTIONS.test(item.label ?? ''))
        .map(({ item, index }) => ({
          id: String(index),
          label: item.label ?? '',
          detail: [
            { text: valueOf(item), color: '#ffffff' },
            ...prose(item.text).flatMap((line) => [{ text: '\n' }, ...line.map(({ text }) => ({ text }))]),
          ],
          current: index === ask.y,
        })),
      select: 'one',
      cancel: 'Back',
      size: 'full',
    },
    answer(answer) {
      if (answer.type === 'cancel') return send(ESCAPE);
      if (answer.type !== 'item') return null;
      const index = Number(answer.id);
      return STEPPED.test(items[index]?.label ?? '')
        ? { page: { entry: index, screen: 'options' } }
        : send(pickEvent(index));
    },
  };
}

function keyed(
  title: string,
  items: readonly GameSheetItem[],
  extra: Partial<GameSheet>,
  index: (id: string) => EngineEvent,
): Sheet {
  return {
    sheet: { id: '', title, items, select: 'one', cancel: 'Back', ...extra },
    answer(answer) {
      if (answer.type === 'cancel') return send(ESCAPE);
      return answer.type === 'item' ? send(index(answer.id)) : null;
    },
  };
}

function mainMenu(ask: Ask): Sheet {
  const entries: [string, string, string?][] = [
    ...(ask.saved
      ? [['r', 'Resurrect', 'Go on with the game saved on the stairs'] as [string, string, string]]
      : []),
    ['n', 'New journey'],
    ['t', 'Tome of Wisdom', 'How to play'],
    ['o', 'Options'],
    ['g', 'Graveyard', 'High scores'],
  ];
  return keyed(
    'Infra Arcana',
    entries.map(([key, label, detail], index) => ({ id: key, key, label, detail, current: index === 0 })),
    {
      subtitle: ask.version,
      text: ask.quote ? [`“${ask.quote}”`] : undefined,
      cancel: null,
      size: 'full',
    },
    (id) => keyEvent(id),
  );
}

function scores(ask: Ask): Sheet {
  const items = ask.items ?? [];
  return keyed(
    ask.title ?? 'High scores',
    items.map((item, index) => ({
      id: String(index),
      label: `${item.score} · ${item.label}, ${item.bg}`,
      detail: joined(
        item.win ? 'Won' : `Depth ${item.depth}`,
        `level ${item.level}`,
        `${item.turns} turns`,
        `${item.insanity}% insane`,
        item.date,
      ),
      current: item.latest,
    })),
    { ...(items.length ? {} : { text: ['No one yet.'] }), cancel: 'Close', size: 'full' },
    (id) => pickEvent(Number(id)),
  );
}

function spells(ask: Ask, local: Local): Sheet {
  const items = ask.items ?? [];
  const page = local.page?.screen === 'spells' ? items[local.page.entry] : undefined;
  const about = (item: AskItem) =>
    joined(
      item.cost,
      item.shock && `shock ${item.shock}`,
      item.skill && `skill ${item.skill}`,
      item.domain,
      item.forgotten && 'forgotten',
    );
  const canCast = ask.allowed !== false;
  if (page) {
    const index = local.page!.entry;
    return {
      sheet: {
        id: '',
        title: page.label ?? '',
        subtitle: about(page),
        text: prose(page.text),
        actions: canCast ? [{ id: 'cast', label: 'Cast', key: page.key || undefined, primary: true }] : [],
        cancel: 'Back',
      },
      answer(answer) {
        if (answer.type === 'cancel') return { page: null };
        return answer.type === 'action' ? send(pickEvent(index)) : null;
      },
    };
  }
  const reading = local.reading || !canCast;
  return {
    sheet: {
      id: '',
      title: reading && canCast ? 'Read about a spell' : (ask.title ?? 'Spells'),
      items: items.map((item, index) => ({
        id: String(index),
        key: item.key || undefined,
        label: item.label ?? '',
        detail: joined(about(item), item.affordable === false && 'more than you have') || undefined,
        current: index === ask.y,
      })),
      select: 'one',
      actions: canCast ? [{ id: 'reading', label: reading ? 'Cast a spell' : 'Read about a spell' }] : [],
      cancel: 'Close',
    },
    answer(answer) {
      switch (answer.type) {
        case 'cancel':
          return send(ESCAPE);
        case 'item':
          return reading
            ? { page: { entry: Number(answer.id), screen: 'spells' } }
            : send(pickEvent(Number(answer.id)));
        case 'action':
          return { page: { entry: -1, screen: 'spells' } };
        default:
          return null;
      }
    },
  };
}

/** The message history with the texts the game cut into lines whole again. */
function whole(lines: readonly Line[]): Line[] {
  const texts: Run[] = [];
  let before: Run | undefined;
  for (const [run] of lines) {
    if (!run) continue;
    const last = texts.at(-1);
    if (last && goesOn(before, run)) texts[texts.length - 1] = [`${last[0]} ${run[0]}`, last[1]];
    else texts.push(run);
    before = run;
  }
  return texts.map((run) => [run]);
}

/** Pages whose columns line up. */
const TABLES = new Set(['character', 'summary', 'score', 'manual']);

function reading(ask: Ask): Sheet {
  const table = TABLES.has(ask.kind ?? '');
  const isNote = ask.screen === 'note';
  const text = table
    ? (ask.kind === 'manual' ? trimmed(ask.text ?? []) : parted(trimmed(ask.text ?? []))).map(runs)
    : prose(ask.kind === 'messages' ? whole(ask.text ?? []) : ask.text);
  return {
    sheet: {
      id: '',
      title: ask.title || (ask.kind === 'win' ? 'The end' : ''),
      text,
      preformatted: table,
      cancel: isNote || ask.kind === 'win' ? 'Continue' : 'Close',
      size: isNote ? 'list' : 'full',
    },
    // The game takes Escape wherever it says "space/esc to continue" (popup.cpp).
    answer: (answer) => (answer.type === 'cancel' ? send(ESCAPE) : null),
  };
}

function typed(ask: Ask, local: Local): Sheet {
  const numeric = ask.screen === 'number';
  const value = String(numeric ? (ask.value ?? '') : (ask.value ?? ''));
  const suggestions = numeric
    ? [...new Set([1, ask.default, ask.max])]
        .filter((entry): entry is number => entry !== undefined && entry > 0 && entry <= (ask.max ?? entry))
        .map(String)
    : local.names;
  return {
    sheet: {
      id: '',
      title: ask.title || (numeric ? 'How many?' : ''),
      text: prose(ask.text),
      input: {
        label: numeric ? `From ${ask.min} to ${ask.max}` : 'Name',
        value: numeric ? value || String(ask.default ?? '') : value,
        numeric,
        maxLength: numeric ? String(ask.max ?? 0).length : ask.max,
        suggestions,
        submit: numeric ? 'OK' : 'Begin',
      },
      cancel: numeric ? 'Cancel' : 'Back',
      size: 'question',
    },
    answer(answer) {
      if (answer.type === 'cancel') return send(ESCAPE);
      if (answer.type !== 'text') return null;
      const text = numeric
        ? answer.text.replace(/\D/g, '')
        : answer.text.replace(/[^A-Za-z0-9 ]/g, '').trim();
      return send(
        ...Array.from({ length: value.length }, () => keyEvent(SDLK.BACKSPACE)),
        ...textToEvents(text),
        RETURN,
      );
    },
  };
}

/** A question on the map, with the message lines it was asked in. */
function yesNo(ask: Ask): Sheet {
  const question = (ask.log ?? [])
    .map((line) =>
      plain(line)
        .replace(/\s*\[[^\]]*\]/g, '')
        .trim(),
    )
    .filter(Boolean);
  return {
    sheet: {
      id: '',
      title: question.at(-1) ?? 'Well?',
      text: question.slice(0, -1),
      actions: [
        ...(ask.special ? [{ id: ask.special, label: specialLabel(ask.special), key: ask.special }] : []),
        { id: 'y', label: 'Yes', key: 'y', primary: true },
      ],
      cancel: 'No',
      size: 'question',
    },
    answer: (answer) =>
      answer.type === 'action'
        ? send(keyEvent(answer.id))
        : answer.type === 'cancel'
          ? send(keyEvent('n'))
          : null,
  };
}

function menu(ask: Ask): Sheet {
  const items = ask.items ?? [];
  const text = prose(ask.text);
  return {
    sheet: {
      id: '',
      title:
        ask.title || (items.some((item) => /ome of Wisdom/.test(item.label ?? '')) ? 'Game menu' : 'Choose'),
      text,
      items: items.map((item, index) => ({
        id: String(index),
        key: item.key || undefined,
        label: plainLabel(item.label),
        current: index === ask.y,
      })),
      select: 'one',
      cancel: ask.cancel ? 'Cancel' : null,
      size: items.length <= 4 && plainText(ask.text).length < 400 ? 'question' : 'list',
    },
    answer(answer) {
      if (answer.type === 'cancel') return send(ESCAPE);
      return answer.type === 'item' ? send(pickEvent(Number(answer.id))) : null;
    },
  };
}

/** The dialog for what the game asks; null: the map (or its own drawing) answers it. */
export function askSheet(ask: Ask, local: Local): Sheet | null {
  if (ask.query === 'yes-no') return yesNo(ask);
  switch (ask.screen) {
    case 'main':
      return mainMenu(ask);
    case 'background':
      return choice(
        ask,
        local,
        (item) => `Be ${/^[AEIOU]/.test(item.label ?? '') ? 'an' : 'a'} ${item.label}`,
      );
    case 'domain':
      return choice(ask, local, () => 'Choose this');
    case 'trait':
      return choice(ask, local, () => 'Take this trait');
    case 'remove-trait':
      return choice(ask, local, () => 'Lose this trait');
    case 'name':
    case 'number':
      return typed(ask, local);
    case 'menu':
      return menu(ask);
    case 'note':
    case 'page':
      return reading(ask);
    case 'inventory':
      return inventory(ask, local);
    case 'spells':
      return spells(ask, local);
    case 'manual':
      return keyed(
        ask.title ?? '',
        (ask.items ?? []).map((item, index) => ({
          id: String(index),
          key: item.key || undefined,
          label: item.label ?? '',
          current: index === ask.y,
        })),
        { cancel: 'Close', size: 'full' },
        (id) => pickEvent(Number(id)),
      );
    case 'scores':
      return scores(ask);
    case 'option-groups':
      return keyed(
        'Options',
        [
          { id: 'g', key: 'g', label: 'Gameplay' },
          { id: 'i', key: 'i', label: 'Input' },
          { id: 'v', key: 'v', label: 'Video' },
        ],
        {},
        (id) => keyEvent(id),
      );
    case 'options':
      return options(ask, local);
    default:
      return null;
  }
}
