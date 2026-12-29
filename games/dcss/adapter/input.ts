// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * DCSS commands for touch and the command palette.
 *
 * Every command is a named shortcut for DCSS's own default key binding
 * (crawl-ref/source/cmd-keys.h, checked by tests/key-coverage.ts), delivered
 * to upstream's WebTiles client exactly like a typed key. Nothing here
 * changes what a key does; players' keyboard habits and macros keep working.
 *
 * Touch layouts are organized so that no action needs a settings or help
 * screen to find: the dock leads with the most common action for the current
 * context, a long press on each dock button fans out the related actions, and
 * the palette ("More") lists every command by category.
 */
import {
  SHELL_COMMAND,
  type GameCommandDescriptor,
  type GameInput,
  type TouchAction,
  type TouchControlLayout,
} from '@rogue-archive/game-api';
import { hintLabel, isNavigation, keyFor, parseTitle, type KeyHint } from './keyhelp.ts';
import { plainText } from './messages.ts';
import type { Prompt } from './prompts.ts';
import {
  MenuFlag,
  NO_MAP_CONTEXT,
  type Carried,
  type MapContext,
  type MenuInfo,
  type Underfoot,
} from './state.ts';

export type KeyInput = Extract<GameInput, { type: 'key' }>;

export interface KeySpec {
  key: string;
  code?: string;
  shift?: boolean;
  ctrl?: boolean;
}

export interface DcssCommand extends GameCommandDescriptor {
  keys: KeySpec;
}

export function keyInput(spec: KeySpec): KeyInput {
  return {
    type: 'key',
    key: spec.key,
    code: spec.code ?? '',
    modifiers: { shift: !!spec.shift, ctrl: !!spec.ctrl, alt: false, meta: false },
  };
}

const key = (char: string): KeySpec => ({ key: char });
const ctrl = (letter: string): KeySpec => ({ key: letter, code: `Key${letter.toUpperCase()}`, ctrl: true });

/** DCSS 0.35's commands with their default keys (cmd-keys.h). */
export const DCSS_COMMANDS: readonly DcssCommand[] = [
  // Movement: the vi keys. The pad sends these; Shift (or the Run latch) runs.
  { id: 'move-nw', label: 'Move up-left', shortcut: 'y', keys: key('y'), category: 'Movement' },
  { id: 'move-n', label: 'Move up', shortcut: 'k', keys: key('k'), category: 'Movement' },
  { id: 'move-ne', label: 'Move up-right', shortcut: 'u', keys: key('u'), category: 'Movement' },
  { id: 'move-w', label: 'Move left', shortcut: 'h', keys: key('h'), category: 'Movement' },
  { id: 'move-e', label: 'Move right', shortcut: 'l', keys: key('l'), category: 'Movement' },
  { id: 'move-sw', label: 'Move down-left', shortcut: 'b', keys: key('b'), category: 'Movement' },
  { id: 'move-s', label: 'Move down', shortcut: 'j', keys: key('j'), category: 'Movement' },
  { id: 'move-se', label: 'Move down-right', shortcut: 'n', keys: key('n'), category: 'Movement' },
  {
    id: 'run',
    label: 'Run',
    shortLabel: 'Run',
    shortcut: 'Shift+direction',
    keys: { key: 'Shift' },
    category: 'Movement',
    description: 'The next direction runs until something interesting happens.',
  },
  {
    id: 'wait',
    label: 'Wait a turn',
    shortLabel: 'Wait',
    shortcut: 's',
    keys: key('s'),
    category: 'Movement',
  },
  {
    id: 'rest',
    label: 'Rest until healed',
    shortLabel: 'Rest',
    shortcut: '5',
    keys: key('5'),
    category: 'Movement',
  },
  {
    id: 'explore',
    label: 'Auto-explore',
    shortLabel: 'Explore',
    shortcut: 'o',
    keys: key('o'),
    category: 'Movement',
  },
  {
    id: 'downstairs',
    label: 'Go down stairs',
    shortLabel: 'Down >',
    shortcut: '>',
    keys: key('>'),
    category: 'Movement',
  },
  {
    id: 'upstairs',
    label: 'Go up stairs',
    shortLabel: 'Up <',
    shortcut: '<',
    keys: key('<'),
    category: 'Movement',
  },
  {
    id: 'travel',
    label: 'Travel to a level or place',
    shortLabel: 'Travel',
    shortcut: 'G',
    keys: key('G'),
    category: 'Movement',
  },
  {
    id: 'open-door',
    label: 'Open door',
    shortLabel: 'Open',
    shortcut: 'O',
    keys: key('O'),
    category: 'Movement',
  },
  {
    id: 'close-door',
    label: 'Close door',
    shortLabel: 'Close',
    shortcut: 'C',
    keys: key('C'),
    category: 'Movement',
  },

  // Combat
  {
    id: 'autofight',
    label: 'Attack nearest',
    shortLabel: 'Fight',
    shortcut: 'Tab',
    keys: key('Tab'),
    category: 'Combat',
  },
  {
    id: 'autofire',
    label: 'Fire at nearest',
    shortLabel: 'Fire ⟶',
    shortcut: 'p',
    keys: key('p'),
    category: 'Combat',
  },
  {
    id: 'fire',
    label: 'Fire / throw (choose target)',
    shortLabel: 'Aim',
    shortcut: 'f',
    keys: key('f'),
    category: 'Combat',
  },
  {
    id: 'fire-item',
    label: 'Fire / throw an item',
    shortLabel: 'Throw',
    shortcut: 'F',
    keys: key('F'),
    category: 'Combat',
  },
  {
    id: 'quiver',
    label: 'Choose quivered action',
    shortLabel: 'Quiver',
    shortcut: 'Q',
    keys: key('Q'),
    category: 'Combat',
  },
  {
    id: 'attack',
    label: 'Attack without moving',
    shortLabel: 'Attack ⌃',
    shortcut: 'Ctrl+direction',
    keys: { key: 'Control' },
    category: 'Combat',
    description: 'The next direction attacks that square (Ctrl + direction) and never moves you.',
  },
  // What the Attack latch sends: Ctrl + the vi key (not listed in the palette).
  { id: 'attack-nw', label: 'Attack up-left', shortcut: 'Ctrl+Y', keys: ctrl('y'), category: 'Combat' },
  { id: 'attack-n', label: 'Attack up', shortcut: 'Ctrl+K', keys: ctrl('k'), category: 'Combat' },
  { id: 'attack-ne', label: 'Attack up-right', shortcut: 'Ctrl+U', keys: ctrl('u'), category: 'Combat' },
  { id: 'attack-w', label: 'Attack left', shortcut: 'Ctrl+H', keys: ctrl('h'), category: 'Combat' },
  { id: 'attack-e', label: 'Attack right', shortcut: 'Ctrl+L', keys: ctrl('l'), category: 'Combat' },
  { id: 'attack-sw', label: 'Attack down-left', shortcut: 'Ctrl+B', keys: ctrl('b'), category: 'Combat' },
  { id: 'attack-s', label: 'Attack down', shortcut: 'Ctrl+J', keys: ctrl('j'), category: 'Combat' },
  { id: 'attack-se', label: 'Attack down-right', shortcut: 'Ctrl+N', keys: ctrl('n'), category: 'Combat' },
  {
    id: 'quiver-next',
    label: 'Next quivered action',
    shortLabel: 'Quiver ▸',
    shortcut: ')',
    keys: key(')'),
    category: 'Combat',
  },
  {
    id: 'quiver-previous',
    label: 'Previous quivered action',
    shortLabel: 'Quiver ◂',
    shortcut: '(',
    keys: key('('),
    category: 'Combat',
  },
  {
    id: 'primary-attack',
    label: 'Attack with weapon (choose target)',
    shortLabel: 'Strike',
    shortcut: 'v',
    keys: key('v'),
    category: 'Combat',
  },
  {
    id: 'weapon-swap',
    label: 'Swap weapons',
    shortLabel: 'Swap',
    shortcut: "'",
    keys: key("'"),
    category: 'Combat',
  },
  {
    id: 'shout',
    label: 'Shout / command allies',
    shortLabel: 'Shout',
    shortcut: 't',
    keys: key('t'),
    category: 'Combat',
  },

  // Magic and abilities
  { id: 'cast', label: 'Cast a spell', shortLabel: 'Cast', shortcut: 'z', keys: key('z'), category: 'Magic' },
  {
    id: 'force-cast',
    label: 'Cast without targeting',
    shortLabel: 'Force',
    shortcut: 'Z',
    keys: key('Z'),
    category: 'Magic',
  },
  {
    id: 'abilities',
    label: 'Use an ability',
    shortLabel: 'Ability',
    shortcut: 'a',
    keys: key('a'),
    category: 'Magic',
  },
  {
    id: 'evoke',
    label: 'Evoke an item',
    shortLabel: 'Evoke',
    shortcut: 'V',
    keys: key('V'),
    category: 'Magic',
  },
  {
    id: 'memorise',
    label: 'Memorise a spell',
    shortLabel: 'Learn',
    shortcut: 'M',
    keys: key('M'),
    category: 'Magic',
  },
  {
    id: 'spells',
    label: 'Known spells',
    shortLabel: 'Spells',
    shortcut: 'I',
    keys: key('I'),
    category: 'Magic',
  },
  { id: 'religion', label: 'Religion', shortLabel: 'God', shortcut: '^', keys: key('^'), category: 'Magic' },

  // Items
  {
    id: 'inventory',
    label: 'Inventory',
    shortLabel: 'Pack',
    shortcut: 'i',
    keys: key('i'),
    category: 'Items',
  },
  { id: 'pickup', label: 'Pick up', shortLabel: 'Pick up', shortcut: 'g', keys: key('g'), category: 'Items' },
  { id: 'drop', label: 'Drop', shortLabel: 'Drop', shortcut: 'd', keys: key('d'), category: 'Items' },
  {
    id: 'drop-last',
    label: 'Drop the last item(s) picked up',
    shortLabel: 'Drop last',
    shortcut: 'D',
    keys: key('D'),
    category: 'Items',
  },
  {
    id: 'equip',
    label: 'Equip (wear, wield, put on)',
    shortLabel: 'Equip',
    shortcut: 'e',
    keys: key('e'),
    category: 'Items',
  },
  {
    id: 'unequip',
    label: 'Unequip',
    shortLabel: 'Unequip',
    shortcut: 'c',
    keys: key('c'),
    category: 'Items',
  },
  {
    id: 'wield',
    label: 'Wield a weapon',
    shortLabel: 'Wield',
    shortcut: 'w',
    keys: key('w'),
    category: 'Items',
  },
  {
    id: 'quaff',
    label: 'Quaff (drink)',
    shortLabel: 'Quaff',
    shortcut: 'q',
    keys: key('q'),
    category: 'Items',
  },
  { id: 'read', label: 'Read', shortLabel: 'Read', shortcut: 'r', keys: key('r'), category: 'Items' },
  {
    id: 'inspect-floor',
    label: 'Examine items here',
    shortLabel: 'Here',
    shortcut: ';',
    keys: key(';'),
    category: 'Items',
  },
  {
    id: 'inscribe',
    label: 'Inscribe an item',
    shortLabel: 'Inscribe',
    shortcut: '{',
    keys: key('{'),
    category: 'Items',
  },
  {
    id: 'adjust',
    label: 'Adjust inventory letters',
    shortLabel: 'Adjust',
    shortcut: '=',
    keys: key('='),
    category: 'Items',
  },
  {
    id: 'autopickup',
    label: 'Toggle autopickup',
    shortLabel: 'Autopick',
    shortcut: 'Ctrl+A',
    keys: ctrl('a'),
    category: 'Items',
  },

  // Information
  {
    id: 'look',
    label: 'Look around',
    shortLabel: 'Look',
    shortcut: 'x',
    keys: key('x'),
    category: 'Information',
  },
  {
    id: 'map',
    label: 'Level map',
    shortLabel: 'Map',
    shortcut: 'X',
    keys: key('X'),
    category: 'Information',
  },
  {
    id: 'full-view',
    label: 'Monsters and items in view',
    shortLabel: 'In view',
    shortcut: 'Ctrl+X',
    keys: ctrl('x'),
    category: 'Information',
  },
  {
    id: 'character',
    label: 'Character status',
    shortLabel: 'Status',
    shortcut: '@',
    keys: key('@'),
    category: 'Information',
  },
  {
    id: 'resists',
    label: 'Resistances and equipment',
    shortLabel: 'Resists',
    shortcut: '%',
    keys: key('%'),
    category: 'Information',
  },
  {
    id: 'skills',
    label: 'Skills',
    shortLabel: 'Skills',
    shortcut: 'm',
    keys: key('m'),
    category: 'Information',
  },
  {
    id: 'mutations',
    label: 'Mutations',
    shortLabel: 'Mutations',
    shortcut: 'A',
    keys: key('A'),
    category: 'Information',
  },
  {
    id: 'experience',
    label: 'Experience',
    shortLabel: 'XP',
    shortcut: 'E',
    keys: key('E'),
    category: 'Information',
  },
  {
    id: 'overview',
    label: 'Dungeon overview',
    shortLabel: 'Overview',
    shortcut: 'Ctrl+O',
    keys: ctrl('o'),
    category: 'Information',
  },
  {
    id: 'runes',
    label: 'Runes',
    shortLabel: 'Runes',
    shortcut: '}',
    keys: key('}'),
    category: 'Information',
  },
  {
    id: 'known-items',
    label: 'Known items',
    shortLabel: 'Known',
    shortcut: '\\',
    keys: key('\\'),
    category: 'Information',
  },
  {
    id: 'terrain',
    label: 'Show terrain only',
    shortLabel: 'Terrain',
    shortcut: '|',
    keys: key('|'),
    category: 'Information',
  },
  {
    id: 'messages',
    label: 'Message history (in game)',
    shortLabel: 'History',
    shortcut: 'Ctrl+P',
    keys: ctrl('p'),
    category: 'Information',
  },
  {
    id: 'search',
    label: 'Find items and places',
    shortLabel: 'Find',
    shortcut: 'Ctrl+F',
    keys: ctrl('f'),
    category: 'Information',
  },
  {
    id: 'help',
    label: 'Help and commands',
    shortLabel: 'Help',
    shortcut: '?',
    keys: key('?'),
    category: 'Information',
  },

  // Game
  {
    id: 'game-menu',
    label: 'Game menu',
    shortLabel: 'Menu',
    shortcut: '~',
    keys: key('~'),
    category: 'Game',
  },
  { id: 'save', label: 'Save and exit', shortLabel: 'Save', shortcut: 'S', keys: key('S'), category: 'Game' },
  {
    id: 'save-now',
    label: 'Save and exit now (no question)',
    shortLabel: 'Save now',
    shortcut: 'Ctrl+S',
    keys: ctrl('s'),
    category: 'Game',
  },
  { id: 'note', label: 'Make a note', shortLabel: 'Note', shortcut: ':', keys: key(':'), category: 'Game' },
  {
    id: 'annotate',
    label: 'Annotate this level',
    shortLabel: 'Annotate',
    shortcut: '!',
    keys: key('!'),
    category: 'Game',
  },
  {
    id: 'dump',
    label: 'Write character dump',
    shortLabel: 'Dump',
    shortcut: '#',
    keys: key('#'),
    category: 'Game',
  },
  {
    id: 'repeat',
    label: 'Repeat a command',
    shortLabel: 'Repeat',
    shortcut: '0',
    keys: key('0'),
    category: 'Game',
  },
  {
    id: 'again',
    label: 'Do the last command again',
    shortLabel: 'Again',
    shortcut: '`',
    keys: key('`'),
    category: 'Game',
  },
  {
    id: 'macros',
    label: 'Macros and key mapping',
    shortLabel: 'Macros',
    shortcut: 'Ctrl+D',
    keys: ctrl('d'),
    category: 'Game',
  },
  {
    id: 'macro-add',
    label: 'Add a macro or keymap',
    shortLabel: 'Add macro',
    shortcut: 'Ctrl+E',
    keys: ctrl('e'),
    category: 'Game',
  },
  {
    id: 'quit',
    label: 'Quit (abandon this character)',
    shortLabel: 'Quit',
    shortcut: 'Ctrl+Q',
    keys: ctrl('q'),
    category: 'Game',
  },

  // Keys used by prompts, menus and targeting.
  {
    id: 'confirm',
    label: 'Confirm / select',
    shortLabel: 'OK',
    shortcut: 'Enter',
    keys: key('Enter'),
    category: 'Keys',
  },
  {
    id: 'cancel',
    label: 'Cancel / close',
    shortLabel: 'Back',
    shortcut: 'Esc',
    keys: key('Escape'),
    category: 'Keys',
  },
  {
    id: 'continue',
    label: 'Continue (--more--)',
    shortLabel: 'Continue',
    shortcut: 'Space',
    keys: key(' '),
    category: 'Keys',
  },
  { id: 'yes', label: 'Yes', shortLabel: 'Yes', shortcut: 'Y', keys: key('Y'), category: 'Keys' },
  { id: 'no', label: 'No', shortLabel: 'No', shortcut: 'N', keys: key('N'), category: 'Keys' },
  {
    id: 'page-up',
    label: 'Page up',
    shortLabel: 'Page ▲',
    shortcut: 'PgUp',
    keys: key('PageUp'),
    category: 'Keys',
  },
  {
    id: 'page-down',
    label: 'Page down',
    shortLabel: 'Page ▼',
    shortcut: 'PgDn',
    keys: key('PageDown'),
    category: 'Keys',
  },
  { id: 'line-up', label: 'Up', shortLabel: '▲', shortcut: '↑', keys: key('ArrowUp'), category: 'Keys' },
  {
    id: 'line-down',
    label: 'Down',
    shortLabel: '▼',
    shortcut: '↓',
    keys: key('ArrowDown'),
    category: 'Keys',
  },
  {
    id: 'list',
    label: 'Show the choices',
    shortLabel: 'List',
    shortcut: '?',
    keys: key('?'),
    category: 'Keys',
  },
  {
    id: 'next-target',
    label: 'Next target',
    shortLabel: 'Next',
    shortcut: '+',
    keys: key('+'),
    category: 'Keys',
  },
  {
    id: 'previous-target',
    label: 'Previous target',
    shortLabel: 'Prev',
    shortcut: '-',
    keys: key('-'),
    category: 'Keys',
  },
  {
    id: 'describe-target',
    label: 'Describe what is targeted',
    shortLabel: 'Describe',
    shortcut: 'v',
    keys: key('v'),
    category: 'Keys',
  },
  {
    id: 'target-here',
    label: 'Stop at this spot',
    shortLabel: 'Here',
    shortcut: '.',
    keys: key('.'),
    category: 'Keys',
  },
  {
    id: 'select-all',
    label: 'Select all',
    shortLabel: 'All',
    shortcut: ',',
    keys: key(','),
    category: 'Keys',
  },
  {
    id: 'menu-mode',
    label: 'Switch between using and describing',
    shortLabel: 'Describe',
    shortcut: '!',
    keys: key('!'),
    category: 'Keys',
  },
  {
    id: 'describe-selected',
    label: 'Describe the selected item',
    shortLabel: 'Describe',
    shortcut: '?',
    keys: key('?'),
    category: 'Keys',
  },
  {
    id: 'equip-toggle',
    label: 'Switch between equipping and unequipping',
    shortLabel: 'Equip ⇄',
    shortcut: 'Tab',
    keys: key('Tab'),
    category: 'Keys',
  },
  {
    id: 'travel-repeat',
    label: 'Travel to the last destination',
    shortLabel: 'Repeat',
    shortcut: 'Tab',
    keys: key('Tab'),
    category: 'Keys',
  },
  {
    id: 'travel-altars',
    label: 'Altars (travel to a god)',
    shortLabel: 'Altars',
    shortcut: '_',
    keys: key('_'),
    category: 'Keys',
  },
  // Level map (X) and look cursor (x) keys: cmd-keys.h CMD_MAP_*, CMD_TARGET_*.
  {
    id: 'cursor-altar',
    label: 'Next altar',
    shortLabel: 'Altar',
    shortcut: '_',
    keys: key('_'),
    category: 'Keys',
  },
  {
    id: 'cursor-portal',
    label: 'Next portal or shop',
    shortLabel: 'Portal',
    shortcut: '\\',
    keys: key('\\'),
    category: 'Keys',
  },
  {
    id: 'cursor-trap',
    label: 'Next trap',
    shortLabel: 'Trap',
    shortcut: '^',
    keys: key('^'),
    category: 'Keys',
  },
  {
    id: 'cursor-item',
    label: 'Next item',
    shortLabel: 'Item',
    shortcut: "'",
    keys: key("'"),
    category: 'Keys',
  },
  {
    id: 'cursor-exclusion',
    label: 'Next travel exclusion',
    shortLabel: 'Excluded',
    shortcut: 'E',
    keys: key('E'),
    category: 'Keys',
  },
  {
    id: 'cursor-waypoint',
    label: 'Next waypoint',
    shortLabel: 'Waypoint',
    shortcut: 'W',
    keys: key('W'),
    category: 'Keys',
  },
  {
    id: 'cursor-you',
    label: 'Back to you',
    shortLabel: 'You',
    shortcut: '@',
    keys: key('@'),
    category: 'Keys',
  },
  {
    id: 'exclude',
    label: 'Travel exclusion: keep away from here',
    shortLabel: 'Exclude',
    shortcut: 'e',
    keys: key('e'),
    category: 'Keys',
  },
  {
    id: 'exclude-radius',
    label: 'Change the exclusion’s size',
    shortLabel: 'Size',
    shortcut: 'R',
    keys: key('R'),
    category: 'Keys',
  },
  {
    id: 'waypoint-add',
    label: 'Set a waypoint here',
    shortLabel: 'Set waypoint',
    shortcut: 'w',
    keys: key('w'),
    category: 'Keys',
  },
  {
    id: 'level-previous',
    label: 'Map of the level above',
    shortLabel: 'Level ▲',
    shortcut: '[',
    keys: key('['),
    category: 'Keys',
  },
  {
    id: 'level-next',
    label: 'Map of the level below',
    shortLabel: 'Level ▼',
    shortcut: ']',
    keys: key(']'),
    category: 'Keys',
  },
  {
    id: 'level-go',
    label: 'Map of another level',
    shortLabel: 'Other level',
    shortcut: 'G',
    keys: key('G'),
    category: 'Keys',
  },
  {
    id: 'category-previous',
    label: 'Previous category',
    shortLabel: '◀',
    shortcut: '←',
    keys: key('ArrowLeft'),
    category: 'Keys',
  },
  {
    id: 'category-next',
    label: 'Next category',
    shortLabel: '▶',
    shortcut: '→',
    keys: key('ArrowRight'),
    category: 'Keys',
  },
  {
    id: 'god-join',
    label: 'Join this religion',
    shortLabel: 'Join',
    shortcut: 'J',
    keys: key('J'),
    category: 'Keys',
  },
  {
    id: 'god-pane',
    label: 'Overview, powers, wrath',
    shortLabel: 'More ▸',
    shortcut: '!',
    keys: key('!'),
    category: 'Keys',
  },
  { id: 'always', label: 'Always', shortLabel: 'Always', shortcut: 'A', keys: key('A'), category: 'Keys' },
  { id: 'stat-str', label: 'Strength', shortLabel: 'Str', shortcut: 'S', keys: key('S'), category: 'Keys' },
  {
    id: 'stat-int',
    label: 'Intelligence',
    shortLabel: 'Int',
    shortcut: 'I',
    keys: key('I'),
    category: 'Keys',
  },
  { id: 'stat-dex', label: 'Dexterity', shortLabel: 'Dex', shortcut: 'D', keys: key('D'), category: 'Keys' },
];

const BY_ID = new Map(DCSS_COMMANDS.map((command) => [command.id, command]));

export function findCommand(id: string): DcssCommand | undefined {
  return BY_ID.get(id);
}

const PAD = {
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  center: 'wait',
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
} as const;

/** The command a latch turns a pad move into: Run (Shift) or Attack (Ctrl). */
export function latchedMove(moveId: string, latch: 'run' | 'attack'): KeySpec | null {
  if (!moveId.startsWith('move-')) return null;
  const move = findCommand(moveId);
  if (!move) return null;
  if (latch === 'run') return { ...move.keys, key: move.keys.key.toUpperCase(), shift: true };
  return findCommand(moveId.replace('move-', 'attack-'))?.keys ?? null;
}

/**
 * Commands the palette ("More") lists: all but single moves (and the attacks
 * the Attack latch sends) and keys that answer prompts.
 */
export const PALETTE = DCSS_COMMANDS.filter(
  (command) =>
    !command.id.startsWith('move-') && !command.id.startsWith('attack-') && command.category !== 'Keys',
).map((command) => command.id);

export const DCSS_TOUCH_LAYOUT: TouchControlLayout = {
  directionPad: PAD,
  actions: ['explore', 'travel', 'cast', 'inventory', 'look', SHELL_COMMAND.palette],
  palette: PALETTE,
};

/** What the game is waiting for, from the WebTiles messages. */
export type DcssContext =
  | 'launcher'
  | 'loading'
  | 'start'
  | 'map'
  | 'menu'
  | 'popup'
  | 'more'
  | 'yesno'
  | 'prompt'
  | 'text'
  /** Choosing a target along a path: firing, throwing, casting (TARGET_PATH). */
  | 'aim'
  /** The look cursor, or a spot to target (TARGET). */
  | 'look'
  /** A direction (TARGET_DIR). */
  | 'direction'
  | 'level-map'
  /** The skill menu (a dialog of the shell's: upstream's client has no drawing of it). */
  | 'skills'
  | 'busy'
  /** After death or quitting: the inventory, then "Goodbye" with the scores. */
  | 'game-over';

/** What the docks follow besides the context. Everything but health and the latches is optional. */
export interface ControlState {
  hp: number;
  hpMax: number;
  /** The Run latch (Shift for the next direction). */
  run: boolean;
  /** The Attack latch (Ctrl for the next direction). */
  attack?: boolean;
  /** Monsters in view and what is underfoot, from the client's map. */
  map?: MapContext;
  /** player.quiver_desc: the quivered action ("Throw: 3 darts"). */
  quiver?: string;
  /** Carrying the Orb, or Zot is approaching: getting off the level comes first. */
  escape?: boolean;
  /** Whether the character has spells, once known. */
  caster?: boolean | null;
  /** Kinds of things carried, once the game has said: no Quaff without a potion. */
  carried?: Carried;
  /** What the engine says of itself: items to pick up here, what is underfoot, what can be used. */
  here?: { items?: number; feature?: string; memorise?: boolean; abilities?: boolean };
  /** Kinds of things in the pack (the pages its menus turn through). */
  pages?: number;
  /** The innermost popup: its type, the keys it offers, a god's altar, its question. */
  popup?: { type: string; keys: readonly KeyHint[]; altar?: boolean; asks?: boolean } | null;
  /** A one-key prompt's choices, from its own words. */
  prompt?: Prompt | null;
  /** The spell to confirm ("Casting: Magic Dart"). */
  casting?: string | null;
  /** The innermost open menu. */
  menu?: MenuInfo | null;
  /** The stat increase prompt. */
  statPrompt?: boolean;
  /** Character creation's extra keys (Recommended, Random...). */
  startKeys?: readonly { label: string; key: string }[];
  /** The word a text prompt asks to be typed to confirm ("quit"), while it waits. */
  confirmWord?: string | null;
}

/** Types a word, then Enter (`type:quit`): a prompt's confirmation word as one button. */
export const TYPE = 'type:';

/** A key of the game's own, by name (`key:+`, `key:Tab`, `key:Ctrl-F`), read from its own screens. */
export const KEY = 'key:';

/** The key a `key:` command presses. */
export function keySpec(commandId: string): KeySpec | null {
  const found = keyFor(commandId.slice(KEY.length)) ?? { key: commandId.slice(KEY.length) };
  return found.ctrl ? ctrl(found.key) : key(found.key);
}

const isEnter = (hint: KeyHint) => hint.key.toLowerCase() === 'enter';

/** Keys of the menus' help with a command of their own here. */
const HINTED: Record<string, string> = {
  '!': 'menu-mode',
  '?': 'describe-selected',
  tab: 'equip-toggle',
};

/** The keys a screen's own help names, as buttons (without moving about and closing). */
function hinted(hints: readonly KeyHint[]): TouchAction[] {
  return hints
    .filter((hint) => !isNavigation(hint) && !isEnter(hint))
    .map((hint) => ({
      command: HINTED[hint.key.toLowerCase()] ?? `${KEY}${hint.key}`,
      label: hintLabel(hint),
    }));
}

const a = (command: string, extra: Omit<TouchAction, 'command'> = {}): TouchAction => ({ command, ...extra });

/**
 * The Fire button's label from the quivered action: "Throw: 3 darts",
 * "Fire: +0 shortbow", "Cast: Magic Dart". Null when nothing is quivered.
 */
export function quiverLabel(desc: string | undefined): string | null {
  const text = plainText(desc ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  // quiver.cc quiver_description(): "<Verb>: [slot) ]<what>".
  const match = /^([^:]{1,24}):\s*(?:[a-zA-Z]\)\s*)?(.+)$/.exec(text);
  if (!match) return null;
  return `${match[1]}: ${match[2]}`;
}

/** The stairs button: what `<`/`>` would do here (main.cc _can_take_stairs), else Travel. */
function stairsAction(underfoot: Underfoot | null, escape: boolean, feature?: string): TouchAction {
  const fan = ['downstairs', 'upstairs', 'travel', 'map', 'search'];
  const make = (command: string, label: string, primary: boolean): TouchAction =>
    a(command, {
      label,
      alternates: fan.filter((id) => id !== command),
      ...(primary || escape ? { emphasis: 'primary' as const } : {}),
    });
  // The way out of the dungeon only ends the game, until you have the Orb.
  if (feature === 'exit_dungeon')
    return escape ? make('upstairs', 'Leave <', true) : make('travel', 'Travel', false);
  switch (underfoot) {
    case 'down':
    case 'branch':
      return make('downstairs', 'Down >', true);
    case 'portal':
      return make('downstairs', 'Enter >', true);
    // Arriving puts you on these: they lead only when leaving is urgent.
    case 'up':
      return make('upstairs', 'Up <', false);
    case 'exit':
      return make('upstairs', 'Exit <', false);
    // Up and down both work for altars and shops.
    case 'altar':
      return make('downstairs', 'Pray', true);
    case 'shop':
      return make('downstairs', 'Shop', true);
    default:
      return make('travel', 'Travel', false);
  }
}

const LOOK_FAN = ['map', 'full-view', 'character', 'skills', 'resists', 'overview', 'mutations'];
const MAGIC_FAN = ['evoke', 'memorise', 'spells', 'religion', 'force-cast'];

/** The map docks: exploring, or fighting when hostile monsters are in view. */
function mapControls(state: ControlState): TouchControlLayout {
  const map = state.map ?? NO_MAP_CONTEXT;
  const latch = state.run
    ? a('run', { label: 'Run ⇧', active: true })
    : state.attack
      ? a('attack', { label: 'Attack ⌃', active: true })
      : null;
  // Non-casters lead with learning a spell when they have found one they can,
  // else their abilities, else what they can evoke.
  const others = (id: string) => ['abilities', 'cast', ...MAGIC_FAN].filter((other) => other !== id);
  const magicId =
    state.caster !== false
      ? 'cast'
      : state.here?.memorise
        ? 'memorise'
        : state.here?.abilities === false
          ? 'evoke'
          : 'abilities';
  const magic = a(magicId, { alternates: others(magicId) });
  const look = a('look', { alternates: LOOK_FAN });
  const more = a(SHELL_COMMAND.palette, { label: 'More' });

  const wounded = state.hpMax > 0 && state.hp < state.hpMax * 0.5;
  if (map.hostiles > 0) {
    // Auto-explore and resting are refused with monsters in view.
    const label = quiverLabel(state.quiver);
    // At half health or less DCSS refuses autofight and one-tap fire ("You are
    // too injured to fight recklessly!", quiver.cc autofight_check); an attack
    // or a shot aimed by hand still goes.
    const injured = state.hpMax > 0 && state.hp * 2 <= state.hpMax;
    // A nasty monster (upstream's monster list colours it red), or a tough one
    // while badly hurt: a potion, a scroll, or the stairs underfoot lead.
    const perilous = map.maxThreat >= 3 || (map.maxThreat >= 2 && injured);
    const primary = { emphasis: 'primary' as const };
    const fight = injured
      ? a('primary-attack', {
          label: 'Attack',
          ...(perilous ? {} : primary),
          alternates: ['fire', 'attack', 'weapon-swap', 'wait', 'shout'],
        })
      : a('autofight', {
          ...(perilous ? {} : primary),
          alternates: ['primary-attack', 'attack', 'weapon-swap', 'wait', 'shout'],
        });
    const fire = injured
      ? a('fire', {
          label: label ?? 'Fire',
          alternates: ['quiver', 'quiver-next', 'quiver-previous', 'fire-item'],
        })
      : a('autofire', {
          label: label ?? 'Fire',
          alternates: ['fire', 'quiver', 'quiver-next', 'quiver-previous', 'fire-item'],
        });
    const { potions, scrolls, wands } = state.carried ?? { potions: true, scrolls: true, wands: false };
    const pack = ['inventory', 'equip', 'unequip', 'pickup'];
    // Only what is in the pack gets a button: potions, or else scrolls, or else wands.
    const quaff = potions ? [a('quaff', { alternates: ['read', 'evoke', ...pack] })] : [];
    // Teleportation, blinking and fog are scrolls: when it matters Read has a button of its own.
    const read = scrolls ? [a('read', { alternates: ['evoke', 'quaff', ...pack] })] : [];
    const evoke =
      wands && magicId !== 'evoke' ? [a('evoke', { alternates: ['quaff', 'read', ...pack] })] : [];
    const useful = [...quaff, ...read, ...evoke].slice(0, 1);
    const stairsHere =
      (map.underfoot === 'down' ||
        map.underfoot === 'up' ||
        map.underfoot === 'branch' ||
        map.underfoot === 'exit') &&
      (state.here?.feature !== 'exit_dungeon' || !!state.escape);
    const stairs = stairsHere ? [stairsAction(map.underfoot, true, state.here?.feature)] : [];
    const plainStairs = stairs.map((action) => ({ ...action, emphasis: undefined }));
    let actions: TouchAction[];
    if (!perilous && !injured && !state.escape) {
      actions = [fight, fire, ...plainStairs, magic, ...useful, ...(stairsHere ? [] : [look]), more];
    } else {
      const rescue = [...quaff, ...read, ...(potions && scrolls ? [] : evoke)];
      // A god's powers count for spellcasters too when it matters.
      const powers =
        magicId === 'cast' && state.here?.abilities
          ? [a('abilities', { alternates: ['cast', ...MAGIC_FAN] })]
          : [];
      const shaken = perilous || injured;
      actions = state.escape
        ? // On the run with the Orb, or from Zot: leave, or read a way out.
          [...stairs, ...(shaken ? [...rescue, fight] : [fight, ...rescue]), fire, magic, ...powers]
        : !perilous
          ? // Badly hurt, but nobody here is much of a danger.
            [fight, ...rescue, ...plainStairs, fire, magic, ...powers]
          : // With someone next to them who will follow, the hurt drink or read first.
            injured && map.adjacent > 0
            ? [...rescue, ...plainStairs, fight, fire, magic, ...powers]
            : [...stairs, ...rescue, fight, fire, magic, ...powers];
      if (actions.length > 6) actions = actions.filter((action) => action !== fire);
      actions = [
        ...actions.map((action, i) => ({ ...action, emphasis: i === 0 ? ('primary' as const) : undefined })),
        ...(actions.length < 6 ? [look] : []),
        more,
      ];
    }
    return { directionPad: PAD, actions: latch ? [latch, ...actions] : actions, palette: PALETTE };
  }

  const fan = ['wait', 'run', 'autofight', 'attack', 'quiver', 'weapon-swap'];
  const lead =
    latch ??
    (wounded
      ? a('rest', { emphasis: 'primary', alternates: ['explore', ...fan] })
      : a('explore', { alternates: ['rest', ...fan] }));
  const stairs = stairsAction(map.underfoot, !!state.escape, state.here?.feature);
  // Things here to pick up (what autopickup leaves).
  const pickup = state.here?.items
    ? [a('pickup', { alternates: ['inspect-floor', 'autopickup', 'drop'] })]
    : [];
  const pack = a('inventory', {
    alternates: ['pickup', 'equip', 'unequip', 'quaff', 'read', 'drop', 'inspect-floor'],
  });
  return {
    directionPad: PAD,
    // With the Orb, or with Zot approaching, leaving the level comes first.
    actions: state.escape
      ? [stairs, lead, magic, pack, look, more]
      : [lead, ...pickup, stairs, magic, pack, look, more],
    palette: PALETTE,
  };
}

/** Menus: the keys their own help names, and paging. */
function menuControls(menu: MenuInfo | null | undefined, pages = 1): TouchControlLayout {
  const close = a('cancel', { label: 'Close' });
  const type = a(SHELL_COMMAND.keyboard, { label: 'Type' });
  // The interlevel travel prompt (travel.cc TravelPromptMenu): branches are
  // its items; these are its keys.
  if (menu?.tag === 'travel') {
    return {
      actions: [
        a('downstairs', { label: 'Down >', emphasis: 'primary' }),
        a('upstairs', { label: 'Up <' }),
        a('travel-repeat'),
        a('travel-altars'),
        close,
        type,
      ],
      palette: PALETTE,
    };
  }
  const keys = menu ? [...parseTitle(menu.title).keys, ...menu.keys] : [];
  const enter = keys.find((hint) => isEnter(hint) && hint.label);
  const many = !!menu && (menu.tag === 'pickup' || !!(menu.flags & MenuFlag.MULTISELECT));
  const confirm = a('confirm', {
    label: enter ? enter.label : many ? 'Accept' : 'Select',
    emphasis: 'primary',
  });
  const hints = hinted(keys).slice(0, 4);
  // The pack and the drop list show one kind of item at a time.
  const categories =
    menu?.categories && pages > 1
      ? [a('category-previous', { label: '◀ Category' }), a('category-next', { label: 'Category ▶' })]
      : [];
  const page = a('page-down', { alternates: ['page-up', 'line-down', 'line-up'] });
  // Lists to act on (pick up, drop, quaff, read, equip...): the choice nearest the thumb.
  if (many || menu?.tag === 'use_item') {
    return {
      actions: [
        confirm,
        // (invent.cc: "," marks nothing in the drop list; "*" inverts what is marked.)
        ...(menu?.tag === 'pickup' ? [a('select-all')] : []),
        ...(menu?.tag === 'inventory' && many && !(menu.flags & MenuFlag.QUIET_SELECT)
          ? [a(`${KEY}*`, { label: 'All / invert' })]
          : []),
        ...categories.slice().reverse(),
        ...hints,
        page,
        close,
        type,
      ],
      palette: PALETTE,
    };
  }
  return {
    actions: [
      ...categories,
      ...hints,
      type,
      confirm,
      ...(hints.length + categories.length > 1
        ? [page]
        : [a('page-up', { alternates: ['line-up'] }), a('page-down', { alternates: ['line-down'] })]),
      close,
    ],
    reading: true,
    palette: PALETTE,
  };
}

/** Descriptions, god screens and pages of text: what they say can be done, and paging. */
function popupControls(popup: ControlState['popup']): TouchControlLayout {
  const close = a('cancel', { label: 'Close' });
  if (popup?.asks)
    return {
      actions: [a('yes', { emphasis: 'primary' }), a('no'), a('cancel', { label: 'Cancel' })],
      palette: PALETTE,
    };
  const actions = hinted(popup?.keys ?? []);
  if (popup?.type === 'describe-god') {
    if (popup.altar) actions.push(a('god-join', { emphasis: 'primary' }));
    actions.push(a('god-pane'));
  }
  return {
    actions: actions.length
      ? [...actions.slice(0, 8), a('page-down', { alternates: ['page-up', 'line-down', 'line-up'] }), close]
      : [
          // Letters go to other pages of the help; other texts have only their pages.
          ...(popup?.type === 'formatted-scroller' ? [a(SHELL_COMMAND.keyboard, { label: 'Type' })] : []),
          a('page-up', { alternates: ['line-up'] }),
          a('page-down', { alternates: ['line-down'] }),
          close,
        ],
    reading: true,
    palette: PALETTE,
  };
}

/** One-key prompts: the keys their own words name. */
function promptControls(state: ControlState): TouchControlLayout {
  const cancel = a('cancel', { label: 'Cancel' });
  const type = a(SHELL_COMMAND.keyboard, { label: 'Type' });
  if (state.casting)
    return {
      actions: [
        a('confirm', { label: `Cast ${state.casting}`, emphasis: 'primary' }),
        a('list', { label: 'Other spell' }),
        cancel,
      ],
      palette: PALETTE,
    };
  const prompt = state.prompt;
  if (prompt?.quantity)
    return {
      actions: [
        ...(prompt.quantity.all ? [a('confirm', { label: 'All', emphasis: 'primary' })] : []),
        type,
        cancel,
      ],
      palette: PALETTE,
    };
  if (prompt?.choices.length)
    return {
      actions: [
        ...prompt.choices.slice(0, 8).map((choice) => a(`${KEY}${choice.key}`, { label: choice.label })),
        ...(prompt.choices.length > 8 ? [type] : []),
        cancel,
      ],
      reading: true,
      palette: PALETTE,
    };
  // "Quaff which item?" and similar: the choices are a key away, or typed.
  return {
    actions: [
      a('list', { label: 'Choices', emphasis: 'primary' }),
      type,
      a('confirm', { label: 'OK' }),
      cancel,
    ],
    palette: PALETTE,
  };
}

/**
 * The dock for each context. In the map, six buttons cover everything:
 * long-press any of them for related actions, and "More" lists every command.
 */
export function controlsFor(context: DcssContext, state: ControlState): TouchControlLayout {
  switch (context) {
    case 'launcher':
      return { actions: [], palette: [] };
    case 'loading':
      // DCSS is starting (the start screen shows its progress); there is nothing to press yet.
      return { actions: [], palette: [] };
    case 'busy':
      return { actions: [a('cancel', { label: 'Stop' })], palette: PALETTE };
    case 'start':
      // OK takes the option shown (a first tap on one shows what it is), then the
      // screen's own extra keys (Recommended, Random...), Back.
      return {
        actions: [
          // (This step's two, "Recommended species" and "Random species": the whole-character
          // ones stay at the bottom of the list, leaving room on screen for it.)
          ...(state.startKeys ?? [])
            .slice(0, 2)
            .map((entry) => a(`${KEY}${entry.key}`, { label: entry.label })),
          ...((state.startKeys ?? []).length ? [] : [a(SHELL_COMMAND.keyboard, { label: 'Type' })]),
          a('cancel', { label: 'Back' }),
          a('confirm', { label: 'OK', emphasis: 'primary' }),
        ],
        reading: true,
        palette: PALETTE,
      };
    case 'more':
      return {
        actions: [
          a('continue', { label: 'Continue', emphasis: 'primary', wide: true }),
          a('cancel', { label: 'Skip' }),
        ],
        palette: PALETTE,
      };
    case 'yesno':
      return {
        actions: [
          a('yes', { emphasis: 'primary' }),
          a('no'),
          ...(state.menu?.always ? [a('always')] : []),
          a('cancel', { label: 'Cancel' }),
        ],
        palette: PALETTE,
      };
    case 'prompt':
      // Level-up: the game waits for S, I or D (Escape does not cancel it).
      if (state.statPrompt) {
        return {
          actions: [
            a('stat-str'),
            a('stat-int'),
            a('stat-dex'),
            a(SHELL_COMMAND.keyboard, { label: 'Type' }),
          ],
          reading: true,
          palette: PALETTE,
        };
      }
      return promptControls(state);
    case 'text':
      // "Are you sure you want to abandon this character? (Confirm with "quit".)": the word as a button.
      if (state.confirmWord)
        return {
          actions: [
            a(`${TYPE}${state.confirmWord}`, {
              label: state.confirmWord === 'quit' ? 'Abandon character' : `Confirm (${state.confirmWord})`,
              emphasis: 'primary',
            }),
            a('cancel', { label: 'Cancel' }),
          ],
          palette: PALETTE,
        };
      return {
        actions: [
          a(SHELL_COMMAND.keyboard, { label: 'Type', emphasis: 'primary' }),
          a('confirm', { label: 'OK' }),
          a('cancel', { label: 'Cancel' }),
        ],
        palette: PALETTE,
      };
    case 'game-over':
      // The inventory, then "Goodbye" (any key leaves each).
      return {
        actions: [
          a('cancel', { label: 'Continue', emphasis: 'primary', wide: true }),
          ...(state.menu ? [a('page-up'), a('page-down')] : []),
        ],
        palette: [],
      };
    case 'menu':
      return menuControls(state.menu, state.pages);
    case 'popup':
      return popupControls(state.popup);
    case 'skills':
      // Its dialog has its own buttons (sheets.ts).
      return { actions: [a('cancel', { label: 'Close' })], palette: PALETTE };
    case 'aim':
      return {
        directionPad: PAD,
        actions: [
          a('confirm', { label: 'Fire', emphasis: 'primary', alternates: ['target-here'] }),
          a('next-target', { alternates: ['previous-target', 'describe-target'] }),
          a('quiver-next', { alternates: ['quiver-previous'] }),
          a('cancel', { label: 'Cancel' }),
        ],
        palette: PALETTE,
      };
    case 'look':
      return {
        directionPad: PAD,
        actions: [
          a('confirm', { label: 'Select', emphasis: 'primary', alternates: ['target-here', 'exclude'] }),
          a('next-target', { alternates: ['previous-target', 'cursor-item'] }),
          a('describe-target', { label: 'Info' }),
          a('downstairs', {
            label: 'Stairs',
            alternates: ['upstairs', 'cursor-altar', 'cursor-portal', 'cursor-trap'],
          }),
          a('cancel', { label: 'Cancel' }),
        ],
        palette: PALETTE,
      };
    case 'direction':
      return { directionPad: PAD, actions: [a('cancel', { label: 'Cancel' })], palette: PALETTE };
    case 'level-map':
      return {
        directionPad: PAD,
        actions: [
          a('confirm', { label: 'Travel', emphasis: 'primary' }),
          a('downstairs', {
            label: 'Stairs >',
            alternates: [
              'upstairs',
              'cursor-altar',
              'cursor-portal',
              'cursor-trap',
              'cursor-item',
              'cursor-you',
            ],
          }),
          a('level-next', { alternates: ['level-previous', 'level-go'] }),
          a('describe-target', {
            label: 'Info',
            alternates: ['annotate', 'waypoint-add', 'cursor-waypoint'],
          }),
          a('exclude', { alternates: ['exclude-radius', 'cursor-exclusion'] }),
          a('cancel', { label: 'Close' }),
        ],
        palette: PALETTE,
      };
    case 'map':
      return mapControls(state);
  }
}
