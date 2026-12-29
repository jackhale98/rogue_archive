// SPDX-License-Identifier: NGPL
/**
 * NetHack's commands on their original keys (Guidebook, "Commands"; the
 * default keys, number_pad off), the shell's key mapping, and the touch
 * controls for each context the window port reports.
 */
import {
  SHELL_COMMAND,
  type GameCommandDescriptor,
  type GameInput,
  type TouchAction,
  type TouchControlLayout,
} from '@rogue-archive/game-api';
import { DIR_ARROWS, DIR_KEYS, HORN_CURES, MAJOR_TROUBLE, TROUBLE, type NetHackState } from './state.ts';
import { choicesFor, leadChoice } from './sheets.ts';
import type { NhContext, NhFrame } from './windowport.ts';

const k = (key: string): number[] => [...key].map((c) => c.charCodeAt(0));
const ctrl = (letter: string): number => letter.toUpperCase().charCodeAt(0) - 64;
/** An extended command: #, its name, Enter. */
const ext = (name: string): number[] => [35, ...k(name), 13];

export interface NetHackCommand extends GameCommandDescriptor {
  keys: number[];
}

export const NETHACK_COMMANDS: NetHackCommand[] = [
  { id: 'move-nw', label: 'Move up-left', shortcut: 'y', keys: k('y'), category: 'Movement' },
  { id: 'move-n', label: 'Move up', shortcut: 'k', keys: k('k'), category: 'Movement' },
  { id: 'move-ne', label: 'Move up-right', shortcut: 'u', keys: k('u'), category: 'Movement' },
  { id: 'move-w', label: 'Move left', shortcut: 'h', keys: k('h'), category: 'Movement' },
  { id: 'move-e', label: 'Move right', shortcut: 'l', keys: k('l'), category: 'Movement' },
  { id: 'move-sw', label: 'Move down-left', shortcut: 'b', keys: k('b'), category: 'Movement' },
  { id: 'move-s', label: 'Move down', shortcut: 'j', keys: k('j'), category: 'Movement' },
  { id: 'move-se', label: 'Move down-right', shortcut: 'n', keys: k('n'), category: 'Movement' },
  {
    id: 'rest',
    label: 'Rest one move',
    shortLabel: 'Rest',
    shortcut: '.',
    keys: k('.'),
    category: 'Movement',
  },
  { id: 'search', label: 'Search', shortLabel: 'Search', shortcut: 's', keys: k('s'), category: 'Movement' },
  {
    id: 'search-20',
    label: 'Search 20 times',
    shortLabel: 'Search ×20',
    shortcut: '20s',
    keys: k('20s'),
    category: 'Movement',
  },
  {
    id: 'travel',
    label: 'Travel to a place',
    shortLabel: 'Travel',
    shortcut: '_',
    keys: k('_'),
    category: 'Movement',
  },
  {
    id: 'downstairs',
    label: 'Go down',
    shortLabel: 'Down',
    shortcut: '>',
    keys: k('>'),
    category: 'Movement',
  },
  { id: 'upstairs', label: 'Go up', shortLabel: 'Up', shortcut: '<', keys: k('<'), category: 'Movement' },
  { id: 'pickup', label: 'Pick up', shortLabel: 'Pick up', shortcut: ',', keys: k(','), category: 'Items' },
  { id: 'inventory', label: 'Inventory', shortLabel: 'Pack', shortcut: 'i', keys: k('i'), category: 'Items' },
  { id: 'eat', label: 'Eat', shortLabel: 'Eat', shortcut: 'e', keys: k('e'), category: 'Items' },
  {
    id: 'quaff',
    label: 'Quaff a potion',
    shortLabel: 'Quaff',
    shortcut: 'q',
    keys: k('q'),
    category: 'Items',
  },
  { id: 'read', label: 'Read', shortLabel: 'Read', shortcut: 'r', keys: k('r'), category: 'Items' },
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
    label: 'Take off armor',
    shortLabel: 'Take off',
    shortcut: 'T',
    keys: k('T'),
    category: 'Items',
  },
  {
    id: 'put-on',
    label: 'Put on an accessory',
    shortLabel: 'Put on',
    shortcut: 'P',
    keys: k('P'),
    category: 'Items',
  },
  {
    id: 'remove',
    label: 'Remove an accessory',
    shortLabel: 'Remove',
    shortcut: 'R',
    keys: k('R'),
    category: 'Items',
  },
  {
    id: 'apply',
    label: 'Apply (use) a tool',
    shortLabel: 'Apply',
    shortcut: 'a',
    keys: k('a'),
    category: 'Items',
  },
  { id: 'drop', label: 'Drop', shortLabel: 'Drop', shortcut: 'd', keys: k('d'), category: 'Items' },
  {
    id: 'drop-many',
    label: 'Drop several things',
    shortLabel: 'Drop…',
    shortcut: 'D',
    keys: k('D'),
    category: 'Items',
  },
  { id: 'zap', label: 'Zap a wand', shortLabel: 'Zap', shortcut: 'z', keys: k('z'), category: 'Combat' },
  { id: 'cast', label: 'Cast a spell', shortLabel: 'Cast', shortcut: 'Z', keys: k('Z'), category: 'Combat' },
  { id: 'throw', label: 'Throw', shortLabel: 'Throw', shortcut: 't', keys: k('t'), category: 'Combat' },
  {
    id: 'fire',
    label: 'Fire from the quiver',
    shortLabel: 'Fire',
    shortcut: 'f',
    keys: k('f'),
    category: 'Combat',
  },
  {
    id: 'fight',
    label: 'Fight in a direction',
    shortLabel: 'Fight',
    shortcut: 'F',
    keys: k('F'),
    category: 'Combat',
  },
  {
    id: 'kick',
    label: 'Kick',
    shortLabel: 'Kick',
    shortcut: 'Ctrl+D',
    keys: [ctrl('d')],
    category: 'Combat',
  },
  { id: 'open', label: 'Open a door', shortLabel: 'Open', shortcut: 'o', keys: k('o'), category: 'Actions' },
  {
    id: 'close',
    label: 'Close a door',
    shortLabel: 'Close',
    shortcut: 'c',
    keys: k('c'),
    category: 'Actions',
  },
  {
    id: 'pray',
    label: 'Pray',
    shortLabel: 'Pray',
    shortcut: '#pray',
    keys: ext('pray'),
    category: 'Actions',
  },
  {
    id: 'loot',
    label: 'Loot a box',
    shortLabel: 'Loot',
    shortcut: '#loot',
    keys: ext('loot'),
    category: 'Actions',
  },
  {
    id: 'engrave',
    label: 'Engrave',
    shortLabel: 'Engrave',
    shortcut: 'E',
    keys: k('E'),
    category: 'Actions',
  },
  {
    id: 'chat',
    label: 'Chat',
    shortLabel: 'Chat',
    shortcut: '#chat',
    keys: ext('chat'),
    category: 'Actions',
  },
  {
    id: 'enhance',
    label: 'Enhance skills',
    shortLabel: 'Enhance',
    shortcut: '#enhance',
    keys: ext('enhance'),
    category: 'Actions',
  },
  {
    id: 'extended',
    label: 'Extended command',
    shortLabel: '#',
    shortcut: '#',
    keys: k('#'),
    category: 'Actions',
  },
  {
    id: 'look-here',
    label: 'Look here',
    shortLabel: 'Look here',
    shortcut: ':',
    keys: k(':'),
    category: 'Information',
  },
  {
    id: 'farlook',
    label: 'Look at a place',
    shortLabel: 'Look',
    shortcut: ';',
    keys: k(';'),
    category: 'Information',
  },
  {
    id: 'discoveries',
    label: 'Discoveries',
    shortLabel: 'Known',
    shortcut: '\\',
    keys: k('\\'),
    category: 'Information',
  },
  {
    id: 'equipment',
    label: 'Equipment in use',
    shortLabel: 'Worn',
    shortcut: '*',
    keys: k('*'),
    category: 'Information',
  },
  {
    id: 'spells',
    label: 'Known spells',
    shortLabel: 'Spells',
    shortcut: '+',
    keys: k('+'),
    category: 'Information',
  },
  {
    id: 'attributes',
    label: 'Attributes',
    shortLabel: 'You',
    shortcut: 'Ctrl+X',
    keys: [ctrl('x')],
    category: 'Information',
  },
  {
    id: 'overview',
    label: 'Dungeon overview',
    shortLabel: 'Overview',
    shortcut: 'Ctrl+O',
    keys: [ctrl('o')],
    category: 'Information',
  },
  {
    id: 'messages',
    label: 'Previous messages',
    shortLabel: 'Messages',
    shortcut: 'Ctrl+P',
    keys: [ctrl('p')],
    category: 'Information',
  },
  { id: 'help', label: 'Help', shortLabel: 'Help', shortcut: '?', keys: k('?'), category: 'Information' },
  { id: 'save', label: 'Save and quit', shortLabel: 'Save', shortcut: 'S', keys: k('S'), category: 'Game' },
  {
    id: 'quit',
    label: 'Quit without saving (the game ends)',
    shortLabel: 'Quit',
    shortcut: '#quit',
    keys: ext('quit'),
    category: 'Game',
  },
  { id: 'options', label: 'Options', shortLabel: 'Options', shortcut: 'O', keys: k('O'), category: 'Game' },
  {
    id: 'redraw',
    label: 'Redraw the screen',
    shortLabel: 'Redraw',
    shortcut: 'Ctrl+R',
    keys: [ctrl('r')],
    category: 'Game',
  },
  {
    id: 'rush',
    label: 'Rush (g + direction)',
    shortLabel: 'Rush',
    shortcut: 'g',
    keys: k('g'),
    category: 'Movement',
  },
  {
    id: 'retravel',
    label: 'Travel to the same place again',
    shortLabel: 'Travel again',
    shortcut: 'Ctrl+_',
    keys: [31],
    category: 'Movement',
  },
  {
    id: 'swap-weapons',
    label: 'Swap the wielded weapon with the other one',
    shortLabel: 'Swap',
    shortcut: 'x',
    keys: k('x'),
    category: 'Combat',
  },
  {
    id: 'two-weapon',
    label: 'Fight with two weapons, or stop',
    shortLabel: 'Two weapons',
    shortcut: 'X',
    keys: k('X'),
    category: 'Combat',
  },
  {
    id: 'take-off-all',
    label: 'Take off several things',
    shortLabel: 'Take off…',
    shortcut: 'A',
    keys: k('A'),
    category: 'Items',
  },
  {
    id: 'autopickup',
    label: 'Turn autopickup on or off',
    shortLabel: 'Autopickup',
    shortcut: '@',
    keys: k('@'),
    category: 'Items',
  },
  {
    id: 'teleport',
    label: 'Teleport (when you can)',
    shortLabel: 'Teleport',
    shortcut: 'Ctrl+T',
    keys: [ctrl('t')],
    category: 'Actions',
  },
  {
    id: 'repeat',
    label: 'Repeat the last command',
    shortLabel: 'Again',
    shortcut: 'Ctrl+A',
    keys: [ctrl('a')],
    category: 'Actions',
  },
  {
    id: 'request-menu',
    label: 'Do the next command another way (m)',
    shortLabel: 'Ask first',
    shortcut: 'm',
    keys: k('m'),
    category: 'Actions',
  },
  {
    id: 'call',
    label: 'Name a creature, an object, a kind of object or this level',
    shortLabel: 'Call',
    shortcut: 'C',
    keys: k('C'),
    category: 'Actions',
  },
  {
    id: 'there-menu',
    label: 'What you can do next to you',
    shortLabel: 'There…',
    shortcut: '#therecmdmenu',
    keys: ext('therecmdmenu'),
    category: 'Actions',
  },
  {
    id: 'whatis',
    label: 'What a symbol on the screen is',
    shortLabel: 'What is',
    shortcut: '/',
    keys: k('/'),
    category: 'Information',
  },
  {
    id: 'whatdoes',
    label: 'What a key does',
    shortLabel: 'Key help',
    shortcut: '&',
    keys: k('&'),
    category: 'Information',
  },
  {
    id: 'show-trap',
    label: 'What kind of trap is next to you',
    shortLabel: 'Trap?',
    shortcut: '^',
    keys: k('^'),
    category: 'Information',
  },
  {
    id: 'look-around',
    label: 'Describe what is around you',
    shortLabel: 'Around',
    shortcut: '#lookaround',
    keys: ext('lookaround'),
    category: 'Information',
  },
  {
    id: 'inventory-type',
    label: 'Inventory of one kind of thing',
    shortLabel: 'Pack: kind',
    shortcut: 'I',
    keys: k('I'),
    category: 'Information',
  },
  {
    id: 'known-class',
    label: 'Discoveries of one kind of thing',
    shortLabel: 'Known: kind',
    shortcut: '`',
    keys: k('`'),
    category: 'Information',
  },
  {
    id: 'gold',
    label: 'Count your gold',
    shortLabel: 'Gold',
    shortcut: '$',
    keys: k('$'),
    category: 'Information',
  },
  {
    id: 'weapon-in-use',
    label: 'Weapon in use',
    shortLabel: 'Weapon',
    shortcut: ')',
    keys: k(')'),
    category: 'Information',
  },
  {
    id: 'armor-in-use',
    label: 'Armor worn',
    shortLabel: 'Armor',
    shortcut: '[',
    keys: k('['),
    category: 'Information',
  },
  {
    id: 'rings-in-use',
    label: 'Rings worn',
    shortLabel: 'Rings',
    shortcut: '=',
    keys: k('='),
    category: 'Information',
  },
  {
    id: 'amulet-in-use',
    label: 'Amulet worn',
    shortLabel: 'Amulet',
    shortcut: '"',
    keys: k('"'),
    category: 'Information',
  },
  {
    id: 'tools-in-use',
    label: 'Tools in use',
    shortLabel: 'Tools',
    shortcut: '(',
    keys: k('('),
    category: 'Information',
  },
  {
    id: 'genocided',
    label: 'Genocided or extinct monsters',
    shortLabel: 'Genocided',
    shortcut: '#genocided',
    keys: ext('genocided'),
    category: 'Information',
  },
  {
    id: 'version',
    label: 'Version and build',
    shortLabel: 'Version',
    shortcut: 'V',
    keys: k('V'),
    category: 'Information',
  },
  {
    id: 'build-options',
    label: 'What this NetHack was built with',
    shortLabel: 'Build options',
    shortcut: '#version',
    keys: ext('version'),
    category: 'Information',
  },
  {
    id: 'history',
    label: 'History of the game',
    shortLabel: 'History',
    shortcut: '#history',
    keys: ext('history'),
    category: 'Information',
  },
  {
    id: 'all-options',
    label: 'All options',
    shortLabel: 'All options',
    shortcut: '#optionsfull',
    keys: ext('optionsfull'),
    category: 'Game',
  },
  {
    id: 'save-options',
    label: 'Save your options',
    shortLabel: 'Save options',
    shortcut: '#saveoptions',
    keys: ext('saveoptions'),
    category: 'Game',
  },
  {
    id: 'explore-mode',
    label: 'Explore mode (no score; cannot be undone)',
    shortLabel: 'Explore mode',
    shortcut: '#exploremode',
    keys: ext('exploremode'),
    category: 'Game',
  },
  // Prompt and menu keys.
  { id: 'confirm', label: 'Enter', shortLabel: 'OK', shortcut: 'Enter', keys: [13], category: 'Keys' },
  { id: 'cancel', label: 'Cancel', shortLabel: 'Cancel', shortcut: 'Esc', keys: [27], category: 'Keys' },
  {
    id: 'continue',
    label: 'Continue',
    shortLabel: 'Continue',
    shortcut: 'Space',
    keys: [32],
    category: 'Keys',
  },
  {
    id: 'next-page',
    label: 'Next page',
    shortLabel: 'Page ▶',
    shortcut: '>',
    keys: k('>'),
    category: 'Keys',
  },
  {
    id: 'previous-page',
    label: 'Previous page',
    shortLabel: '◀ Page',
    shortcut: '<',
    keys: k('<'),
    category: 'Keys',
  },
  { id: 'select-all', label: 'Select all', shortLabel: 'All', shortcut: '.', keys: k('.'), category: 'Keys' },
  {
    id: 'list',
    label: 'List the choices',
    shortLabel: 'List',
    shortcut: '?',
    keys: k('?'),
    category: 'Keys',
  },
  {
    id: 'list-all',
    label: 'List everything',
    shortLabel: 'All items',
    shortcut: '*',
    keys: k('*'),
    category: 'Keys',
  },
  { id: 'self', label: 'At yourself', shortLabel: 'Self', shortcut: '.', keys: k('.'), category: 'Keys' },
  { id: 'dir-down', label: 'Downwards', shortLabel: 'Down ▾', shortcut: '>', keys: k('>'), category: 'Keys' },
  { id: 'dir-up', label: 'Upwards', shortLabel: 'Up ▴', shortcut: '<', keys: k('<'), category: 'Keys' },
  {
    id: 'search-10',
    label: 'Search 10 times',
    shortLabel: 'Search ×10',
    shortcut: '10s',
    keys: k('10s'),
    category: 'Movement',
  },
  {
    id: 'rest-20',
    label: 'Rest 20 moves',
    shortLabel: 'Rest ×20',
    shortcut: '20.',
    keys: k('20.'),
    category: 'Movement',
  },
  {
    id: 'travel-down',
    label: 'Travel to the stairs down',
    shortLabel: 'To stairs ▾',
    shortcut: '_ >',
    keys: [],
    category: 'Movement',
  },
  {
    id: 'travel-up',
    label: 'Travel to the stairs up',
    shortLabel: 'To stairs ▴',
    shortcut: '_ <',
    keys: [],
    category: 'Movement',
  },
  {
    id: 'run',
    label: 'Run (Shift + direction, G)',
    shortLabel: 'Run',
    shortcut: 'G',
    keys: k('G'),
    category: 'Movement',
  },
  {
    id: 'quiver',
    label: 'Fill the quiver',
    shortLabel: 'Quiver',
    shortcut: 'Q',
    keys: k('Q'),
    category: 'Combat',
  },
  {
    id: 'elbereth',
    label: 'Engrave Elbereth in the dust',
    shortLabel: 'Elbereth',
    shortcut: 'E - Elbereth',
    keys: [],
    category: 'Combat',
  },
  {
    id: 'pay',
    label: 'Pay the shopkeeper',
    shortLabel: 'Pay',
    shortcut: 'p',
    keys: k('p'),
    category: 'Actions',
  },
  {
    id: 'offer',
    label: 'Offer a sacrifice',
    shortLabel: 'Offer',
    shortcut: '#offer',
    keys: ext('offer'),
    category: 'Actions',
  },
  {
    id: 'sit',
    label: 'Sit down',
    shortLabel: 'Sit',
    shortcut: '#sit',
    keys: ext('sit'),
    category: 'Actions',
  },
  {
    id: 'dip',
    label: 'Dip an object into something',
    shortLabel: 'Dip',
    shortcut: '#dip',
    keys: ext('dip'),
    category: 'Actions',
  },
  {
    id: 'force',
    label: 'Force a lock',
    shortLabel: 'Force',
    shortcut: '#force',
    keys: ext('force'),
    category: 'Actions',
  },
  {
    id: 'untrap',
    label: 'Untrap something',
    shortLabel: 'Untrap',
    shortcut: '#untrap',
    keys: ext('untrap'),
    category: 'Actions',
  },
  {
    id: 'tip',
    label: 'Empty a container',
    shortLabel: 'Tip',
    shortcut: '#tip',
    keys: ext('tip'),
    category: 'Actions',
  },
  {
    id: 'rub',
    label: 'Rub a lamp or a stone',
    shortLabel: 'Rub',
    shortcut: '#rub',
    keys: ext('rub'),
    category: 'Actions',
  },
  {
    id: 'invoke',
    label: "Invoke an object's special powers",
    shortLabel: 'Invoke',
    shortcut: '#invoke',
    keys: ext('invoke'),
    category: 'Actions',
  },
  {
    id: 'jump',
    label: 'Jump to another location',
    shortLabel: 'Jump',
    shortcut: '#jump',
    keys: ext('jump'),
    category: 'Actions',
  },
  {
    id: 'ride',
    label: 'Mount or dismount a steed',
    shortLabel: 'Ride',
    shortcut: '#ride',
    keys: ext('ride'),
    category: 'Actions',
  },
  {
    id: 'turn',
    label: 'Turn undead away',
    shortLabel: 'Turn',
    shortcut: '#turn',
    keys: ext('turn'),
    category: 'Actions',
  },
  {
    id: 'monster',
    label: "Use your monster form's ability",
    shortLabel: 'Monster',
    shortcut: '#monster',
    keys: ext('monster'),
    category: 'Actions',
  },
  {
    id: 'wipe',
    label: 'Wipe off your face',
    shortLabel: 'Wipe',
    shortcut: '#wipe',
    keys: ext('wipe'),
    category: 'Actions',
  },
  {
    id: 'name',
    label: 'Name a monster, object or object type',
    shortLabel: 'Name',
    shortcut: '#name',
    keys: ext('name'),
    category: 'Actions',
  },
  {
    id: 'adjust',
    label: 'Adjust inventory letters',
    shortLabel: 'Adjust',
    shortcut: '#adjust',
    keys: ext('adjust'),
    category: 'Actions',
  },
  {
    id: 'here-menu',
    label: 'What you can do here',
    shortLabel: 'Here…',
    shortcut: '#herecmdmenu',
    keys: ext('herecmdmenu'),
    category: 'Actions',
  },
  {
    id: 'terrain',
    label: 'View the map without monsters or objects',
    shortLabel: 'Terrain',
    shortcut: '#terrain',
    keys: ext('terrain'),
    category: 'Information',
  },
  {
    id: 'annotate',
    label: 'Name the current level',
    shortLabel: 'Annotate',
    shortcut: '#annotate',
    keys: ext('annotate'),
    category: 'Information',
  },
  {
    id: 'conduct',
    label: 'Voluntary challenges kept',
    shortLabel: 'Conduct',
    shortcut: '#conduct',
    keys: ext('conduct'),
    category: 'Information',
  },
  {
    id: 'chronicle',
    label: 'Journal of major events',
    shortLabel: 'Chronicle',
    shortcut: '#chronicle',
    keys: ext('chronicle'),
    category: 'Information',
  },
  {
    id: 'vanquished',
    label: 'Vanquished monsters',
    shortLabel: 'Vanquished',
    shortcut: '#vanquished',
    keys: ext('vanquished'),
    category: 'Information',
  },
  {
    id: 'pos-select',
    label: 'Choose this place',
    shortLabel: 'Select',
    shortcut: '.',
    keys: k('.'),
    category: 'Keys',
  },
  {
    id: 'pos-monster',
    label: 'Next monster',
    shortLabel: 'Monster ▸',
    shortcut: 'm',
    keys: k('m'),
    category: 'Keys',
  },
  {
    id: 'pos-monster-prev',
    label: 'Previous monster',
    shortLabel: '◂ Monster',
    shortcut: 'M',
    keys: k('M'),
    category: 'Keys',
  },
  {
    id: 'pos-object',
    label: 'Next object',
    shortLabel: 'Object ▸',
    shortcut: 'o',
    keys: k('o'),
    category: 'Keys',
  },
  {
    id: 'pos-anything',
    label: 'Next interesting place (stairs, altars, fountains...)',
    shortLabel: 'Place ▸',
    shortcut: 'a',
    keys: k('a'),
    category: 'Keys',
  },
  { id: 'done', label: 'Done', shortLabel: 'Done', shortcut: 'Esc', keys: [27], category: 'Keys' },
  { id: 'pos-door', label: 'Next door', shortLabel: 'Door ▸', shortcut: 'd', keys: k('d'), category: 'Keys' },
  {
    id: 'pos-unexplored',
    label: 'Next unexplored place',
    shortLabel: 'Unexplored ▸',
    shortcut: 'x',
    keys: k('x'),
    category: 'Keys',
  },
  {
    id: 'pos-stairs-down',
    label: 'Stairs down',
    shortLabel: 'Stairs ▾',
    shortcut: '>',
    keys: k('>'),
    category: 'Keys',
  },
  {
    id: 'pos-stairs-up',
    label: 'Stairs up',
    shortLabel: 'Stairs ▴',
    shortcut: '<',
    keys: k('<'),
    category: 'Keys',
  },
  { id: 'pos-altar', label: 'Altar', shortLabel: 'Altar', shortcut: '_', keys: k('_'), category: 'Keys' },
  { id: 'pos-self', label: 'Yourself', shortLabel: 'You', shortcut: '@', keys: k('@'), category: 'Keys' },
  {
    id: 'hands',
    label: 'Your bare hands',
    shortLabel: 'Hands',
    shortcut: '-',
    keys: k('-'),
    category: 'Keys',
  },
];

const BY_ID = new Map(NETHACK_COMMANDS.map((command) => [command.id, command]));

export function findCommand(id: string): NetHackCommand | undefined {
  return BY_ID.get(id);
}

/** The thumb pad: the eight directions, Search in the centre. */
export const PAD = {
  n: 'move-n',
  ne: 'move-ne',
  e: 'move-e',
  se: 'move-se',
  s: 'move-s',
  sw: 'move-sw',
  w: 'move-w',
  nw: 'move-nw',
  center: 'search',
} as const;

/** The command list (More): everything but the prompt keys. */
export const PALETTE = NETHACK_COMMANDS.filter((command) => command.category !== 'Keys').map(
  (command) => command.id,
);

const ARROWS: Record<string, string> = {
  ArrowUp: 'k',
  ArrowDown: 'j',
  ArrowLeft: 'h',
  ArrowRight: 'l',
  Home: 'y',
  PageUp: 'u',
  End: 'b',
  PageDown: 'n',
};
const NUMPAD: Record<string, string> = {
  Numpad8: 'k',
  Numpad2: 'j',
  Numpad4: 'h',
  Numpad6: 'l',
  Numpad7: 'y',
  Numpad9: 'u',
  Numpad1: 'b',
  Numpad3: 'n',
  Numpad5: 's',
};

/** A key from the shell as NetHack reads it (number_pad off: vi keys; Shift runs). */
export function keyToNetHack(input: Extract<GameInput, { type: 'key' }>): number[] | null {
  const { key, code, modifiers } = input;
  const direction = ARROWS[key] ?? (code in NUMPAD ? NUMPAD[code] : undefined);
  if (direction) return [(modifiers.shift ? direction.toUpperCase() : direction).charCodeAt(0)];
  if (key === 'Enter') return [13];
  if (key === 'Escape') return [27];
  if (key === 'Backspace') return [8];
  if (key === 'Tab') return [9];
  if (key.length !== 1) return null;
  const char = key.charCodeAt(0);
  if (char > 126) return null;
  if (modifiers.ctrl && /[a-z]/i.test(key)) return [ctrl(key)];
  // Meta (Alt) + letter: NetHack's M- commands (e.g. M-p pray) as the high bit.
  if (modifiers.alt && /[a-z]/i.test(key)) return [char | 0x80];
  return [char];
}

const a = (command: string, extra: Omit<TouchAction, 'command'> = {}): TouchAction => ({ command, ...extra });

/** A choice on screen (a menu item's or prompt's key): `key:<code>`. */
export const KEY = 'key:';

/** A menu of one choice with this few lines ("Is this ok?", the tutorial question): a button each. */
export const FEW_CHOICES = 5;

/** The choices a prompt offers in its brackets ("[ynq]", "[abc or ?*]"). */
export function promptChoices(prompt: string): string[] {
  const match = /\[([^\]]*)\]/.exec(prompt);
  if (!match) return [];
  const inside = match[1]!.split(' or ')[0]!;
  const letters: string[] = [];
  for (let i = 0; i < inside.length; i++) {
    // "a-e" ranges, as getobj writes them.
    if (inside[i + 1] === '-' && inside[i + 2]) {
      const from = inside.charCodeAt(i);
      const to = inside.charCodeAt(i + 2);
      for (let c = from; c <= to && letters.length < 52; c++) letters.push(String.fromCharCode(c));
      i += 2;
    } else if (/[A-Za-z$-]/.test(inside[i]!)) letters.push(inside[i]!);
  }
  return letters;
}

export interface DockState {
  /** The game's state snapshot (null before a game). */
  state: NetHackState | null;
  prompt: string;
  /** The question being asked, with its answers. */
  ask?: NhFrame['ask'];
  /** The open menu (how: 0 read only, 1 one, 2 several). */
  menu: { how: number; items: { key: number; text: string }[]; page: number; pages: number } | null;
  /** The game said "You feel more confident in your … skills" and #enhance hasn't been used since. */
  enhance?: boolean;
  /** This turn's messages ("d - an uncursed food ration." names an item prompt's letters). */
  messages?: readonly string[];
  /** Strategy shortcuts (the Elbereth button and suggestion); on unless false. */
  shortcuts?: boolean;
  /** Prayed within the last thousand moves: Pray no longer leads. */
  prayed?: boolean;
  /** The game is over: its end-of-game questions, lists and the tombstone (end.c). */
  ending?: boolean;
}

/**
 * The first question NetHack asks once a game is over (end.c disclose()), or
 * once the hero has died and nothing is left to disclose (the tombstone follows).
 */
export function endOfGame(prompt: string): boolean {
  return /^Do you want (your possessions identified|to see what you had when you (?:quit|died)|to see your attributes)\?/.test(
    prompt,
  );
}

/** Item letters named by this turn's messages ("d - an uncursed food ration."). */
function itemNames(messages: readonly string[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const message of messages) {
    const match = /^([a-zA-Z$]) - (.+?)\.?$/.exec(message.trim());
    if (match)
      names.set(
        match[1]!,
        match[2]!.replace(/^(an? |the )/, '').replace(/^(\d+ )?(?:uncursed|blessed|cursed) /, '$1'),
      );
  }
  return names;
}

/** An item prompt offering only a few items: each is a button. */
export const FEW_ITEMS = 3;

/** One-tap commands built from the situation: `fight:<dir>`, `kick:<dir>`, `fire:<dir>`, `dir:<dir>`, `text:<answer>`. */
export const FIGHT = 'fight:';
export const KICK = 'kick:';
export const FIRE = 'fire:';
export const DIR = 'dir:';
export const TEXT = 'text:';

/** The keys a situational command sends (null for an unknown id). */
export function dynamicKeys(id: string): number[] | null {
  const dir = (prefix: string) => DIR_KEYS[Number(id.slice(prefix.length))];
  if (id.startsWith(FIGHT)) return dir(FIGHT) ? k(`F${dir(FIGHT)}`) : null;
  if (id.startsWith(KICK)) return dir(KICK) ? [ctrl('d'), ...k(dir(KICK)!)] : null;
  if (id.startsWith(FIRE)) return dir(FIRE) ? k(`f${dir(FIRE)}`) : null;
  if (id.startsWith(DIR)) return dir(DIR) ? k(dir(DIR)!) : null;
  if (id.startsWith(TEXT)) return [...k(id.slice(TEXT.length)), 13];
  return null;
}

const FANS = {
  search: ['rest', 'search-10', 'search-20', 'rest-20', 'here-menu'],
  travel: ['travel-down', 'travel-up', 'downstairs', 'upstairs', 'run', 'jump'],
  pack: ['eat', 'quaff', 'read', 'wear', 'wield', 'put-on', 'apply', 'drop-many', 'adjust'],
  look: ['look-here', 'discoveries', 'equipment', 'overview', 'attributes', 'terrain', 'messages', 'help'],
  fight: ['fight', 'kick', 'throw', 'fire', 'swap-weapons', 'quiver', 'zap'],
  magic: ['zap', 'cast', 'apply', 'read', 'invoke', 'turn', 'monster'],
  survive: ['pray', 'elbereth', 'quaff', 'read', 'travel-up', 'eat'],
};
const PRIMARY = { emphasis: 'primary' as const };

/** What the travel button fans out: only the stairs the hero has seen. */
function travelFan(state: NetHackState): string[] {
  return [
    ...(state.riding ? ['ride'] : []),
    ...FANS.travel.filter(
      (id) => (id !== 'travel-down' || state.stairsDown) && (id !== 'travel-up' || state.stairsUp),
    ),
  ];
}

/** Stairs or a ladder underfoot. (Up from the first level leaves the dungeon: only with the Amulet.) */
function stairsHere(state: NetHackState): TouchAction | null {
  switch (state.underfoot) {
    case 'down':
    case 'ladder-down':
      return a('downstairs', { label: 'Down >', ...PRIMARY, alternates: travelFan(state) });
    case 'up':
    case 'ladder-up':
      return state.depth > 1 || state.carryingAmulet
        ? a('upstairs', {
            label: 'Up <',
            // With the Amulet, up is the way on.
            ...(state.carryingAmulet ? PRIMARY : {}),
            alternates: travelFan(state),
          })
        : null;
    default:
      return null;
  }
}

/** The door that was just found locked: kick it, or use a key or lock pick on it. */
function lockedDoor(state: NetHackState, messages: readonly string[]): TouchAction | null {
  if (state.doors.length !== 1 || !messages.some((text) => /^This door is locked/.test(text))) return null;
  const dir = state.doors[0]!;
  return a(`${KICK}${dir}`, { label: `Kick ${DIR_ARROWS[dir]}`, ...PRIMARY, alternates: ['apply', 'kick'] });
}

/** What this place or this moment calls for, the most pressing first (at most two). */
export function mapLeads(
  state: NetHackState,
  enhance = false,
  messages: readonly string[] = [],
): TouchAction[] {
  const leads: (TouchAction | null)[] = [];
  if (enhance) leads.push(a('enhance', PRIMARY));
  if (state.unpaid) leads.push(a('pay', PRIMARY));
  leads.push(lockedDoor(state, messages));
  leads.push(stairsHere(state));
  const hungry = state.hunger >= 2;
  const eat = a('eat', state.hunger >= 3 ? PRIMARY : {});
  if (hungry && (state.foodHere || state.hunger >= 3)) leads.push(eat);
  if (state.objects > 0) {
    const pickup = { alternates: ['look-here', 'loot', ...(state.foodHere ? ['eat'] : [])] };
    if (!state.containerHere) leads.push(a('pickup', { ...PRIMARY, ...pickup }));
    else if (state.lockedHere)
      leads.push(a('force', { ...PRIMARY, alternates: ['apply', 'kick', 'pickup', 'loot', 'look-here'] }));
    else leads.push(a('loot', { ...PRIMARY, alternates: ['pickup', 'tip', 'force', 'look-here'] }));
  }
  if (state.underfoot === 'altar')
    leads.push(
      // On the Astral Plane, offering the Amulet is how the game is won.
      state.carryingAmulet && state.depth < 0
        ? a('offer', { ...PRIMARY, alternates: ['here-menu', 'look-here'] })
        : state.corpseHere || state.carryingCorpse
          ? a('offer', { alternates: ['here-menu', 'look-here', 'drop'] })
          : a('here-menu', { label: 'Altar…', alternates: ['look-here', 'drop', 'offer', 'pray'] }),
    );
  // Drinking there is a gamble few take twice: NetHack's own menu for the place, not one tap.
  if (state.underfoot === 'fountain' || state.underfoot === 'sink')
    leads.push(
      a('here-menu', {
        label: state.underfoot === 'sink' ? 'Sink…' : 'Fountain…',
        alternates: ['quaff', 'dip', 'kick'],
      }),
    );
  // The invocation: the candelabrum and the bell are applied, the book is read.
  if (state.underfoot === 'vibrating')
    leads.push(a('apply', { ...PRIMARY, alternates: ['read', 'look-here'] }));
  if (state.underfoot === 'throne') leads.push(a('sit', { alternates: ['here-menu'] }));
  if (state.underfoot === 'trap') leads.push(a('untrap', { alternates: ['here-menu', 'look-here'] }));
  if (hungry && !state.foodHere) leads.push(eat);
  if (state.encumbrance >= 2) leads.push(a('drop-many'));
  const found = leads.filter((lead): lead is TouchAction => lead !== null);
  const unique = found
    .filter((lead, i) => found.findIndex((l) => l.command === lead.command) === i)
    .slice(0, 2);
  // One highlighted button: the first.
  return unique.map((lead, i) => (i > 0 ? { ...lead, emphasis: undefined } : lead));
}

/** The dock holds this many buttons on a phone. */
const DOCK = 6;

function mapControls(dock: DockState): TouchControlLayout {
  const state = dock.state;
  const more = a(SHELL_COMMAND.palette, { label: 'More' });
  if (!state) return { directionPad: PAD, actions: [more], palette: PALETTE };
  const layout = (actions: (TouchAction | null)[]): TouchControlLayout => ({
    directionPad: PAD,
    actions: [
      ...actions
        .filter((action): action is TouchAction => action !== null)
        .filter((action) => dock.shortcuts !== false || action.command !== 'elbereth')
        .slice(0, DOCK - 1),
      more,
    ],
    palette: PALETTE,
  });
  const adjacent = state.adjacent;
  const pack = a('inventory', { alternates: FANS.pack });
  const quaff = a('quaff', { alternates: ['read', 'eat', 'apply', 'zap'] });
  const fightAt = (dir: number, char: string) =>
    a(`${FIGHT}${dir}`, { label: `Fight ${DIR_ARROWS[dir]}${char}`, ...PRIMARY, alternates: FANS.fight });
  const fireAt = (dir: number, char: string) =>
    a(`${FIRE}${dir}`, { label: `Fire ${DIR_ARROWS[dir]}${char}`, alternates: ['fire', 'throw', 'quiver'] });
  const elbereth = a('elbereth', { alternates: FANS.survive });
  const stairs = stairsHere(state);
  const plain = (action: TouchAction): TouchAction => ({ ...action, emphasis: undefined });

  // Swallowed: every direction is the monster.
  const engulfed = (state.trouble & TROUBLE.engulfed) !== 0;
  // Next to someone not to be hit by hand (a floating eye): shoot, throw, zap
  // or cast, but no one-tap Fight, unless another monster is there to hit.
  const hittable = adjacent.filter((dir) => !state.noMelee.includes(dir));
  const untouchable = !engulfed && adjacent.length > 0 && hittable.length === 0;
  const near = engulfed
    ? a(`${FIGHT}4`, { label: 'Fight', ...PRIMARY, alternates: FANS.fight })
    : hittable.length > 0
      ? fightAt(hittable[0]!, hittable[0] === adjacent[0] ? state.adjacentChar : '')
      : null;
  const flee =
    stairs ??
    (state.stairsUp && !engulfed ? a('travel-up', { label: 'Flee ▴', alternates: travelFan(state) }) : null);
  // A unicorn horn cures most of what ails: apply it.
  const cure =
    state.carryingHorn && (state.trouble & HORN_CURES) !== 0
      ? a('apply', { alternates: ['quaff', 'pray', 'eat'] })
      : null;

  // In trouble the player can see (and prayer can fix): pray, heal, hold them off, flee.
  if (state.trouble & MAJOR_TROUBLE) {
    const starving = (state.trouble & TROUBLE.hunger) !== 0 && (state.carryingFood || state.foodHere);
    const eat = starving ? a('eat', { alternates: ['quaff', 'pickup'] }) : null;
    // No god answers in Gehennom, and asking there only angers them.
    const survive = state.prayerless ? FANS.survive.filter((id) => id !== 'pray') : FANS.survive;
    const pray = state.prayerless ? null : a('pray', { alternates: survive });
    const wand = state.carryingWand ? a('zap', { alternates: FANS.magic }) : null;
    const heal = { ...quaff, alternates: ['read', 'eat', 'apply', 'zap'] };
    const actions = [
      ...(dock.prayed || state.prayerless
        ? [eat, cure, heal, near, flee, wand, elbereth, pack, pray]
        : [eat, pray, cure, heal, near, elbereth, flee, pack]),
    ].filter((action): action is TouchAction => action !== null);
    return layout(actions.map((action, i) => (i === 0 ? { ...action, ...PRIMARY } : plain(action))));
  }

  // A hostile monster next to the hero or lined up: fight.
  if (near || untouchable || state.target) {
    const target = state.target;
    const shoot = state.quiverReady && target ? fireAt(target.dir, target.char) : null;
    const throwing = a('throw', { alternates: ['fire', 'quiver', 'zap'] });
    const ranged =
      shoot ?? (state.quiverReady || !state.spellsKnown || !state.carryingWand ? throwing : null);
    const cast = state.spellsKnown ? a('cast', { alternates: FANS.magic }) : null;
    const zap = state.carryingWand || !state.spellsKnown ? a('zap', { alternates: FANS.magic }) : null;
    const attacks = near ? [near, engulfed ? null : ranged] : [ranged ?? throwing];
    const heal = { ...quaff, alternates: ['read', 'eat', 'apply'] };
    // Half the hit points gone: the way out and healing come before more shots.
    const hurt = state.hp * 2 < state.hpMax;
    const row = hurt
      ? [near ?? shoot, flee && plain(flee), cure, heal, cast ?? zap, ranged, elbereth, pack]
      : [
          attacks[0]!,
          // The way out, when the hero stands on it.
          stairs ? plain(stairs) : null,
          cure,
          attacks[1] ?? null,
          near || untouchable ? null : a('fight', { alternates: FANS.fight }),
          cast,
          zap,
          state.carryingWand && state.spellsKnown ? null : heal,
          elbereth,
          pack,
        ];
    const actions = row
      .filter((action): action is TouchAction => action !== null)
      .filter((action, i, all) => all.findIndex((other) => other.command === action.command) === i);
    return layout(actions.map((action, i) => (i === 0 ? { ...action, ...PRIMARY } : plain(action))));
  }

  // Exploring.
  const leads = [...(cure ? [cure] : []), ...mapLeads(state, dock.enhance, dock.messages)].slice(0, 2);
  // Hurt, and nobody about: rest (the middle of the pad searches one turn at a time).
  const tired = state.hp * 3 < state.hpMax * 2;
  const searchFan = state.traps.length > 0 ? ['untrap', ...FANS.search] : FANS.search;
  return layout([
    ...leads,
    a(tired ? 'rest-20' : 'search', {
      alternates: leads.length > 1 ? [...searchFan, 'farlook', 'look-here'] : searchFan,
    }),
    a('travel', { alternates: travelFan(state) }),
    pack,
    ...(leads.length > 1 ? [] : [a('farlook', { alternates: FANS.look })]),
  ]);
}

/**
 * The dock for a context. With strategy shortcuts off (the default setting),
 * nothing suggests Elbereth: no button, fan entry, command-list entry or
 * engraving suggestion. Engraving it by hand (`E`) works as always.
 */
export function controlsFor(context: NhContext | 'start', dock: DockState): TouchControlLayout {
  const layout = layoutFor(context, dock);
  if (dock.shortcuts !== false) return layout;
  const hidden = (command: string) => command === 'elbereth' || command === `${TEXT}Elbereth`;
  return {
    ...layout,
    actions: layout.actions
      .filter((action) => !hidden(typeof action === 'string' ? action : action.command))
      .map((action) =>
        typeof action === 'string' || !action.alternates
          ? action
          : { ...action, alternates: action.alternates.filter((id) => !hidden(id)) },
      ),
    palette: layout.palette?.filter((id) => !hidden(id)),
  };
}

function layoutFor(context: NhContext | 'start', dock: DockState): TouchControlLayout {
  switch (context) {
    case 'start':
    case 'loading':
    case 'over':
      return { actions: [], palette: [] };
    case 'more':
      return {
        directionPad: PAD,
        actions: [a('continue', { emphasis: 'primary', wide: true })],
        palette: PALETTE,
      };
    case 'text':
      // At the end of a game (the attributes, the tombstone, "Goodbye"): one way on.
      if (dock.ending)
        return {
          actions: [a('continue', { emphasis: 'primary', wide: true })],
          palette: PALETTE,
        };
      return {
        actions: [a('continue', { label: 'Next', emphasis: 'primary' }), a('cancel', { label: 'Close' })],
        palette: PALETTE,
      };
    case 'menu': {
      const menu = dock.menu;
      const paging = menu && menu.pages > 1;
      // At the end of a game the lists (what you had, the vanquished, the
      // overview) are only to read: Continue (Enter leaves a menu, choosing nothing).
      if (dock.ending)
        return {
          actions: [
            a('confirm', { label: 'Continue', emphasis: 'primary' }),
            ...(paging ? [a('previous-page'), a('next-page')] : []),
          ],
          palette: PALETTE,
        };
      if (menu?.how === 0)
        return {
          actions: [
            ...(paging ? [a('previous-page'), a('next-page')] : []),
            a('cancel', { label: 'Close', emphasis: 'primary' }),
          ],
          reading: true,
          palette: PALETTE,
        };
      // Choosing one: a short menu's lines are buttons; a long one's "Random" (`*`, as the
      // role, race, gender and alignment menus have it) is.
      const choices = menu?.how === 1 ? menu.items.filter((item) => item.key) : [];
      const buttons = (
        choices.length <= FEW_CHOICES ? choices : choices.filter((item) => item.key === 42)
      ).map((item, i) =>
        a(`${KEY}${item.key}`, {
          label: item.text.trim(),
          ...(i === 0 ? { emphasis: 'primary' as const } : {}),
        }),
      );
      return {
        actions: [
          ...buttons,
          ...(menu?.how === 2
            ? [a('confirm', { label: 'Accept', emphasis: 'primary' as const }), a('select-all')]
            : []),
          ...(paging ? [a('previous-page'), a('next-page')] : []),
          a('cancel'),
          ...(buttons.length ? [] : [a(SHELL_COMMAND.keyboard, { label: 'Type' })]),
        ],
        reading: true,
        palette: PALETTE,
      };
    }
    case 'yn': {
      // The game's own answers (the question's list of them): its Escape last, as the way out.
      const choices = dock.ask ? choicesFor(dock.ask, dock.ending) : [];
      const escape = choices.length > 1 ? choices.find((choice) => choice.escape) : undefined;
      const ordered = [...choices.filter((choice) => choice !== escape), ...(escape ? [escape] : [])];
      const lead = dock.ask ? leadChoice(dock.ask, choices) : undefined;
      return {
        actions: [
          ...ordered.map((choice) =>
            a(`${KEY}${choice.char.charCodeAt(0)}`, {
              label: choice.label,
              ...(choice === lead ? PRIMARY : {}),
            }),
          ),
          ...(dock.ask?.choices.includes('#') ? [a(SHELL_COMMAND.keyboard, { label: 'How many' })] : []),
          ...(escape && escape.char !== 'y' ? [] : [a('cancel')]),
        ],
        reading: true,
        palette: PALETTE,
      };
    }
    case 'key':
      // One character ("What do you look for?"): typed.
      return {
        actions: [a(SHELL_COMMAND.keyboard, { label: 'Type', ...PRIMARY }), a('cancel')],
        palette: PALETTE,
      };
    case 'item': {
      // The suitable items open at once (the adapter sends `?`); these are the rest.
      const choices = promptChoices(dock.prompt);
      const hands = choices.includes('-');
      const letters = choices.filter((c) => c !== '-');
      const names = itemNames(dock.messages ?? []);
      // A few items (one food ration, two wands): one button each, named when the game has said.
      const items =
        letters.length > 0 && letters.length <= FEW_ITEMS
          ? letters.map((letter, i) => {
              const name = names.get(letter);
              return a(`${KEY}${letter.charCodeAt(0)}`, {
                label: name ? `${letter} ${name}` : letter,
                ...(i === 0 ? { emphasis: 'primary' as const } : {}),
              });
            })
          : [];
      return {
        actions: [
          ...items,
          a('list', { label: 'Choose', ...(items.length ? {} : { emphasis: 'primary' as const }) }),
          a('list-all'),
          ...(hands ? [a('hands')] : []),
          a('cancel'),
          ...(items.length ? [] : [a(SHELL_COMMAND.keyboard, { label: 'Type' })]),
        ],
        reading: true,
        palette: PALETTE,
      };
    }
    case 'direction': {
      const target = dock.state?.target ?? null;
      const adjacent = dock.state?.adjacent ?? [];
      const toward = adjacent.length > 0 ? { dir: adjacent[0]!, char: dock.state!.adjacentChar } : target;
      return {
        directionPad: { ...PAD, center: 'self' },
        actions: [
          ...(toward
            ? [
                a(`${DIR}${toward.dir}`, {
                  label: `At ${DIR_ARROWS[toward.dir]}${toward.char}`,
                  emphasis: 'primary' as const,
                }),
              ]
            : []),
          a('dir-down'),
          a('dir-up'),
          a('cancel'),
        ],
        palette: PALETTE,
      };
    }
    case 'position':
      // Looking around a map (what was detected, #terrain): done when you are.
      if (dock.state?.browsing)
        return {
          directionPad: { ...PAD, center: 'pos-select' },
          actions: [
            a('done', PRIMARY),
            a('pos-monster', { alternates: ['pos-monster-prev', 'pos-object', 'pos-door'] }),
            a('pos-anything'),
          ],
          palette: PALETTE,
        };
      // Tapping the map chooses a place; the pad moves the cursor.
      return {
        directionPad: { ...PAD, center: 'pos-select' },
        actions: [
          a('pos-select', { emphasis: 'primary' }),
          a('pos-monster', { alternates: ['pos-monster-prev', 'pos-object', 'pos-door', 'pos-unexplored'] }),
          a('pos-anything', {
            alternates: ['pos-stairs-down', 'pos-stairs-up', 'pos-altar', 'pos-door', 'pos-unexplored'],
          }),
          a('pos-self'),
          a('cancel'),
        ],
        palette: PALETTE,
      };
    case 'getlin':
    case 'extcmd': {
      // Engraving: Elbereth is the usual answer.
      const engraving = /write|engrave|burn|melt|scribble/i.test(dock.prompt);
      return {
        actions: [
          ...(engraving ? [a(`${TEXT}Elbereth`, { label: 'Elbereth' })] : []),
          // "Really pray? [yes|no]": the whole word, as the option paranoid_confirmation wants it.
          ...(/\[yes\|no?[^\]]*\]/.test(dock.prompt)
            ? [a(`${TEXT}yes`, { label: 'Yes' }), a(`${TEXT}no`, { label: 'No', ...PRIMARY })]
            : []),
          a(SHELL_COMMAND.keyboard, { label: 'Type', emphasis: 'primary' }),
          a('confirm'),
          a('cancel'),
        ],
        palette: PALETTE,
      };
    }
    case 'map':
    default:
      return mapControls(dock);
  }
}
