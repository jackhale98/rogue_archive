// SPDX-License-Identifier: BSD-3-Clause
/**
 * What Rogue is waiting for, as port/rogue-archive.c describes it at every
 * wait, and the dialogs made from it.
 *
 * The description comes from Rogue's own data (the pack, the options, the
 * tables of potions and monsters), so a list is whole and every item has its
 * letter. An answer becomes the keys Rogue reads; Rogue decides what follows.
 */
import type { GameSheet, GameSheetAnswer, GameSheetItem } from '@rogue-archive/game-api';
import { findCommand, type RogueContext } from './input.ts';

/** An item of the pack, named as the inventory names it. */
export interface PackItem {
  /** Its letter. */
  key: string;
  /** Rogue's symbol for its class: ! ? : ) ] , = / */
  type: string;
  count: number;
  name: string;
  /** In use: the weapon in hand, the armour worn, the ring on a hand. */
  used?: 'weapon' | 'armor' | 'left' | 'right';
  /** The player knows what it is. */
  known?: boolean;
  /** The prompt asks for this kind of thing. */
  suits?: boolean;
  /** Made to be thrown or shot. */
  missile?: boolean;
  /** Fits the bow in hand. */
  shot?: boolean;
  /** Needs a bow in hand to be worth throwing. */
  needsBow?: boolean;
}

export interface RogueOption {
  id: string;
  label: string;
  value: boolean | number | string;
}

interface Base {
  /** New each time Rogue starts asking. */
  serial: number;
}

export type RogueScreen =
  | ({
      kind: 'map';
      pack: PackItem[];
      /** A repeat count is being typed. */
      count?: boolean;
      blind?: boolean;
      confused?: boolean;
      hallucinating?: boolean;
      held?: boolean;
      floating?: boolean;
      hasted?: boolean;
      seenStairs?: boolean;
    } & Partial<Base>)
  | ({ kind: 'busy' | 'more' | 'overlay' | 'direction' | 'text'; message?: string } & Base)
  /** A list Rogue draws itself: the pack (from `i`: "map"; from an item prompt's `*`: "item"), the discoveries. */
  | ({ kind: 'page'; of: string; pack?: PackItem[] } & Base)
  | ({ kind: 'item'; purpose: string; insist?: boolean; pack: PackItem[]; message?: string } & Base)
  | ({ kind: 'inventory' | 'hand'; pack: PackItem[] } & Base)
  | ({ kind: 'discoveries'; discoveries: { type: string; name: string; known?: boolean }[] } & Base)
  | ({ kind: 'help'; help: { code: number; keys: string; text: string; listed?: boolean }[] } & Base)
  | ({ kind: 'symbol'; monsters: string[] } & Base)
  | ({ kind: 'options'; asking: '' | 'yes-no' | 'style' | 'text'; options: RogueOption[] } & Base)
  | ({ kind: 'name'; thing: string; was: string; message?: string } & Base)
  | ({ kind: 'save' | 'quit'; message?: string } & Base)
  | ({ kind: 'won'; lines: string[] } & Base)
  | ({
      kind: 'end';
      /** 0 killed, 1 quit, 2 won, 3 killed with the Amulet. */
      flags: number;
      gold: number;
      level: number;
      maxLevel: number;
      name: string;
      killer?: string;
      lines?: string[];
    } & Base);

export type ScreenKind = RogueScreen['kind'];

/** What the dock is for. `page`: a window of text is in front (state.overlay). */
export function contextOf(screen: RogueScreen | null, waiting: boolean, page: boolean): RogueContext {
  if (!waiting || !screen) return 'busy';
  switch (screen.kind) {
    case 'busy':
    case 'map':
    case 'more':
    case 'direction':
    case 'item':
    case 'hand':
    case 'symbol':
      return screen.kind;
    case 'overlay':
    case 'page':
    case 'inventory':
    case 'won':
      return 'menu';
    case 'help':
    case 'discoveries':
      return page ? 'menu' : screen.kind;
    case 'options':
      return screen.asking === '' ? 'menu' : screen.asking === 'text' ? 'text' : 'options';
    case 'name':
    case 'text':
      return 'text';
    case 'save':
    case 'quit':
      return 'yesno';
    case 'end':
      return 'enter';
  }
}

const ESCAPE = 27;
const ENTER = 13;
const SPACE = 32;
const codes = (text: string) => [...text].map((char) => char.charCodeAt(0));

/** Rogue's classes of things, in the order an inventory reads best. */
const CLASSES: readonly [string, string][] = [
  [')', 'Weapons'],
  [']', 'Armor'],
  ['=', 'Rings'],
  ['!', 'Potions'],
  ['?', 'Scrolls'],
  ['/', 'Wands and staffs'],
  [':', 'Food'],
  [',', 'Amulet'],
];
const classRank = (type: string) => CLASSES.findIndex(([symbol]) => symbol === type);
const className = (type: string) => CLASSES[classRank(type)]?.[1] ?? 'Other';
const byClass = (items: readonly PackItem[]) =>
  [...items].sort((a, b) => classRank(a.type) - classRank(b.type));

const USED = {
  weapon: 'in hand',
  armor: 'being worn',
  left: 'on your left hand',
  right: 'on your right hand',
} as const;

/** What can be done with an item: command ids, the likely one first. */
export function itemUses(item: PackItem): string[] {
  // Weapons and armour take a name whether known or not; a known potion does not.
  const call = item.known && !')]'.includes(item.type) ? [] : ['call'];
  switch (item.type) {
    case ':':
      return ['eat', 'throw', 'drop'];
    case '!':
      return ['quaff', 'throw', 'drop', ...call];
    case '?':
      return ['read', 'drop', ...call];
    case '/':
      return ['zap', 'drop', ...call];
    case '=':
      return [item.used ? 'remove-ring' : 'put-on', 'drop', ...call];
    case ']':
      return [item.used ? 'take-off' : 'wear', 'drop', ...call];
    case ',':
      return ['drop'];
    default:
      // Rogue does not throw or wield what is already in hand.
      if (item.used) return ['drop', ...call];
      return item.missile ? ['throw', 'wield', 'drop', ...call] : ['wield', 'throw', 'drop', ...call];
  }
}

/** What a sheet shows beyond Rogue's own screen: the item picked, options changed but not yet sent. */
export interface SheetView {
  serial: number;
  picked?: string;
  options?: Record<string, RogueOption['value']>;
  editing?: string;
}

/** What an answer does: keys for Rogue, an item command (answered with its letter), or another view. */
export type SheetResult =
  { keys: number[]; use?: { command: string; item: PackItem } } | { view: SheetView } | null;

const packRow = (item: PackItem, extra: Partial<GameSheetItem> = {}): GameSheetItem => ({
  id: item.key,
  key: item.key,
  label: item.name,
  ...(item.used && !extra.disabled ? { detail: USED[item.used] } : {}),
  ...extra,
});

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const ITEM_TITLES: Record<string, string> = {
  call: 'Name what?',
  'zap with': 'Zap which wand or staff?',
  read: 'Read which scroll?',
  quaff: 'Quaff which potion?',
  'put on': 'Put on which ring?',
};

/** Purposes where anything in the pack can be an answer, though Rogue lists one class. */
const TAKES_ANYTHING = new Set(['throw', 'wield']);
/** Purposes for which Rogue refuses what is already in use ("That's already in use"). */
const NOT_IN_USE = new Set(['throw', 'wield', 'wear', 'put on']);

/** Options the start screen decides (the character's name and savefile), or that only matter to drawn lists. */
const HIDDEN_OPTIONS = new Set(['name', 'file', 'inven']);

/** Symbols and what Rogue says they are (command.c identify()). */
const SYMBOLS: Record<string, string> = {
  '|': 'wall of a room',
  '-': 'wall of a room',
  '*': 'gold',
  '%': 'a staircase',
  '+': 'door',
  '.': 'room floor',
  '@': 'you',
  '#': 'passage',
  '^': 'trap',
  '!': 'potion',
  '?': 'scroll',
  ':': 'food',
  ')': 'weapon',
  ']': 'armor',
  ',': 'the Amulet of Yendor',
  '=': 'ring',
  '/': 'wand or staff',
};
export const IDENTIFIED_SYMBOLS = SYMBOLS;

const isPrompt = (line: string) =>
  /^(--Press space to continue--|\[Press return to continue\])$/.test(line.trim());

function pageLines(lines: readonly string[]): string[] {
  const text = lines.filter((line) => !isPrompt(line));
  while (text.length && !text[0]!.trim()) text.shift();
  while (text.length && !text.at(-1)!.trim()) text.pop();
  return text;
}

/**
 * The dialog for what Rogue is asking or showing, or null when it is played
 * on the map (moving, directions, --More--, detected things).
 * `symbols`: the different symbols on the map now, for "What is this?".
 */
export function sheetFor(
  screen: RogueScreen,
  view: SheetView | null = null,
  symbols: readonly string[] = [],
): GameSheet | null {
  if (view && view.serial !== screen.serial) view = null;
  const id = `${screen.kind}-${screen.serial ?? 0}`;
  switch (screen.kind) {
    case 'inventory': {
      const picked = screen.pack.find((item) => item.key === view?.picked);
      if (picked) {
        const [first, ...rest] = itemUses(picked);
        const action = (command: string, primary = false) => {
          const found = findCommand(command);
          const label = command === 'call' ? 'Name it' : (found?.shortLabel ?? command);
          return { id: command, label, key: found?.shortcut, ...(primary ? { primary } : {}) };
        };
        return {
          id: `${id}-${picked.key}`,
          title: picked.name,
          subtitle: picked.used ? USED[picked.used] : className(picked.type),
          actions: [action(first!, true), ...rest.map((command) => action(command))],
          cancel: 'Back to the pack',
          size: 'question',
        };
      }
      return {
        id,
        title: 'Pack',
        subtitle: `${screen.pack.length} ${screen.pack.length === 1 ? 'thing' : 'things'}`,
        items: byClass(screen.pack).map((item) => packRow(item, { group: className(item.type) })),
        select: 'one',
        cancel: 'Close',
      };
    }
    case 'item': {
      const { purpose } = screen;
      const suited = byClass(screen.pack.filter((item) => item.suits));
      const others = TAKES_ANYTHING.has(purpose) ? byClass(screen.pack.filter((item) => !item.suits)) : [];
      const several = suited.some((item) => item.type !== suited[0]?.type);
      const missileRank = (item: PackItem) => (item.shot ? 0 : item.missile && !item.needsBow ? 1 : 2);
      const throwing = purpose === 'throw';
      if (throwing) suited.sort((a, b) => missileRank(a) - missileRank(b));
      const row = (item: PackItem, group?: string) =>
        packRow(item, {
          ...(group ? { group } : {}),
          ...(throwing && item.missile && !item.used
            ? { detail: item.shot ? 'for the bow in hand' : item.needsBow ? 'needs the bow in hand' : '' }
            : {}),
          ...(item.used && NOT_IN_USE.has(purpose) ? { disabled: capital(USED[item.used]) } : {}),
        });
      const items = [
        ...suited.map((item) =>
          row(item, several ? className(item.type) : others.length ? className(suited[0]!.type) : undefined),
        ),
        ...others.map((item) => row(item, 'Other things')),
      ];
      const title = ITEM_TITLES[purpose] ?? `${capital(purpose)} what?`;
      if (items.length === 0)
        return {
          id,
          title,
          text: [`You have nothing to ${purpose === 'zap with' ? 'zap' : purpose}.`],
          // Rogue asks an identify scroll's question until it is told to look ("*").
          ...(screen.insist ? { actions: [{ id: 'nothing', label: 'OK', primary: true }] } : {}),
          cancel: screen.insist ? null : 'Close',
          size: 'question',
        };
      return {
        id,
        title,
        items,
        select: 'one',
        cancel: screen.insist ? null : 'Cancel',
      };
    }
    case 'hand': {
      const on = (hand: 'left' | 'right') => screen.pack.find((item) => item.used === hand)?.name;
      const removing = Boolean(on('left') ?? on('right'));
      return {
        id,
        title: removing ? 'Remove which ring?' : 'Which hand?',
        items: [
          { id: 'l', key: 'l', label: 'Left hand', ...(removing ? { detail: on('left') ?? '' } : {}) },
          { id: 'r', key: 'r', label: 'Right hand', ...(removing ? { detail: on('right') ?? '' } : {}) },
        ],
        select: 'one',
        cancel: 'Cancel',
        size: 'question',
      };
    }
    case 'discoveries':
      return {
        id,
        title: 'Discoveries',
        ...(screen.discoveries.length
          ? {
              items: byClass(
                screen.discoveries.map((entry) => ({ ...entry, key: '', count: 1 })) as PackItem[],
              ).map((entry, index) => ({
                id: String(index),
                label: entry.name,
                group: className(entry.type),
                ...(entry.known ? {} : { detail: 'your own name for it' }),
              })),
            }
          : { text: ["You haven't discovered anything yet."] }),
        select: 'none',
        cancel: 'Close',
      };
    case 'help':
      return {
        id,
        title: 'Commands',
        subtitle: 'Tap one to use it.',
        items: screen.help
          .filter(
            (entry) =>
              entry.listed && entry.code !== 0 && !'?!'.includes(entry.keys) && entry.code !== ESCAPE,
          )
          .map((entry) => {
            // "<dir>\tthrow something": the key is followed by a direction.
            const [before, after] = entry.text.split('\t');
            const directed = after !== undefined;
            return {
              id: String(entry.code),
              key: entry.keys,
              label: capital((directed ? after : before!).trim()),
              ...(directed ? { detail: 'then a direction' } : {}),
            };
          }),
        select: 'one',
        cancel: 'Close',
      };
    case 'symbol': {
      const names = symbols
        .map((symbol) => ({
          symbol,
          monster: /[A-Z]/.test(symbol),
          name: /[A-Z]/.test(symbol)
            ? (screen.monsters[symbol.charCodeAt(0) - 65] ?? '')
            : (SYMBOLS[symbol] ?? ''),
        }))
        .filter((entry) => entry.name)
        .sort((a, b) => Number(b.monster) - Number(a.monster));
      return {
        id,
        title: 'On the map',
        items: names.map(({ symbol, monster, name }) => ({
          id: symbol,
          key: symbol,
          label: capital(name),
          group: monster ? 'Monsters' : 'Things',
        })),
        select: 'none',
        cancel: 'Close',
      };
    }
    case 'options': {
      const value = (option: RogueOption) => view?.options?.[option.id] ?? option.value;
      const editing = screen.options.find((option) => option.id === view?.editing);
      if (editing)
        return {
          id: `${id}-${editing.id}`,
          title: editing.label,
          input: { label: editing.label, value: String(value(editing)), maxLength: 49, submit: 'Set' },
          cancel: 'Back to the options',
          size: 'question',
        };
      return {
        id,
        title: 'Options',
        items: screen.options
          .filter((option) => !HIDDEN_OPTIONS.has(option.id))
          .map((option) => {
            const now = value(option);
            return {
              id: option.id,
              label: option.label,
              detail: now === true ? 'On' : now === false ? 'Off' : String(now),
            };
          }),
        select: 'one',
        actions: [{ id: 'done', label: 'Done', primary: true }],
        cancel: 'Cancel',
      };
    }
    case 'name':
      return {
        id,
        title: screen.thing ? `Name the ${screen.thing.replace(/^(an?|the|some|\d+) /i, '')}` : 'Name it',
        input: {
          label: 'What do you want to call it?',
          value: screen.was,
          maxLength: 49,
          submit: 'Name it',
        },
        cancel: 'No name',
        size: 'question',
      };
    case 'text':
      return {
        id,
        title: 'Save file',
        input: { label: 'File name', maxLength: 49 },
        cancel: 'Cancel',
        size: 'question',
      };
    case 'save': {
      const replace = /^File exists/i.test(screen.message ?? '');
      return {
        id: replace ? `${id}-replace` : id,
        title: replace ? 'Replace the saved game?' : 'Save and stop playing?',
        text: [
          replace
            ? 'There is already a file with this name.'
            : 'The game ends here and waits on the start screen until you continue it.',
        ],
        actions: [{ id: 'y', label: replace ? 'Replace' : 'Save', key: 'y', primary: true }],
        cancel: 'Keep playing',
        size: 'question',
      };
    }
    case 'quit':
      return {
        id,
        title: 'Really quit?',
        text: ['Quitting gives this character up for good. To play on later, use Save instead.'],
        actions: [{ id: 'y', label: 'Quit', key: 'y', destructive: true }],
        cancel: 'Keep playing',
        size: 'question',
      };
    case 'won':
      return {
        id,
        title: 'You made it',
        text: pageLines(screen.lines),
        preformatted: true,
        cancel: 'Continue',
        size: 'full',
      };
    case 'end': {
      const gold = `${screen.gold} gold`;
      if (screen.flags === 2)
        return {
          id,
          title: 'You sell your loot',
          subtitle: `${gold} in all`,
          text: pageLines(screen.lines ?? []),
          preformatted: true,
          cancel: 'Continue',
          size: 'full',
        };
      if (screen.flags === 1)
        return {
          id,
          title: 'You quit',
          text: [`${screen.name} leaves level ${screen.level} with ${gold}.`],
          cancel: 'Continue',
          size: 'question',
        };
      return {
        id,
        title: 'You died',
        subtitle: `Killed by ${screen.killer ?? 'the dungeon'}`,
        text: [
          `${screen.name} died on level ${screen.level} with ${gold}.`,
          ...(screen.flags === 3 ? ['The Amulet of Yendor stays in the dungeon.'] : []),
          ...(screen.maxLevel > screen.level ? [`Deepest level: ${screen.maxLevel}.`] : []),
        ],
        cancel: 'Continue',
        size: 'question',
      };
    }
    default:
      return null;
  }
}

/** Text as get_str() reads it: printable, and no first character it takes as a command. */
function typed(text: string, inOptions = false): number[] {
  const clean = [...text].filter((char) => char >= ' ' && char <= '~').join('');
  return codes(
    clean
      .replace(inOptions ? /^[-~]+/ : /^~+/, '')
      .trim()
      .slice(0, 49),
  );
}

/** The keys that go through Rogue's options once, changing those in `values`. */
export function optionKeys(
  options: readonly RogueOption[],
  values: Readonly<Record<string, RogueOption['value']>>,
): number[] {
  const keys = options.flatMap((option) => {
    const value = values[option.id];
    if (value === undefined || value === option.value) return [ENTER];
    if (typeof value === 'boolean') return codes(value ? 't' : 'f');
    if (typeof value === 'number') return codes('osc'[value] ?? '\r');
    return [...typed(value, true), ENTER];
  });
  return [...keys, SPACE];
}

/** What the player's answer to a sheet means for Rogue. */
export function answerSheet(
  screen: RogueScreen,
  view: SheetView | null,
  answer: GameSheetAnswer,
): SheetResult {
  const serial = screen.serial ?? 0;
  if (view && view.serial !== serial) view = null;
  switch (screen.kind) {
    case 'inventory': {
      const picked = screen.pack.find((item) => item.key === view?.picked);
      if (picked) {
        if (answer.type === 'action' && itemUses(picked).includes(answer.id))
          return { keys: [ESCAPE], use: { command: answer.id, item: picked } };
        return answer.type === 'cancel' ? { view: { serial } } : null;
      }
      if (answer.type === 'item') return { view: { serial, picked: answer.id } };
      return answer.type === 'cancel' ? { keys: [ESCAPE] } : null;
    }
    case 'item':
      if (answer.type === 'item') return { keys: codes(answer.id) };
      if (answer.type === 'action') return { keys: codes('*') };
      return answer.type === 'cancel' ? { keys: [ESCAPE] } : null;
    case 'hand':
      if (answer.type === 'item') return { keys: codes(answer.id) };
      return { keys: [ESCAPE] };
    case 'help':
      if (answer.type === 'item') return { keys: [ESCAPE, Number(answer.id)] };
      return { keys: [ESCAPE] };
    case 'discoveries':
    case 'symbol':
      return { keys: [ESCAPE] };
    case 'options': {
      const options = view?.options ?? {};
      if (view?.editing) {
        if (answer.type === 'text')
          return { view: { serial, options: { ...options, [view.editing]: answer.text } } };
        return { view: { serial, options } };
      }
      if (answer.type === 'action') return { keys: optionKeys(screen.options, options) };
      if (answer.type === 'cancel') return { keys: [ESCAPE, SPACE] };
      if (answer.type !== 'item') return null;
      const option = screen.options.find((candidate) => candidate.id === answer.id);
      if (!option) return null;
      const now = options[option.id] ?? option.value;
      if (typeof now === 'boolean') return { view: { serial, options: { ...options, [option.id]: !now } } };
      return { view: { serial, options, editing: option.id } };
    }
    case 'name':
    case 'text': {
      // Enter with nothing typed would give a name left over from another
      // message (misc.c call_it): that is "No name".
      const text = answer.type === 'text' ? typed(answer.text) : [];
      return { keys: text.length ? [...text, ENTER] : [ESCAPE] };
    }
    case 'save':
    case 'quit':
      return { keys: answer.type === 'action' ? codes('y') : [ESCAPE] };
    case 'won':
      return { keys: [SPACE] };
    case 'end':
      return { keys: [ENTER] };
    default:
      return null;
  }
}

/** Screens the engine leaves undrawn while the page shows them (port/rogue-archive.c). */
export function onlyOnPage(kind: ScreenKind): boolean {
  return kind === 'inventory' || kind === 'discoveries' || kind === 'help';
}
