// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the game says each time it waits for the player (port/ask.c and
 * port/scene.c): what it asks, the messages since the last time, the state of
 * the character and what is around it. Nothing in it is hidden from a player
 * at a terminal.
 */

/** Where in the game something is asked. */
export type Place =
  | 'welcome'
  | 'build'
  | 'settings'
  | 'scores'
  | 'end'
  /** The menu of a square of the map (the right mouse button). */
  | 'square'
  | 'bank'
  | 'home'
  | 'taxes'
  | 'school'
  | 'store'
  | 'tradepost'
  | 'monastery';

export interface Option {
  text: string;
  key: string;
  about?: string;
  /** Not to be had now. */
  off?: true;
}

export interface Item {
  text: string;
  /** The game's names for what it is (`IT_POTION`), */
  sort: string;
  /** and for which one (`PO_HEAL`), once the player knows. */
  what?: string;
  count?: number;
  worn?: true;
  price?: number;
  ranged?: true;
  /** In lists: the game's description of it. */
  about?: string;
}

export interface Action {
  text: string;
  key: string;
  about?: string;
  /** The items of the list it can be done with. */
  for: number[];
}

export interface Spell {
  code: string;
  name: string;
  level: number;
  knowledge: number;
  about?: string;
}

interface Titled {
  title?: string;
  about?: Place;
}

export type Question =
  /** The player's turn. */
  | { kind: 'command' }
  /** `/` or `g` was pressed: a direction to run to. */
  | { kind: 'run' }
  | ({ kind: 'menu' | 'yesno'; text: string; at: number; options: Option[] } & Titled)
  | ({
      kind: 'list';
      items: Item[];
      /** Without any, an item is chosen. */
      actions?: Action[];
      account?: number;
      carries?: string;
      canCarry?: string;
    } & Titled)
  | ({ kind: 'spells'; spells: Spell[] } & Titled)
  | ({ kind: 'monsters'; names: string[] } & Titled)
  | ({ kind: 'count'; text: string; value: number } & Titled)
  | ({
      kind: 'text';
      text: string;
      value: string;
      max: number;
      /** A monster's symbol is wanted. */
      monsters?: { name: string; key: string }[];
    } & Titled)
  | ({ kind: 'direction'; text: string; directions: number[] } & Titled)
  | ({
      kind: 'position';
      text: string;
      at: [number, number];
      /** Somewhere to go to; also by the symbol of what is there. */
      travel?: true;
      /** Only what is in view. */
      visible?: true;
      ray?: true;
      radius?: number;
      says?: string;
    } & Titled)
  | ({ kind: 'message'; text: string } & Titled)
  | ({ kind: 'history'; lines: { turn: number; text: string }[] } & Titled)
  | ({ kind: 'pickup'; sorts: { text: string; key: string; on?: true }[] } & Titled)
  /** A window the port knows nothing about. */
  | { kind: 'window'; lines: string[] };

export type Kind = Question['kind'];
export type Asking<K extends Kind> = Extract<Question, { kind: K }>;

export interface Effect {
  /** The game's name of it (`ET_POISON`). */
  what: string;
  text: string;
  bad?: true;
  /** It is nearly over, and it had better not be here. */
  fading?: true;
}

export interface Status {
  name: string;
  title: string;
  level: number;
  experience: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  ac: number;
  gold: number;
  account: number;
  taxes?: number;
  /** As it is now, and without what helps or weakens it. */
  strength: [number, number];
  dexterity: [number, number];
  constitution: [number, number];
  intelligence: [number, number];
  wisdom: [number, number];
  turn: number;
  /** Turns until it is too late, */
  left: number;
  /** and how many of them the game counts as one mobul. */
  mobul: number;
  /** 0: the town, 1 to 10: the caverns, 11 to 13: the volcano. */
  map: number;
  place: string;
  deepest: number;
  carries: string;
  canCarry: string;
  difficulty?: number;
  wizard?: true;
  effects: Effect[];
}

export interface Monster {
  x: number;
  y: number;
  name: string;
  what: string;
  symbol: string;
  about: string;
  /** The game takes it for a danger. */
  foe?: true;
}

export interface Landmark {
  x: number;
  y: number;
  /** The game's name of it (`LS_STAIRSDOWN`). */
  what: string;
  text: string;
}

export interface Scene {
  at: [number, number];
  here: { what?: string; text?: string; trap?: string; items?: Item[] };
  /** Doors and known traps beside the character; `dir` as on a number pad. */
  near: { dir: number; what?: string; trap?: string }[];
  /** In view, the nearest first. */
  monsters: Monster[];
  landmarks: Landmark[];
  pack: Item[];
  spells: Spell[];
  /** The code of the spell that was cast last. */
  lastSpell?: string;
}

export interface Ask {
  /** Counts the waits; an answer names the one it is for. */
  wait: number;
  ask: Question;
  messages: string[];
  bell?: true;
  /** The character is dead, or the game is over for another reason. */
  dead?: true;
  /** The game can be written to its save file now: nothing is half done. */
  keeps?: true;
  /** The save file was written just now. */
  kept?: true;
  status: Status | null;
  scene: Scene | null;
}
