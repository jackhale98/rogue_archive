// SPDX-License-Identifier: GPL-3.0-or-later
/** The game's commands with both of its sets of keys, and the keys of a page's keyboard. */
import type { GameCommandDescriptor, GameInput } from '@rogue-archive/game-api';
import type { Kind } from './ask.ts';

export const ESCAPE = 27;
export const RETURN = 13;
export const BACKSPACE = 8;
export const SPACE = 32;

/** As on a number pad: 7 is up and left, 5 is here. */
export type Direction = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** The roguelike keys of the directions 1 to 9. */
const LETTERS = 'bjnh.lyku';
export const ARROWS = '↙↓↘←·→↖↑↗';

export const code = (key: string): number => key.charCodeAt(0);
const ctrl = (key: string): number => code(key) & 31;
export const codes = (text: string): number[] => [...text].map(code);

export const directionKey = (direction: Direction, roguelike: boolean): number =>
  roguelike ? LETTERS.charCodeAt(direction - 1) : 48 + direction;

/** From one square towards another. */
export const towards = (
  [x, y]: readonly [number, number],
  [toX, toY]: readonly [number, number],
): Direction => (5 + Math.sign(toX - x) - 3 * Math.sign(toY - y)) as Direction;

export const stepOf = (direction: Direction): [dx: number, dy: number] => [
  ((direction - 1) % 3) - 1,
  1 - Math.floor((direction - 1) / 3),
];

/** Keys for a question that has to come first. */
export interface Step {
  on: readonly Kind[];
  keys: readonly number[];
}

/** A command of several keys: the first ones, and the answers to what the game then asks. */
export interface Plan {
  keys: readonly number[];
  then: readonly Step[];
}

export const plan = (keys: number | readonly number[], ...then: Step[]): Plan => ({
  keys: typeof keys === 'number' ? [keys] : keys,
  then,
});

interface Command extends GameCommandDescriptor {
  /** The original keys, and the roguelike ones. */
  keys: readonly [number, number];
}

const nameOf = (key: number): string =>
  key === ESCAPE
    ? 'Esc'
    : key === RETURN
      ? 'Enter'
      : key === SPACE
        ? 'Space'
        : key < 32
          ? `Ctrl+${String.fromCharCode(key + 64)}`
          : String.fromCharCode(key);

type Key = string | number;
const command = (
  id: string,
  keys: Key | readonly [Key, Key],
  label: string,
  category: string,
  shortLabel?: string,
): Command => {
  const number = (key: Key) => (typeof key === 'number' ? key : code(key));
  const [original, roguelike] = (typeof keys === 'object' ? keys : [keys, keys]).map(number) as [
    number,
    number,
  ];
  return {
    id,
    label,
    category,
    keys: [original, roguelike],
    ...(shortLabel ? { shortLabel } : {}),
  };
};

const NAMES = [
  'south-west',
  'south',
  'south-east',
  'west',
  '',
  'east',
  'north-west',
  'north',
  'north-east',
] as const;
const IDS = ['sw', 's', 'se', 'w', '', 'e', 'nw', 'n', 'ne'] as const;
export const DIRECTIONS: readonly Direction[] = [7, 8, 9, 4, 6, 1, 2, 3];
export const directionName = (direction: Direction): string => NAMES[direction - 1]!;

const MOVES: readonly Command[] = DIRECTIONS.map((direction) =>
  command(
    `move-${IDS[direction - 1]}`,
    [48 + direction, LETTERS[direction - 1]!],
    `Move ${directionName(direction)}`,
    'Move',
    ARROWS[direction - 1],
  ),
);

/** The commands of doCommand() in src/game_run.cpp: tests/conformance/key-coverage.ts. */
export const TABLE: readonly Command[] = [
  ...MOVES,
  command('stay', ['5', '.'], 'Stay a turn (pick up, enter the shop)', 'Move', 'Stay'),
  command('no-pickup', '-', 'Step without picking up', 'Move', 'Step over'),
  command('down', '>', 'Go down a staircase', 'Move', 'Down'),
  command('up', '<', 'Go up a staircase', 'Move', 'Up'),
  command('rest', 'R', 'Rest', 'Move'),
  command('count', ['#', '0'], 'Repeat a command several times', 'Move', 'Repeat'),
  command('open', 'o', 'Open a door or chest', 'Act', 'Open'),
  command('close', 'c', 'Close a door', 'Act', 'Close'),
  command('disarm', 'D', 'Disarm a trap or chest', 'Act', 'Disarm'),
  command('bash', ['B', 'f'], 'Bash a door, chest or monster', 'Act', 'Bash'),
  command('jam', ['j', 'S'], 'Jam a door with a spike', 'Act', 'Jam'),
  command('search', 's', 'Search for traps and doors', 'Act', 'Search'),
  command('search-mode', ['S', '#'], 'Search mode on or off', 'Act', 'Search mode'),
  command('throw', ['f', 't'], 'Fire or throw something', 'Act', 'Throw'),
  command('cast', 'm', 'Cast a magic spell', 'Magic', 'Cast'),
  command('pray', 'p', 'Pray', 'Magic', 'Pray'),
  command('learn', 'G', 'Learn new spells', 'Magic', 'Learn'),
  command('browse', ['b', 'P'], 'Browse a book', 'Magic', 'Browse'),
  command('aim', ['a', 'z'], 'Aim a wand', 'Magic', 'Aim'),
  command('use-staff', ['u', 'Z'], 'Use a staff', 'Magic', 'Use'),
  command('read', 'r', 'Read a scroll', 'Magic', 'Read'),
  command('inventory', 'i', 'Pack', 'Items'),
  command('equipment', 'e', 'Equipment', 'Items', 'Worn'),
  command('quaff', 'q', 'Quaff a potion', 'Items', 'Quaff'),
  command('eat', 'E', 'Eat', 'Items'),
  command('wear', 'w', 'Wear or wield', 'Items', 'Wear'),
  command('take-off', ['t', 'T'], 'Take off', 'Items'),
  command('exchange', ['x', 'X'], 'Exchange the weapon with the spare one', 'Items', 'Swap weapon'),
  command('drop', 'd', 'Drop', 'Items'),
  command('fill', 'F', 'Fill the lamp with oil', 'Items', 'Fill lamp'),
  command('inscribe', '{', 'Inscribe an item', 'Items', 'Inscribe'),
  command('look', ['l', 'x'], 'Look', 'Know'),
  command('map', 'M', 'The whole level', 'Know', 'Map'),
  command('locate', ['L', 'W'], 'Show another part of the level', 'Know', 'Locate'),
  command('character', 'C', 'Character', 'Know'),
  command('identify', '/', 'What a letter stands for', 'Know', 'Letter'),
  command('messages', ctrl('P'), 'Last messages', 'Know', 'Messages'),
  command('scores', 'V', 'Scores', 'Know'),
  command('help', '?', 'Keys', 'Know', 'Help'),
  command('version', 'v', 'Versions and credits', 'Know', 'Versions'),
  command('licence', ctrl('V'), 'Licence', 'Know'),
  command('options', '=', 'Options', 'Game'),
  command('save', ctrl('X'), 'Save and end the session', 'Game', 'Save'),
  command('quit', [ctrl('K'), 'Q'], 'Give up this character', 'Game', 'Give up'),
  command('wizard', ctrl('W'), 'Wizard mode (no score)', 'Game', 'Wizard'),
];

/** doWizardCommands() in src/game_run.cpp; offered in wizard mode only. */
export const WIZARD_TABLE: readonly Command[] = [
  command('wizard-cure', ctrl('A'), 'Cure everything', 'Wizard'),
  command('wizard-items', [ctrl('B'), ctrl('O')], 'List of objects', 'Wizard'),
  command('wizard-level', ctrl('D'), 'Go to a level', 'Wizard'),
  command('wizard-edit', ctrl('E'), 'Change the character', 'Wizard'),
  command('wizard-genocide', ctrl('F'), 'Mass genocide', 'Wizard'),
  command('wizard-treasure', ctrl('G'), 'Make treasure', 'Wizard'),
  command('wizard-identify', ctrl('I'), 'Identify an item', 'Wizard'),
  command('wizard-teleport', ctrl('T'), 'Teleport', 'Wizard'),
  command('wizard-map', ':', 'Map the area', 'Wizard'),
  command('wizard-experience', '+', 'Gain experience', 'Wizard'),
  command('wizard-object', '@', 'Make an object', 'Wizard'),
  command('wizard-light', [ctrl('L'), '*'], 'Light the level', 'Wizard'),
  command('wizard-summon', [ctrl('U'), '&'], 'Summon a monster', 'Wizard'),
  command('wizard-help', [ctrl('H'), '\\'], 'Wizard’s keys', 'Wizard'),
];

/** Keys of single questions. */
const ANSWERS: readonly Command[] = [
  { id: 'escape', label: 'Back', shortLabel: 'Esc', keys: [ESCAPE, ESCAPE] },
  { id: 'enter', label: 'Return', shortLabel: 'Enter', keys: [RETURN, RETURN] },
  { id: 'space', label: 'Go on', shortLabel: 'Space', keys: [SPACE, SPACE] },
  { id: 'recall', label: 'What you know of it', shortLabel: 'Recall', keys: [114, 114] },
];

/** The page's own, which index.ts turns into the game's keys. */
export const OWN = {
  run: 'run',
  tunnel: 'tunnel',
  attack: 'attack',
  /** To the nearest known staircase, and to what a town has. */
  toDown: 'to-down',
  toUp: 'to-up',
  toShop: 'to-shop',
} as const;
const ownCommands = (roguelike: boolean): readonly GameCommandDescriptor[] => [
  {
    id: OWN.run,
    label: 'Run',
    category: 'Move',
    shortcut: `${roguelike ? 'Shift' : 'Shift or .'} + direction`,
  },
  { id: OWN.toDown, label: 'Walk to the stairs down', shortLabel: 'To stairs down', category: 'Move' },
  { id: OWN.toUp, label: 'Walk to the stairs up', shortLabel: 'To stairs up', category: 'Move' },
  { id: OWN.toShop, label: 'Walk to a shop', shortLabel: 'Shops', category: 'Move' },
  {
    id: OWN.tunnel,
    label: 'Tunnel',
    category: 'Act',
    shortcut: `${roguelike ? 'Ctrl' : 'Ctrl or T'} + direction`,
  },
  { id: OWN.attack, label: 'Attack', category: 'Act' },
];

const BY_ID = new Map([...TABLE, ...WIZARD_TABLE, ...ANSWERS].map((entry) => [entry.id, entry]));

const described = (roguelike: boolean): readonly GameCommandDescriptor[] => [
  ...[...TABLE, ...WIZARD_TABLE, ...ANSWERS].map(({ keys, ...entry }) => ({
    ...entry,
    shortcut: nameOf(keys[roguelike ? 1 : 0]),
  })),
  ...ownCommands(roguelike),
];
const COMMANDS = [described(false), described(true)] as const;
/** With the keys of the set that is in use. */
export const commandsFor = (roguelike: boolean): readonly GameCommandDescriptor[] =>
  COMMANDS[roguelike ? 1 : 0];

const AFTER: Record<string, string[]> = {
  stay: [OWN.run],
  up: [OWN.toDown, OWN.toUp, OWN.toShop],
  bash: [OWN.tunnel],
};
/** Every command of the game, by category. */
export const PALETTE: string[] = TABLE.flatMap(({ id }) => [id, ...(AFTER[id] ?? [])]);
export const WIZARD_PALETTE: string[] = WIZARD_TABLE.map(({ id }) => id);

/** The key of a command in the set that is in use; null for the page's own. */
export function keyOf(id: string, roguelike: boolean): number | null {
  const entry = BY_ID.get(id);
  return entry ? entry.keys[roguelike ? 1 : 0] : null;
}

/** The direction of a `move-` command. */
export const directionOf = (id: string): Direction | null =>
  DIRECTIONS[MOVES.findIndex((move) => move.id === id)] ?? null;

const HERE: readonly Kind[] = ['direction'];

/** A command that wants a direction, with it. Running and tunnelling have keys of their own in the roguelike set. */
export function directed(id: string, direction: Direction, roguelike: boolean): Plan {
  const key = directionKey(direction, roguelike);
  if (id === OWN.run && roguelike) return plan(code(String.fromCharCode(key).toUpperCase()));
  if (id === OWN.tunnel && roguelike) return plan(key & 31);
  const first = id === OWN.run ? code('.') : id === OWN.tunnel ? code('T') : keyOf(id, roguelike)!;
  return plan(first, { on: HERE, keys: [key] });
}

/** The game's own way to repeat a command: a count, then the command, until it works or something happens. */
export function repeated(times: number, { keys, then }: Plan, roguelike: boolean): Plan {
  const count = codes(`${times} `);
  return plan(
    roguelike ? count.slice(0, 1) : code('#'),
    {
      on: ['count'],
      keys: roguelike ? count.slice(1) : count,
    },
    { on: ['count'], keys },
    ...then,
  );
}

// ---------------------------------------------------------------------------
// The keyboard

const KEYS: Record<string, number> = {
  Backspace: BACKSPACE,
  Delete: 127,
  Enter: RETURN,
  Escape: ESCAPE,
  Tab: 9,
};
/** The game knows no arrow keys: they are its digits or letters. */
const KEY_DIRECTIONS: Record<string, Direction> = {
  Home: 7,
  ArrowUp: 8,
  PageUp: 9,
  ArrowLeft: 4,
  Clear: 5,
  ArrowRight: 6,
  End: 1,
  ArrowDown: 2,
  PageDown: 3,
};

/** What a key means where the game takes a direction: also a pad's digits, which the roguelike set counts with. */
export function keyDirection({ key, code: place }: Extract<GameInput, { type: 'key' }>): Direction | null {
  const named = KEY_DIRECTIONS[key];
  if (named !== undefined) return named;
  const pad = /^Numpad([1-9])$/.exec(place)?.[1];
  return pad === undefined ? null : (Number(pad) as Direction);
}

/** Null for a key the game has no use for. */
export function keyCode({ key, modifiers }: Extract<GameInput, { type: 'key' }>): number | null {
  if (modifiers.alt && !modifiers.ctrl) return null;
  const named = KEYS[key];
  if (named !== undefined) return named;
  if (key.length !== 1) return null;
  const typed = code(key);
  if (typed < 32 || typed > 126) return null;
  // AltGr reports Ctrl and Alt with the character it makes.
  if (!modifiers.ctrl || modifiers.alt) return typed;
  return /[a-z]/i.test(key) ? typed & 31 : null;
}

/** Text from a phone's keyboard, as if it was typed. */
export const textCodes = (text: string): number[] =>
  codes(text.replace(/\r?\n/g, '\r')).filter((key) => key === RETURN || (key >= 32 && key < 127));
