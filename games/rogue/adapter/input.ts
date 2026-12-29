// SPDX-License-Identifier: BSD-3-Clause
/**
 * Rogue keys and commands.
 *
 * Keys are delivered as Rogue reads them: letters, digits and control codes.
 * Arrow, Home/End/Page and keypad keys become Rogue's own direction letters
 * (hjklyubn); Shift+direction runs (the capital letter), as Rogue documents.
 * Digits stay digits: Rogue reads them as a repeat count.
 *
 * Commands are named shortcuts for Rogue's command keys (command.c;
 * tests/conformance/key-coverage.ts checks them). The touch dock leads with
 * the most common action per context and fans out related ones on a long
 * press; "More" lists every command.
 */
import {
  SHELL_COMMAND,
  type GameCommandDescriptor,
  type GameInput,
  type TouchAction,
  type TouchControlLayout,
} from '@rogue-archive/game-api';

export const ESCAPE = 27;
const ctrl = (letter: string) => letter.toUpperCase().charCodeAt(0) & 31;

/** Arrow, Home/End/PageUp/PageDown keys as Rogue's direction letters. */
const DIRECTIONS: Record<string, string> = {
  ArrowUp: 'k',
  ArrowDown: 'j',
  ArrowLeft: 'h',
  ArrowRight: 'l',
  Home: 'y',
  PageUp: 'u',
  End: 'b',
  PageDown: 'n',
};
/** The numeric keypad as directions (5 rests); the top-row digits are counts. */
const KEYPAD: Record<string, string> = {
  Numpad8: 'k',
  Numpad2: 'j',
  Numpad4: 'h',
  Numpad6: 'l',
  Numpad7: 'y',
  Numpad9: 'u',
  Numpad1: 'b',
  Numpad3: 'n',
  Numpad5: '.',
};

/** Converts a key to the codes Rogue should receive, or null if Rogue has no use for it. */
export function keyToRogue(input: Extract<GameInput, { type: 'key' }>): number[] | null {
  const { key, code, modifiers } = input;
  if (modifiers.meta) return null;
  const direction = DIRECTIONS[key] ?? KEYPAD[code];
  if (direction) {
    // Shift+direction runs (the capital letter); not for rest.
    const run = modifiers.shift && direction !== '.';
    return [(run ? direction.toUpperCase() : direction).charCodeAt(0)];
  }
  switch (key) {
    case 'Escape':
      return [ESCAPE];
    case 'Enter':
      return [13];
    case 'Backspace':
      return [8];
    case 'Tab':
      return [9];
    case 'Delete':
      return [127];
  }
  if (key.length !== 1) return null;
  const charCode = key.charCodeAt(0);
  if (charCode >= 0x80) return null;
  if (modifiers.ctrl) {
    const letter = /^Key([A-Z])$/.exec(code)?.[1] ?? (/^[a-z]$/i.test(key) ? key.toUpperCase() : null);
    return letter ? [ctrl(letter)] : null;
  }
  return [charCode];
}

export interface RogueCommand extends GameCommandDescriptor {
  /** Key codes sent. */
  keys: number[];
}

const k = (text: string) => [...text].map((char) => char.charCodeAt(0));

export const ROGUE_COMMANDS: readonly RogueCommand[] = [
  { id: 'move-nw', label: 'Move up-left', shortcut: 'y', keys: k('y'), category: 'Movement' },
  { id: 'move-n', label: 'Move up', shortcut: 'k', keys: k('k'), category: 'Movement' },
  { id: 'move-ne', label: 'Move up-right', shortcut: 'u', keys: k('u'), category: 'Movement' },
  { id: 'move-w', label: 'Move left', shortcut: 'h', keys: k('h'), category: 'Movement' },
  { id: 'move-e', label: 'Move right', shortcut: 'l', keys: k('l'), category: 'Movement' },
  { id: 'move-sw', label: 'Move down-left', shortcut: 'b', keys: k('b'), category: 'Movement' },
  { id: 'move-s', label: 'Move down', shortcut: 'j', keys: k('j'), category: 'Movement' },
  { id: 'move-se', label: 'Move down-right', shortcut: 'n', keys: k('n'), category: 'Movement' },
  {
    id: 'run',
    label: 'Run',
    shortLabel: 'Run',
    shortcut: 'Shift+direction',
    keys: [],
    category: 'Movement',
    description: 'The next direction runs until something interesting happens.',
  },
  {
    id: 'run-ctrl',
    label: 'Run, stopping beside anything',
    shortLabel: 'Run ⌃',
    shortcut: 'Ctrl+direction',
    keys: [],
    category: 'Movement',
    description: 'The next direction runs, stopping next to doors, items and turnings (Ctrl+direction).',
  },
  { id: 'rest', label: 'Rest a turn', shortLabel: 'Rest', shortcut: '.', keys: k('.'), category: 'Movement' },
  {
    id: 'rest-10',
    label: 'Rest 10 turns',
    shortLabel: 'Rest ×10',
    shortcut: '10.',
    keys: k('10.'),
    category: 'Movement',
  },
  { id: 'search', label: 'Search', shortLabel: 'Search', shortcut: 's', keys: k('s'), category: 'Movement' },
  {
    id: 'search-10',
    label: 'Search 10 turns',
    shortLabel: 'Search ×10',
    shortcut: '10s',
    keys: k('10s'),
    category: 'Movement',
  },
  {
    id: 'downstairs',
    label: 'Go down stairs',
    shortLabel: 'Down >',
    shortcut: '>',
    keys: k('>'),
    category: 'Movement',
  },
  {
    id: 'upstairs',
    label: 'Go up stairs (with the Amulet)',
    shortLabel: 'Up <',
    shortcut: '<',
    keys: k('<'),
    category: 'Movement',
  },
  {
    id: 'pickup',
    label: 'Pick up',
    shortLabel: 'Pick up',
    shortcut: ',',
    keys: k(','),
    category: 'Movement',
  },
  {
    id: 'move-no-pickup',
    label: 'Move onto something without picking it up',
    shortLabel: 'Step over',
    shortcut: 'm',
    keys: k('m'),
    category: 'Movement',
  },
  {
    id: 'identify-trap',
    label: 'Identify a trap',
    shortLabel: 'Trap?',
    shortcut: '^',
    keys: k('^'),
    category: 'Movement',
  },

  { id: 'fight', label: 'Fight', shortLabel: 'Fight', shortcut: 'f', keys: k('f'), category: 'Combat' },
  {
    id: 'fight-to-death',
    label: 'Fight to the death',
    shortLabel: 'Fight!',
    shortcut: 'F',
    keys: k('F'),
    category: 'Combat',
  },
  { id: 'throw', label: 'Throw', shortLabel: 'Throw', shortcut: 't', keys: k('t'), category: 'Combat' },
  {
    id: 'zap',
    label: 'Zap a wand or staff',
    shortLabel: 'Zap',
    shortcut: 'z',
    keys: k('z'),
    category: 'Combat',
  },

  { id: 'inventory', label: 'Inventory', shortLabel: 'Pack', shortcut: 'i', keys: k('i'), category: 'Items' },
  {
    id: 'inventory-one',
    label: 'Inventory: one item',
    shortLabel: 'One item',
    shortcut: 'I',
    keys: k('I'),
    category: 'Items',
  },
  {
    id: 'quaff',
    label: 'Quaff a potion',
    shortLabel: 'Quaff',
    shortcut: 'q',
    keys: k('q'),
    category: 'Items',
  },
  { id: 'read', label: 'Read a scroll', shortLabel: 'Read', shortcut: 'r', keys: k('r'), category: 'Items' },
  { id: 'eat', label: 'Eat', shortLabel: 'Eat', shortcut: 'e', keys: k('e'), category: 'Items' },
  {
    id: 'wield',
    label: 'Wield a weapon',
    shortLabel: 'Wield',
    shortcut: 'w',
    keys: k('w'),
    category: 'Items',
  },
  { id: 'wear', label: 'Wear armor', shortLabel: 'Wear', shortcut: 'W', keys: k('W'), category: 'Items' },
  {
    id: 'take-off',
    label: 'Take armor off',
    shortLabel: 'Take off',
    shortcut: 'T',
    keys: k('T'),
    category: 'Items',
  },
  {
    id: 'put-on',
    label: 'Put on a ring',
    shortLabel: 'Ring on',
    shortcut: 'P',
    keys: k('P'),
    category: 'Items',
  },
  {
    id: 'remove-ring',
    label: 'Remove a ring',
    shortLabel: 'Ring off',
    shortcut: 'R',
    keys: k('R'),
    category: 'Items',
  },
  { id: 'drop', label: 'Drop', shortLabel: 'Drop', shortcut: 'd', keys: k('d'), category: 'Items' },
  {
    id: 'call',
    label: 'Call (name) an item',
    shortLabel: 'Call',
    shortcut: 'c',
    keys: k('c'),
    category: 'Items',
  },

  {
    id: 'identify',
    label: 'Identify a symbol on screen',
    shortLabel: 'What is?',
    shortcut: '/',
    keys: k('/'),
    category: 'Information',
  },
  {
    id: 'discoveries',
    label: 'What you have discovered',
    shortLabel: 'Known',
    shortcut: 'D',
    keys: k('D'),
    category: 'Information',
  },
  {
    id: 'last-message',
    label: 'Repeat the last message',
    shortLabel: 'Last msg',
    shortcut: 'Ctrl+P',
    keys: [ctrl('p')],
    category: 'Information',
  },
  {
    id: 'weapon',
    label: 'Current weapon',
    shortLabel: 'Weapon',
    shortcut: ')',
    keys: k(')'),
    category: 'Information',
  },
  {
    id: 'armor',
    label: 'Current armor',
    shortLabel: 'Armor',
    shortcut: ']',
    keys: k(']'),
    category: 'Information',
  },
  {
    id: 'rings',
    label: 'Current rings',
    shortLabel: 'Rings',
    shortcut: '=',
    keys: k('='),
    category: 'Information',
  },
  {
    id: 'status',
    label: 'Status line',
    shortLabel: 'Status',
    shortcut: '@',
    keys: k('@'),
    category: 'Information',
  },
  {
    id: 'help',
    label: 'Help (command list)',
    shortLabel: 'Help',
    shortcut: '?',
    keys: k('?'),
    category: 'Information',
  },
  {
    id: 'version',
    label: 'Version',
    shortLabel: 'Version',
    shortcut: 'v',
    keys: k('v'),
    category: 'Information',
  },

  {
    id: 'repeat',
    label: 'Repeat the last command',
    shortLabel: 'Again',
    shortcut: 'a',
    keys: k('a'),
    category: 'Game',
  },
  { id: 'options', label: 'Options', shortLabel: 'Options', shortcut: 'o', keys: k('o'), category: 'Game' },
  {
    id: 'redraw',
    label: 'Redraw the screen',
    shortLabel: 'Redraw',
    shortcut: 'Ctrl+R',
    keys: [ctrl('r')],
    category: 'Game',
  },
  {
    id: 'save',
    label: 'Save and stop playing',
    shortLabel: 'Save',
    shortcut: 'S',
    keys: k('S'),
    category: 'Game',
  },
  {
    id: 'quit',
    label: 'Quit (give up the character)',
    shortLabel: 'Quit',
    shortcut: 'Q',
    keys: k('Q'),
    category: 'Game',
  },

  { id: 'confirm', label: 'Enter', shortLabel: 'OK', shortcut: 'Enter', keys: [13], category: 'Keys' },
  { id: 'cancel', label: 'Cancel', shortLabel: 'Cancel', shortcut: 'Esc', keys: [ESCAPE], category: 'Keys' },
  {
    id: 'continue',
    label: 'Continue (--More--)',
    shortLabel: 'Continue',
    shortcut: 'Space',
    keys: [32],
    category: 'Keys',
  },
  { id: 'yes', label: 'Yes', shortLabel: 'Yes', shortcut: 'y', keys: k('y'), category: 'Keys' },
  { id: 'no', label: 'No', shortLabel: 'No', shortcut: 'n', keys: k('n'), category: 'Keys' },
  { id: 'list', label: 'Show the list', shortLabel: 'List', shortcut: '*', keys: k('*'), category: 'Keys' },
];

const BY_ID = new Map(ROGUE_COMMANDS.map((command) => [command.id, command]));

export function findCommand(id: string): RogueCommand | undefined {
  return BY_ID.get(id);
}

export const PAD = {
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  center: 'search',
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
} as const;

const PAD_COMMANDS = new Set<string>(Object.values(PAD));

/** The two run toggles: the next direction runs (Shift), or runs and stops beside things (Ctrl). */
export type RunMode = 'run' | 'run-ctrl';

/** The keys for a direction letter (hjklyubn) when a run toggle is latched. */
export function runKeys(mode: RunMode, letter: string): number[] {
  return mode === 'run' ? [letter.toUpperCase().charCodeAt(0)] : [ctrl(letter)];
}

/**
 * One-gesture commands at a neighbouring monster: "fight-at:y" sends `f` then
 * `y` (fight up-left), "throw-at:y" sends `t` then `y` (Rogue then asks what to
 * throw). The direction is one of Rogue's letters hjklyubn.
 */
export const FIGHT_AT = 'fight-at:';
/** "throw-at:y:f" also answers what to throw: item f. */
export const THROW_AT = 'throw-at:';

/** The keys for a fight-at:/throw-at: command id (and the item it answers with), or null if it is not one. */
export function directedKeys(commandId: string): { keys: number[]; item: string | null } | null {
  const match = /^(fight|throw)-at:([hjklyubn])(?::([a-z]))?$/.exec(commandId);
  if (!match) return null;
  return { keys: [...findCommand(match[1]!)!.keys, match[2]!.charCodeAt(0)], item: match[3] ?? null };
}

/** A direction key: Rogue's letters (capitals run), the arrows or the keypad. */
export function isDirectionKey(input: Extract<GameInput, { type: 'key' }>): boolean {
  if (input.modifiers.meta || input.modifiers.ctrl) return false;
  return Boolean(DIRECTIONS[input.key] ?? KEYPAD[input.code]) || /^[hjklyubn]$/i.test(input.key);
}

/**
 * At --More-- Rogue waits for Space and ignores every other key (io.c
 * endmsg), and a fight shows one after almost every blow ("You hit the bat"
 * then "The bat hits you"). A move or search there (the pad, or a direction
 * key) sends the Space first, then the move, so a blow takes one tap. If
 * another --More-- follows, Rogue ignores the move, as it always would.
 */
export function continueFirst(
  context: RogueContext | null,
  keys: number[],
  move: { commandId: string } | { directionKey: boolean },
): number[] {
  if (context !== 'more' || keys.length === 0) return keys;
  const isMove = 'commandId' in move ? PAD_COMMANDS.has(move.commandId) : move.directionKey;
  return isMove ? [32, ...keys] : keys;
}

export const PALETTE = ROGUE_COMMANDS.filter(
  (command) => !command.id.startsWith('move-') && command.category !== 'Keys',
).map((command) => command.id);

export const ROGUE_TOUCH_LAYOUT: TouchControlLayout = {
  directionPad: PAD,
  actions: ['search', 'rest', 'inventory', 'run', 'identify', SHELL_COMMAND.palette],
  palette: PALETTE,
};

export type RogueContext =
  | 'start'
  | 'map'
  | 'more'
  | 'enter'
  | 'yesno'
  | 'direction'
  | 'item'
  /** A list or text to read and close. */
  | 'menu'
  | 'text'
  /** Left or right hand (rings). */
  | 'hand'
  /** Rogue's options: this one is on, off, or a letter. */
  | 'options'
  /** "What do you want identified?" */
  | 'symbol'
  /** "Character you want help for" */
  | 'help'
  /** "What type of object do you want a list of?" */
  | 'discoveries'
  | 'busy';

/** An item the dock leads with ("Throw ↑K" throws these). */
export interface DockItem {
  key: string;
  name: string;
}

/** What the dock leads with on the map (from the state snapshot, Rogue's pack and the screen). */
export interface DockState {
  hp: number;
  maxHp: number;
  /** A latched run toggle, if any. */
  run: RunMode | false;
  onStairs?: boolean;
  amulet?: boolean;
  /** 0 not hungry, 1 Hungry, 2 Weak, 3 Faint. */
  hunger?: number;
  /** Something to eat is in the pack. */
  food?: boolean;
  /** An object lies under the hero. */
  under?: boolean;
  armor?: boolean;
  /** Floating off the ground: no stairs, nothing to pick up. */
  floating?: boolean;
  /** Monsters next to the hero, in pad order (letter '' while hallucinating). */
  adjacent?: readonly { key: string; arrow: string; letter: string }[];
  /** The nearest monster in a straight line, to throw at. */
  inLine?: { key: string; arrow: string; letter: string } | null;
  /** What to throw at it: arrows with the bow in hand, darts, a spare dagger... */
  missile?: DockItem | null;
  /** A wand or staff, potions, scrolls are in the pack. */
  wand?: boolean;
  potions?: boolean;
  scrolls?: boolean;
  /** Any monster is in sight. */
  monsters?: boolean;
  /** An aquator (A) is in sight (never while hallucinating). */
  aquator?: boolean;
  /** The inventory line tapped in a plain list (not one answering a prompt): its actions. */
  picked?: { letter: string; uses: readonly string[] } | null;
  /** How the option Rogue asks for is answered. */
  asking?: string;
}

/** An item action on a picked inventory line: `use:<command>:<letter>`. */
export const USE = 'use:';

const SEARCH_FAN = [
  'rest',
  'search-10',
  'rest-10',
  'run',
  'run-ctrl',
  'pickup',
  'move-no-pickup',
  'identify-trap',
];
const PACK_FAN = [
  'eat',
  'quaff',
  'read',
  'wield',
  'wear',
  'take-off',
  'put-on',
  'remove-ring',
  'drop',
  'call',
  'inventory-one',
  'repeat',
];

const a = (command: string, extra: Omit<TouchAction, 'command'> = {}): TouchAction => ({ command, ...extra });

/** A lettered choice on screen, as a dock button (its key is sent). */
export const CHOOSE = 'choose:';

/** The dock for each context. `choices` are lettered options shown on screen. */
export function controlsFor(
  context: RogueContext,
  state: DockState,
  choices: { key: string; label: string }[] = [],
): TouchControlLayout {
  const choiceButtons = choices
    .slice(0, 8)
    .map((choice) =>
      a(`${CHOOSE}${choice.key}`, { label: choice.label ? `${choice.key}) ${choice.label}` : choice.key }),
    );
  switch (context) {
    case 'start':
      return { actions: [], palette: [] };
    case 'busy':
      // Rogue reads no keys while it runs or rests: nothing to offer.
      return { actions: [], palette: PALETTE };
    case 'more':
      // The pad stays: a move continues first (continueFirst).
      return {
        directionPad: PAD,
        actions: [a('continue', { emphasis: 'primary', wide: true })],
        palette: PALETTE,
      };
    case 'enter':
      return {
        actions: [a('confirm', { label: 'Continue', emphasis: 'primary', wide: true })],
        palette: PALETTE,
      };
    case 'yesno':
      return { actions: [a('yes'), a('no', { emphasis: 'primary' }), a('cancel')], palette: PALETTE };
    case 'hand':
      return {
        actions: [
          a(`${CHOOSE}l`, { label: 'Left hand' }),
          a(`${CHOOSE}r`, { label: 'Right hand' }),
          a('cancel'),
        ],
        palette: PALETTE,
      };
    case 'options':
      // One option at a time: Enter keeps it, - goes back to the one before, Escape stops.
      return {
        actions: [
          ...(state.asking === 'style'
            ? [
                a(`${CHOOSE}o`, { label: 'Overwrite' }),
                a(`${CHOOSE}s`, { label: 'Slow' }),
                a(`${CHOOSE}c`, { label: 'Clear' }),
              ]
            : [a(`${CHOOSE}t`, { label: 'True' }), a(`${CHOOSE}f`, { label: 'False' })]),
          a('confirm', { label: 'Next', emphasis: 'primary' }),
          a(`${CHOOSE}-`, { label: 'Back' }),
          a('cancel', { label: 'Stop' }),
        ],
        reading: true,
        palette: PALETTE,
      };
    case 'discoveries':
      return {
        actions: [
          a('list', { label: 'All', emphasis: 'primary' }),
          a(`${CHOOSE}!`, { label: 'Potions' }),
          a(`${CHOOSE}?`, { label: 'Scrolls' }),
          a(`${CHOOSE}=`, { label: 'Rings' }),
          a(`${CHOOSE}/`, { label: 'Wands' }),
          a('cancel'),
        ],
        palette: PALETTE,
      };
    case 'help':
      return {
        actions: [
          a('list', { label: 'All commands', emphasis: 'primary' }),
          a(SHELL_COMMAND.keyboard, { label: 'Type' }),
          a('cancel'),
        ],
        palette: PALETTE,
      };
    case 'symbol':
      return {
        actions: [...choiceButtons, a(SHELL_COMMAND.keyboard, { label: 'Type' }), a('cancel')],
        palette: PALETTE,
      };
    case 'direction':
      // "which direction?": the pad answers it (its centre is no direction).
      return { directionPad: { ...PAD, center: null }, actions: [a('cancel')], palette: PALETTE };
    case 'item':
      // "which object do you want to read? (* for list)": the pack's letters
      // are only known once the list is shown.
      return {
        actions: [
          ...choiceButtons,
          ...(choices.length === 0 ? [a('list', { label: 'Show items', emphasis: 'primary' as const })] : []),
          a('cancel'),
          a(SHELL_COMMAND.keyboard, { label: 'Type' }),
        ],
        reading: true,
        palette: PALETTE,
      };
    case 'menu': {
      // A line tapped in the inventory: what can be done with that item.
      const picked = state.picked;
      if (picked && choices.length === 0) {
        const uses = picked.uses.map((id, index) =>
          a(`${USE}${id}:${picked.letter}`, {
            label: `${findCommand(id)?.shortLabel ?? id} ${picked.letter})`,
            ...(index === 0 ? { emphasis: 'primary' as const } : {}),
          }),
        );
        return { actions: [...uses, a('continue', { label: 'Close' })], palette: PALETTE };
      }
      return {
        actions: [...choiceButtons, a('continue', { label: 'Close', emphasis: 'primary' }), a('cancel')],
        reading: true,
        palette: PALETTE,
      };
    }
    case 'text':
      return {
        actions: [
          a(SHELL_COMMAND.keyboard, { label: 'Type', emphasis: 'primary' }),
          a('confirm'),
          a('cancel'),
        ],
        palette: PALETTE,
      };
    case 'map': {
      const wounded = state.maxHp > 0 && state.hp < state.maxHp * 0.5;
      const primary = { emphasis: 'primary' as const };
      const onStairs = Boolean(state.onStairs && !state.floating);
      const latched = state.run
        ? a(state.run, { label: state.run === 'run' ? 'Run ⇧' : 'Run ⌃', active: true })
        : null;
      // Search, or what the hero stands on: something to pick up.
      const first =
        latched && onStairs
          ? latched
          : state.under && !state.floating
            ? a('pickup', {
                ...primary,
                alternates: ['search', ...SEARCH_FAN.filter((id) => id !== 'pickup')],
              })
            : a('search', { alternates: SEARCH_FAN });
      // Fight the monster next to the hero in one gesture (`f` + direction).
      const target = state.adjacent?.[0];
      const missile = state.missile;
      const throwAt = (foe: { key: string; arrow: string; letter: string }) =>
        a(`${THROW_AT}${foe.key}${missile ? `:${missile.key}` : ''}`, {
          label: `Throw ${foe.arrow}${foe.letter}`,
          alternates: ['zap', 'throw', 'fight', 'fight-to-death', 'repeat'],
        });
      const inLine = state.inLine;
      const ranged = state.wand ? 'zap' : 'throw';
      const quiet = wounded ? 'rest-10' : 'rest';
      const fight = target
        ? a(`${FIGHT_AT}${target.key}`, {
            label: `Fight ${target.arrow}${target.letter}`,
            alternates: ['fight', 'fight-to-death', 'throw', 'zap', 'repeat'],
          })
        : inLine && missile
          ? throwAt(inLine)
          : state.monsters
            ? a(ranged, {
                alternates: ['zap', 'throw', 'fight', 'fight-to-death', 'repeat'].filter(
                  (id) => id !== ranged,
                ),
              })
            : // Nobody to fight: get the breath back.
              a(quiet, {
                ...(wounded ? primary : {}),
                alternates: ['rest', 'rest-10', 'search-10', 'fight', 'throw', 'zap', 'repeat'].filter(
                  (id) => id !== quiet,
                ),
              });
      // An aquator in sight rusts worn armour: take it off. Hungry, with food: eat.
      const hunger = state.food ? (state.hunger ?? 0) : 0;
      const packLead = state.armor && state.aquator ? 'take-off' : hunger > 0 ? 'eat' : null;
      const pack = packLead
        ? a(packLead, {
            ...(packLead === 'take-off' || hunger >= 2 ? primary : {}),
            alternates: ['inventory', ...PACK_FAN.filter((id) => id !== packLead)],
          })
        : a('inventory', { alternates: PACK_FAN });
      // On the stairs, take them (up only with the Amulet); elsewhere, run.
      const stairs = onStairs
        ? state.amulet
          ? a('upstairs', { ...primary, alternates: ['downstairs', 'run', 'run-ctrl'] })
          : a('downstairs', { ...primary, alternates: ['run', 'run-ctrl'] })
        : (latched ?? a('run', { alternates: ['run-ctrl', 'repeat'] }));
      const lookAround = a('identify', {
        label: 'Look',
        alternates: ['discoveries', 'last-message', 'weapon', 'armor', 'rings', 'help'],
      });
      const more = a(SHELL_COMMAND.palette, { label: 'More' });
      const zap = state.wand ? [a('zap', { alternates: ['throw', 'read', 'quaff'] })] : [];
      const threatened = Boolean(target || state.monsters);
      if (threatened && wounded) {
        // Badly hurt with a monster about: what gets a hero out of it, as far as
        // the pack has any, before the next blow. (Zap teleports it away or
        // slows it, Read may teleport the hero, Quaff heals.)
        const remedies = [
          ...zap,
          ...(state.scrolls ? [a('read', { alternates: ['quaff', 'zap'] })] : []),
          ...(state.potions ? [a('quaff', { alternates: ['read', 'eat'] })] : []),
        ];
        const way = onStairs ? [stairs] : [];
        const run = onStairs ? [] : [stairs];
        const actions = [
          ...way,
          ...remedies,
          fight,
          pack,
          ...run,
          ...(remedies.length < 2 ? [lookAround] : []),
          more,
        ]
          // (With no monster next to the hero, `fight` can be the same Zap.)
          .filter((action, i, all) => all.findIndex((other) => other.command === action.command) === i);
        return {
          directionPad: PAD,
          actions: actions.map((action, i) => ({
            ...action,
            emphasis: i === 0 && (onStairs || remedies.length > 0) ? 'primary' : undefined,
          })),
          palette: PALETTE,
        };
      }
      return {
        directionPad: PAD,
        // With a monster next to the hero a wand is worth more than a search (the
        // middle of the pad searches too).
        actions: [
          target && zap.length && !state.under ? zap[0]! : first,
          fight,
          pack,
          stairs,
          lookAround,
          more,
        ],
        palette: PALETTE,
      };
    }
  }
}
