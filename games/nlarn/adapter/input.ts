// SPDX-License-Identifier: GPL-3.0-or-later
/** The game's commands with their keys, and the keys and the mouse of a page. */
import type { GameCommandDescriptor, GameInput } from '@rogue-archive/game-api';
import type { Ask, Kind } from './ask.ts';
import { EVENT, type Event } from './protocol.ts';

/** ncurses' numbers for the keys that are no characters (port/curses.h). */
const SPECIAL = {
  down: 0o402,
  up: 0o403,
  left: 0o404,
  right: 0o405,
  home: 0o406,
  backspace: 0o407,
  f1: 0o411,
  delete: 0o512,
  pageDown: 0o522,
  pageUp: 0o523,
  end: 0o550,
} as const;

export const ESCAPE = 27;
export const RETURN = 13;
export const SPACE = 32;
const TAB = 9;

const special = (name: keyof typeof SPECIAL): Event => [EVENT.key, SPECIAL[name], 1];
const code = (key: string): number => key.codePointAt(0)!;
export const press = (key: number | string): Event => [EVENT.key, typeof key === 'number' ? key : code(key)];
export const keys = (text: string): Event[] => [...text].map(press);

/** As on a number pad: 7 is up and left, 5 is here. The game's own numbers for them, too. */
export type Direction = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export const ARROWS = '↙↓↘←·→↖↑↗';

/** From one square towards another. */
export const towards = (
  [x, y]: readonly [number, number],
  [toX, toY]: readonly [number, number],
): Direction => (5 + Math.sign(toX - x) - 3 * Math.sign(toY - y)) as Direction;

// ---------------------------------------------------------------------------
// The mouse

/** Clicks and the wheel as ncurses has them (port/curses.h). */
export const BUTTON = { left: 4, right: 4 << 10, wheelUp: 2 << 15, wheelDown: 2 << 20 } as const;

export const mouse = (x: number, y: number, button: number): Event => [EVENT.mouse, x, y, button];

// ---------------------------------------------------------------------------
// Commands of more than one step

/** What to answer to a question that has to come next; null if it is not the one that was meant. */
export interface Step {
  on: readonly Kind[];
  give(ask: Ask): readonly Event[] | null;
}

export interface Plan {
  events: readonly Event[];
  then: readonly Step[];
  /** The character travels there: it can be broken off. */
  to?: readonly [number, number];
}

export const plan = (events: readonly Event[], ...then: Step[]): Plan => ({ events, then });

// ---------------------------------------------------------------------------
// Commands

interface Command extends GameCommandDescriptor {
  event: Event;
}

const command = (
  id: string,
  key: string | Event,
  label: string,
  category: string,
  shortLabel?: string,
  shortcut?: string,
): Command => {
  const event: Event =
    typeof key !== 'string' ? key : key.startsWith('^') ? press(code(key[1]!) & 31) : press(key);
  return {
    id,
    label,
    category,
    event,
    shortcut: shortcut ?? (typeof key !== 'string' ? '' : key.replace('^', 'Ctrl+')),
    ...(shortLabel ? { shortLabel } : {}),
  };
};

const NAMES = ['south-west', 'south', 'south-east', 'west', '', 'east', 'north-west', 'north', 'north-east'];
const IDS = ['sw', 's', 'se', 'w', '', 'e', 'nw', 'n', 'ne'];
export const DIRECTIONS: readonly Direction[] = [7, 8, 9, 4, 6, 1, 2, 3];
export const directionName = (direction: Direction): string => NAMES[direction - 1]!;

const MOVES: readonly Command[] = DIRECTIONS.map((direction) =>
  command(
    `move-${IDS[direction - 1]}`,
    String(direction),
    `Move ${directionName(direction)}`,
    'Move',
    ARROWS[direction - 1],
  ),
);

/** The commands of mainloop() in src/nlarn.c: tests/conformance/key-coverage.ts. */
export const TABLE: readonly Command[] = [
  ...MOVES,
  command('stay', '.', 'Wait a turn', 'Move', 'Wait'),
  command('rest', 'w', 'Rest until you are well, one mobul at most', 'Move', 'Rest'),
  command('travel', 'v', 'Travel to a place', 'Move', 'Travel'),
  command('travel-on', 'V', 'Go on travelling', 'Move', 'Go on'),
  command('down', '>', 'Go down, or into a building', 'Move', 'Down'),
  command('up', '<', 'Go up', 'Move', 'Up'),
  command('open', 'o', 'Open a door or a container', 'Act', 'Open'),
  command('close', 'C', 'Close a door', 'Act', 'Close'),
  command('search', 's', 'Search for traps', 'Act', 'Search'),
  command('disarm', 'D', 'Disarm a trap or a container', 'Act', 'Disarm'),
  command('fire', 'f', 'Fire the weapon you wield', 'Act', 'Fire'),
  command('throw', 't', 'Throw a potion or a weapon', 'Act', 'Throw'),
  command('swap', 'x', 'Change to the second weapon', 'Act', 'Swap weapon'),
  command('pray', 'p', 'Pray at an altar', 'Act', 'Pray'),
  command('desecrate', 'A', 'Desecrate an altar', 'Act', 'Desecrate'),
  command('wash', 'F', 'Wash at a fountain', 'Act', 'Wash'),
  command('sit', 'S', 'Sit on a throne', 'Act', 'Sit'),
  command('pillage', 'R', 'Take the gems from a throne', 'Act', 'Take gems'),
  command('cast', 'c', 'Cast a spell', 'Magic', 'Cast'),
  command('cast-again', 'a', 'Cast the last spell again', 'Magic', 'Cast again'),
  command('inventory', 'i', 'Pack', 'Items'),
  command('worn', [EVENT.key, TAB], 'What you wear', 'Items', 'Worn', 'Tab'),
  command('pick-up', ',', 'Pick up', 'Items'),
  command('quaff', 'q', 'Drink a potion, or from a fountain', 'Items', 'Drink'),
  command('read', 'r', 'Read a scroll or a book', 'Items', 'Read'),
  command('equip', 'W', 'Wear or wield', 'Items', 'Wear'),
  command('take-off', 'T', 'Take off', 'Items'),
  command('drop', 'd', 'Drop', 'Items'),
  command('auto-pickup', '^A', 'What you pick up as you walk', 'Items', 'Auto-pickup'),
  command('look', ';', 'Look around', 'Know', 'Look'),
  command('look-here', ':', 'Look at where you stand', 'Know', 'Here'),
  command('landmarks', '^D', 'Places you have found', 'Know', 'Places found'),
  command('identified', '\\', 'Things you know', 'Know', 'Known things'),
  command('account', '$', 'Your bank account', 'Know', 'Account'),
  command('taxes', 'P', 'Your taxes', 'Know', 'Taxes'),
  command('history', '^R', 'Messages', 'Know'),
  command('help', '?', 'Help', 'Know', undefined, '? or F1'),
  command('version', '^V', 'Version', 'Know'),
  command('settings', '^P', 'Settings for new characters', 'Game', 'Settings'),
  command('redraw', '^L', 'Draw the screen again', 'Game', 'Redraw'),
  command('save', '^S', 'Save and end the session', 'Game', 'Save'),
  command('quit', '^Q', 'Give up this character', 'Game', 'Give up'),
  command('wizard', '^W', 'Wizard mode (no score)', 'Game', 'Wizard'),
];

/** The wizard's; offered in wizard mode only. */
export const WIZARD_TABLE: readonly Command[] = [
  command('wizard-up', '+', 'Up one level', 'Wizard'),
  command('wizard-down', '-', 'Down one level', 'Wizard'),
  command('wizard-teleport', '^T', 'Teleport on this level', 'Wizard'),
  command('wizard-map', '^F', 'See the whole level', 'Wizard'),
  command('wizard-heal', '&', 'Heal everything', 'Wizard'),
  command('wizard-level', '^X', 'Gain a level', 'Wizard'),
  command('wizard-gold', '*', '1000 gold for the bank', 'Wizard'),
  command('wizard-monster', '^G', 'Make a monster', 'Wizard'),
  command('wizard-fights', '^C', 'Fighting statistics', 'Wizard'),
];

/** Keys of single questions. */
const ANSWERS: readonly Command[] = [
  command('escape', [EVENT.key, ESCAPE], 'Back', 'Game', undefined, 'Esc'),
  command('enter', [EVENT.key, RETURN], 'Return', 'Game', 'Enter', 'Enter'),
  command('next', [EVENT.key, SPACE], 'The next one in view', 'Know', 'Next', 'Space'),
  command('cursor-up', special('up'), 'Up in a list', 'Game'),
  command('cursor-down', special('down'), 'Down in a list', 'Game'),
  command('page-up', special('pageUp'), 'A page up', 'Game'),
  command('page-down', special('pageDown'), 'A page down', 'Game'),
];

/** The page's own, which index.ts turns into the game's keys. */
export const OWN = {
  run: 'run',
  attack: 'attack',
  /** To known stairs, and to what a town has. */
  toDown: 'to-down',
  toUp: 'to-up',
  places: 'places',
  /** What can be done here: the game's menu for the square. */
  here: 'here',
  character: 'character',
  scores: 'scores',
} as const;
const OWN_COMMANDS: readonly GameCommandDescriptor[] = [
  { id: OWN.run, label: 'Run', category: 'Move', shortcut: 'Shift, g or / + direction' },
  { id: OWN.toDown, label: 'Travel to the way down', shortLabel: 'To stairs down', category: 'Move' },
  { id: OWN.toUp, label: 'Travel to the way up', shortLabel: 'To stairs up', category: 'Move' },
  { id: OWN.places, label: 'Travel to a place you know', shortLabel: 'Places', category: 'Move' },
  {
    id: OWN.here,
    label: 'What you can do here',
    shortLabel: 'Here',
    category: 'Act',
    shortcut: 'Right click',
  },
  { id: OWN.attack, label: 'Attack', category: 'Act', shortcut: 'Click' },
  { id: OWN.character, label: 'Character', category: 'Know' },
  { id: OWN.scores, label: 'Hall of fame', category: 'Know' },
];

const BY_ID = new Map([...TABLE, ...WIZARD_TABLE, ...ANSWERS].map((entry) => [entry.id, entry]));

export const COMMANDS: readonly GameCommandDescriptor[] = [
  ...[...TABLE, ...WIZARD_TABLE, ...ANSWERS].map(({ event: _event, ...entry }) => entry),
  ...OWN_COMMANDS,
];

const AFTER: Record<string, string[]> = {
  stay: [OWN.run],
  up: [OWN.toDown, OWN.toUp, OWN.places],
  disarm: [OWN.here, OWN.attack],
  'look-here': [OWN.character],
  history: [OWN.scores],
};
/** Every command of the game, by category. */
export const PALETTE: string[] = TABLE.flatMap(({ id }) => [id, ...(AFTER[id] ?? [])]);
export const WIZARD_PALETTE: string[] = WIZARD_TABLE.map(({ id }) => id);

/** The key of a command; null for the page's own. */
export const eventOf = (id: string): Event | null => BY_ID.get(id)?.event ?? null;

/** The direction of a `move-` command; `stay` is here. */
export const directionOf = (id: string): Direction | null =>
  id === 'stay' ? 5 : (DIRECTIONS[MOVES.findIndex((move) => move.id === id)] ?? null);

export const directionKey = (direction: Direction): Event => press(String(direction));

export const run = (direction: Direction): Plan =>
  plan([press('/')], { on: ['run'], give: () => [directionKey(direction)] });

// ---------------------------------------------------------------------------
// The keyboard

const NAMED: Record<string, Event> = {
  Enter: press(RETURN),
  Escape: press(ESCAPE),
  Tab: press(TAB),
  Backspace: special('backspace'),
  Delete: special('delete'),
  ArrowUp: special('up'),
  ArrowDown: special('down'),
  ArrowLeft: special('left'),
  ArrowRight: special('right'),
  Home: special('home'),
  End: special('end'),
  PageUp: special('pageUp'),
  PageDown: special('pageDown'),
  Clear: press('5'),
  F1: special('f1'),
};
const RUNNING: Record<string, Direction> = {
  ArrowUp: 8,
  ArrowDown: 2,
  ArrowLeft: 4,
  ArrowRight: 6,
  Home: 7,
  End: 1,
  PageUp: 9,
  PageDown: 3,
};

/** Null for a key the game has no use for. `moving`: it is the player's turn, so an arrow key is a step. */
export function eventsOf(
  { key, modifiers }: Extract<GameInput, { type: 'key' }>,
  moving: boolean,
): readonly Event[] | null {
  if (modifiers.alt && !modifiers.ctrl) return null;
  const direction = RUNNING[key];
  if (moving && modifiers.shift && direction !== undefined) return [press('/'), directionKey(direction)];
  const named = NAMED[key];
  if (named) return [named];
  if ([...key].length !== 1) return null;
  // AltGr reports Ctrl and Alt with the character it makes.
  if (!modifiers.ctrl || modifiers.alt) return [press(key)];
  return /[a-z\\]/i.test(key) ? [press(code(key) & 31)] : null;
}

/** Text from a phone's keyboard, as if it was typed. */
export const typed = (text: string): Event[] =>
  [...text.replace(/\r?\n/g, '\r')].filter((key) => key === '\r' || key >= ' ').map(press);
