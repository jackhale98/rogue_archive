// SPDX-License-Identifier: GPL-2.0-or-later
/** What the game shows and asks each time it waits, as port/ask.cpp writes it. */

/** An answer for each kind goes back as an event (input.ts) with the wait's number. */
export type Question =
  /** The player's turn on the map. */
  | { kind: 'command' }
  | { kind: 'menu'; topic: string[]; items: string[] }
  | {
      kind: 'list';
      selectable: boolean;
      selected: number;
      title: { text: string; color: string }[];
      entries: ListEntry[];
      /** Codes of the keys the list takes besides choosing. */
      keys?: number[];
    }
  /** One key out of some (codes); any other key is as `otherwise`. `yesno`: these are y and n. */
  | { kind: 'yesno' | 'keys'; topic: string; keys: number[]; otherwise: number }
  | {
      kind: 'direction';
      topic: string;
      /** There is no way out without a direction. */
      required: boolean;
      /** `.` stands for the player's own square. */
      self: boolean;
      /** The code of the key that means the same direction as last time, and which that is. */
      again?: number;
      last?: number;
    }
  | { kind: 'position'; topic: string; look: boolean; moreKeys: boolean }
  | { kind: 'text'; topic: string; value: string; min: number; max: number; cancel: boolean }
  | { kind: 'number'; topic: string }
  | { kind: 'range'; topic: string; value: number; step: number; min: number; max: number }
  | { kind: 'page'; text: string }
  | { kind: 'alert'; text: string; confirm: boolean; lines: string[] }
  | { kind: 'help'; lines: string[] }
  /** Any key goes on. */
  | { kind: 'any' }
  | { kind: 'key'; topic: string }
  /** The game waits for a key in a place the port has no name for. */
  | { kind: 'unknown' };

export interface ListEntry {
  text: string;
  color: string;
  indent?: number;
  image?: number;
  help?: string;
  /** Can be chosen, with this number. */
  pick?: number;
}

export interface Status {
  /** The name the player gave, and what the character is ("neutral human"). */
  name: string;
  title: string;
  hp: number;
  maxHp: number;
  bad: boolean;
  condition?: string;
  attributes: { name: string; value: number; base?: number; color: string }[];
  height: number;
  weight: number;
  gold: number;
  place: string;
  day: number;
  hour: number;
  minute: number;
  turn: number;
  body: { name: string; hp: number; maxHp: number; usable: boolean }[];
  notes: { text: string; color: string }[];
  running: boolean;
}

/** Where the map is in the game's window. */
export interface MapView {
  /** The first square's corner, in pixels. */
  at: [number, number];
  /** How many squares are shown, and which is the first. */
  squares: [number, number];
  camera: [number, number];
  /** The size of the whole level. */
  area: [number, number];
  player: [number, number];
  cursor?: [number, number];
  wilderness: boolean;
}

export interface Ask {
  wait: number;
  ask: Question;
  /** Since the last wait. `n` grows; a message said again keeps its number. */
  messages: { n: number; times: number; text: string }[];
  /** Null outside a game. */
  status: Status | null;
  view: MapView | null;
}
