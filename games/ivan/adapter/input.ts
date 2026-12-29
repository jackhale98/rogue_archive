// SPDX-License-Identifier: GPL-2.0-or-later
/** The page's input as the game's events (port/host.hpp), and the game's commands. */
import type { GameCommandDescriptor, GameInput } from '@rogue-archive/game-api';

export const EVENT = {
  key: 1,
  pick: 2,
  char: 3,
  submit: 4,
  mark: 5,
  click: 6,
  redraw: 7,
  shown: 8,
  keep: 9,
} as const;

/** The type and two numbers that depend on it. */
export type EngineEvent = readonly [type: number, a: number, b: number];

/** The game's codes for keys that are no characters (FeLib/Include/felibdef.h). */
export const KEY = {
  backspace: 8,
  enter: 13,
  escape: 27,
  home: 327,
  up: 328,
  pageUp: 329,
  left: 331,
  right: 333,
  end: 335,
  down: 336,
  pageDown: 337,
  delete: 338,
  insert: 339,
  /** F1: help on the list or question on show. */
  help: 351,
} as const;

const NAMED: Record<string, number> = {
  Backspace: KEY.backspace,
  Enter: KEY.enter,
  Escape: KEY.escape,
  Home: KEY.home,
  ArrowUp: KEY.up,
  PageUp: KEY.pageUp,
  ArrowLeft: KEY.left,
  ArrowRight: KEY.right,
  End: KEY.end,
  ArrowDown: KEY.down,
  PageDown: KEY.pageDown,
  Delete: KEY.delete,
  Insert: KEY.insert,
  F1: KEY.help,
};

/** With Num Lock on as well, a number pad gives the eight directions. */
const NUMPAD: Record<string, number> = {
  Numpad7: KEY.home,
  Numpad8: KEY.up,
  Numpad9: KEY.pageUp,
  Numpad4: KEY.left,
  Numpad5: '.'.charCodeAt(0),
  Numpad6: KEY.right,
  Numpad1: KEY.end,
  Numpad2: KEY.down,
  Numpad3: KEY.pageDown,
};

const printable = (code: number) => code >= 0x20 && code < 0x7f;

export const keyEvent = (code: number, ctrl = false): EngineEvent => [EVENT.key, code, ctrl ? 1 : 0];

/** Null for a key the game has no use for: it knows ASCII only. */
export function keyToEvent(input: Extract<GameInput, { type: 'key' }>, typing = false): EngineEvent | null {
  if (input.modifiers.alt && !input.modifiers.ctrl) return null;
  const pad = NUMPAD[input.code];
  if (pad !== undefined && !typing) return keyEvent(pad);
  const named = NAMED[input.key];
  if (named !== undefined) return keyEvent(named);
  if ([...input.key].length !== 1) return null;
  const code = input.key.charCodeAt(0);
  // AltGr reports Ctrl and Alt with the character it makes.
  return printable(code) ? keyEvent(code, input.modifiers.ctrl && !input.modifiers.alt) : null;
}

/** Text from a phone's keyboard, as if it was typed. */
export function textToEvents(text: string): EngineEvent[] {
  const events: EngineEvent[] = [];
  for (const char of text) {
    const code = char === '\n' ? KEY.enter : char.charCodeAt(0);
    if (code === KEY.enter || printable(code)) events.push(keyEvent(code));
  }
  return events;
}

/** The answers that belong to one question; an old one is dropped by the game. */
export const pickEvent = (wait: number, n: number): EngineEvent => [EVENT.pick, wait, n];
export const markEvent = (wait: number, x: number, y: number): EngineEvent => [
  EVENT.mark,
  wait,
  (x << 16) | y,
];
export const clickEvent = (wait: number, x: number, y: number): EngineEvent => [
  EVENT.click,
  wait,
  (x << 16) | y,
];
export const answerText = (wait: number, text: string): EngineEvent[] => [
  ...[...text]
    .map((char) => char.charCodeAt(0))
    .filter(printable)
    .map((code): EngineEvent => [EVENT.char, wait, code]),
  [EVENT.submit, wait, 0],
];

interface Command extends GameCommandDescriptor {
  code: number;
}

const direction = (
  id: string,
  label: string,
  shortLabel: string,
  code: number,
  shortcut: string,
): Command => ({
  id: `move-${id}`,
  label: `Move ${label}`,
  shortLabel,
  shortcut,
  category: 'Move',
  code,
});

const command = (key: string, id: string, label: string, category: string, shortLabel?: string): Command => ({
  id,
  label,
  shortcut: key,
  category,
  code: key.charCodeAt(0),
  ...(shortLabel ? { shortLabel } : {}),
});

/** The commands of Main/Source/command.cpp, but for the developers' ones. */
const TABLE: readonly Command[] = [
  direction('nw', 'north-west', '↖', KEY.home, 'Home'),
  direction('n', 'north', '↑', KEY.up, 'Up'),
  direction('ne', 'north-east', '↗', KEY.pageUp, 'PgUp'),
  direction('w', 'west', '←', KEY.left, 'Left'),
  direction('e', 'east', '→', KEY.right, 'Right'),
  direction('sw', 'south-west', '↙', KEY.end, 'End'),
  direction('s', 'south', '↓', KEY.down, 'Down'),
  direction('se', 'south-east', '↘', KEY.pageDown, 'PgDn'),
  command('.', 'wait', 'Wait a turn', 'Move', 'Wait'),
  command('g', 'go', 'Go (walk on, or explore)', 'Move', 'Go'),
  command('u', 'run', 'Run', 'Move'),
  command('>', 'descend', 'Go down, or enter an area', 'Move', 'Down'),
  command('<', 'ascend', 'Go up, or leave to the world map', 'Move', 'Up'),
  command('h', 'rest', 'Rest or heal', 'Move', 'Rest'),
  command('_', 'sit', 'Sit', 'Move'),
  command('i', 'inventory', 'Inventory', 'Items', 'Bag'),
  command('E', 'equipment', 'Equipment', 'Items', 'Gear'),
  command(',', 'pick-up', 'Pick up', 'Items', 'Get'),
  command('d', 'drop', 'Drop', 'Items'),
  command('e', 'eat', 'Eat', 'Items'),
  command('D', 'drink', 'Drink', 'Items'),
  command('T', 'taste', 'Taste', 'Items'),
  command('r', 'read', 'Read', 'Items'),
  command('a', 'apply', 'Apply', 'Items', 'Use'),
  command('A', 'apply-again', 'Apply again', 'Items'),
  command('z', 'zap', 'Zap', 'Items'),
  command('!', 'dip', 'Dip', 'Items'),
  command('f', 'craft', 'Craft', 'Items'),
  command('n', 'name', 'Name', 'Items'),
  command('w', 'wield-right', 'Wield in the right arm', 'Items'),
  command('W', 'wield-left', 'Wield in the left arm', 'Items'),
  command('x', 'swap', 'Swap weapons', 'Items'),
  command('X', 'swap-menu', 'Choose the weapons to swap', 'Items'),
  command('k', 'kick', 'Kick', 'Act'),
  command('t', 'throw', 'Throw', 'Act'),
  command('C', 'chat', 'Chat', 'Act', 'Chat'),
  command('o', 'open', 'Open', 'Act'),
  command('c', 'close', 'Close', 'Act'),
  command('s', 'search', 'Search', 'Act'),
  command('p', 'pray', 'Pray', 'Act'),
  command('O', 'offer', 'Offer to a god', 'Act'),
  command('I', 'issue-commands', 'Give commands to your team', 'Act'),
  command('G', 'engrave', 'Engrave', 'Act'),
  command('V', 'vomit', 'Vomit', 'Act'),
  command('l', 'look', 'Look', 'Know', 'Look'),
  command('m', 'map-notes', 'Notes on the map', 'Know'),
  command('@', 'skills', 'Weapon skills', 'Know'),
  command('M', 'history', 'Messages', 'Know'),
  command('?', 'help', 'Keys', 'Know'),
  command('\\', 'options', 'Options', 'Game'),
  command('S', 'save', 'Save and leave to the main menu', 'Game'),
  command('Q', 'quit', 'Give up this character', 'Game'),
];

const PLAIN: readonly Command[] = [
  { id: 'escape', label: 'Back', shortLabel: 'Esc', shortcut: 'Esc', code: KEY.escape },
  { id: 'enter', label: 'Choose', shortLabel: 'Enter', shortcut: 'Enter', code: KEY.enter },
  { id: 'space', label: 'Go on', shortLabel: 'Space', shortcut: 'Space', code: 32 },
  { id: 'yes', label: 'Yes', shortcut: 'y', code: 'y'.charCodeAt(0) },
  { id: 'no', label: 'No', shortcut: 'n', code: 'n'.charCodeAt(0) },
];

const BY_ID = new Map([...TABLE, ...PLAIN].map((entry) => [entry.id, entry]));

export const COMMANDS: readonly GameCommandDescriptor[] = [...TABLE, ...PLAIN].map(
  ({ code: _code, ...descriptor }) => descriptor,
);
export const PALETTE: string[] = TABLE.map((entry) => entry.id);

export function commandEvent(id: string): EngineEvent | null {
  const entry = BY_ID.get(id);
  return entry ? keyEvent(entry.code) : null;
}
