// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the game says each time it waits for the player (port/ask.cpp and
 * port/scene.cpp): what it asks, the messages since the last time, the state
 * of the character and what is around it. Nothing in it is hidden from a
 * player at a terminal.
 */

/** A class or race on offer; the changes to the six attributes in the game's order. */
interface Choice {
  key: string;
  name: string;
  hitDie: number;
  exp: number;
  stats: number[];
}

export interface RaceChoice extends Choice {
  /** Feet of infra-vision. */
  infra: number;
  classes: string[];
}

export interface ClassChoice extends Choice {
  casts?: 'spells' | 'prayers';
  casterLevel?: number;
}

export interface Stat {
  now: string;
  /** What it was before it was drained. */
  max?: string;
}

/** The character's page, as far as it is known while the character is made. */
export interface Person {
  race: string;
  sex: string;
  name?: string;
  class?: string;
  maxHp?: number;
  ac?: number;
  gold?: number;
  stats: Stat[];
  age: number;
  height: number;
  bodyWeight: number;
  socialClass: number;
  history: string[];
  toHit: number;
  toDamage: number;
  toAc: number;
  abilities?: { name: string; rating: string }[];
  /** Feet of infra-vision. */
  infra?: number;
}

export interface Spell {
  key: string;
  name: string;
  level: number;
  mana: number;
  /** Chance to fail, in percent. */
  fail: number;
  note?: 'forgotten' | 'unknown' | 'untried';
}

export interface Ware {
  text: string;
  sort: number;
  price: number;
  /** It is not haggled over any more. */
  fixed?: true;
}

export interface Score {
  rank: number;
  points: number;
  name: string;
  sex: string;
  race: string;
  class: string;
  level: number;
  deepest: number;
  died: string;
}

interface StoreFields {
  /** 0 to 5: general store, armory, weapon smiths, temple, alchemy shop, magic shop. */
  store: number;
  owner: string;
  page: number;
  wares: Ware[];
  /** Places in the pack of what this shop buys. */
  buys: number[];
}

export type Question =
  /** The player's turn. */
  | { kind: 'command' }
  | { kind: 'more'; text: string; lines?: string[] }
  | { kind: 'yesno'; prompt: string; abort?: true; before?: string }
  | {
      kind: 'text';
      max: number;
      prompt: string;
      about?: 'name' | 'record';
      value?: string;
      person?: Person;
      died?: string;
      winner?: true;
      lines?: string[];
    }
  | {
      kind: 'haggle';
      selling?: true;
      item: string;
      /** The shopkeeper's words before the price. */
      says: string;
      price: number;
      /** The player's last offer, */
      last?: number;
      /** and what Return alone adds to it. */
      step?: number;
    }
  | { kind: 'splash'; lines: string[] }
  | { kind: 'book'; spells: Spell[] }
  | { kind: 'crown'; lines: string[] }
  | { kind: 'messages'; lines: string[] }
  | { kind: 'look'; recall?: true; text: string; at: [number, number] }
  | { kind: 'recall'; lines: string[]; more?: true }
  | { kind: 'file'; name: string; lines: string[] }
  | { kind: 'map'; lines: string[] }
  | { kind: 'options'; options: { name: string; on: boolean }[]; at: number }
  | { kind: 'scores'; saved?: true; scores: Score[] }
  | { kind: 'create'; step: 'race'; choices: RaceChoice[] }
  | { kind: 'create'; step: 'sex' }
  | { kind: 'create'; step: 'roll'; person: Person }
  | { kind: 'create'; step: 'class'; choices: ClassChoice[]; person: Person }
  | { kind: 'create'; step: 'ready'; person: Person }
  | { kind: 'character' }
  | { kind: 'record' }
  | {
      kind: 'gear';
      header: string;
      shows: 'worn' | 'pack' | 'wear' | 'help';
      list?: 'pack' | 'worn';
      choices?: number[];
    }
  /** Something about the item prompt the game wants to be seen first. */
  | { kind: 'notice'; prompt: string }
  | {
      kind: 'item';
      prompt: string;
      /** Asked by the lists of the pack (wear, take off, drop) and not by a command. */
      gear?: true;
      /** `/` changes to the other list. */
      both?: true;
      list: 'pack' | 'worn';
      choices: number[];
    }
  | { kind: 'direction'; prompt: string; self?: true; map?: true }
  | { kind: 'ring'; prompt: string }
  | { kind: 'spell' | 'learn'; prompt: string; spells: Spell[] }
  | ({ kind: 'store' | 'ware' } & StoreFields)
  | { kind: 'symbol'; prompt: string }
  | { kind: 'count'; value: string; command?: true }
  | { kind: 'key'; prompt: string };

export type Kind = Question['kind'];
/** The question of a kind, also of one that shares its fields with another. */
export type Asking<K extends Kind, Q = Question> = Q extends { kind: infer T }
  ? K extends T
    ? Q
    : never
  : never;
export type StoreQuestion = Asking<'store'>;

export type State =
  | 'weak'
  | 'hungry'
  | 'blind'
  | 'confused'
  | 'afraid'
  | 'poisoned'
  | 'paralysed'
  | 'hallucinating'
  | 'searching'
  | 'resting'
  | 'study'
  | 'recall'
  | 'heroic'
  | 'berserk'
  | 'blessed'
  | 'invulnerable'
  | 'protected'
  | 'fireproof'
  | 'coldproof'
  | 'seeing'
  | 'infravision'
  | 'glowing';

export interface Status extends Omit<Person, 'gold' | 'ac'> {
  name: string;
  class: string;
  title: string;
  level: number;
  exp: number;
  maxExp: number;
  nextExp?: number;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  ac: number;
  gold: number;
  /** Levels of 50 feet; 0 is the town. */
  depth: number;
  deepest: number;
  casts?: 'spells' | 'prayers';
  is: State[];
  speed?: string;
  /** There is no light to read by. */
  dark?: true;
  roguelike?: true;
  weights?: true;
  asksPickup?: true;
  wizard?: true;
  winner?: true;
  unscored?: true;
  weight: number;
  limit: number;
}

export type FeatureKind =
  'trap' | 'rubble' | 'open' | 'door' | 'up' | 'down' | 'shop' | 'chest' | 'ore' | 'gold' | 'item' | 'other';

export interface Feature {
  kind: FeatureKind;
  text: string;
}

export interface Creature {
  x: number;
  y: number;
  /** Not while hallucinating. */
  symbol?: string;
  name?: string;
}

export interface Item {
  text: string;
  /** The game's category (items.ts). */
  sort: number;
  count: number;
  /** Pounds, of all of them. */
  weight: string;
  note?: string;
}

export interface Worn extends Item {
  slot: number;
  where: string;
}

export interface Scene {
  at: [number, number];
  size: [number, number];
  /** The part of the level on the game's screen: left, top, right, bottom. */
  panel: [number, number, number, number];
  here?: Feature & { shop?: number };
  /** Beside the character; `dir` as on a number pad. */
  near: (Feature & { dir: number })[];
  monsters: Creature[];
  pack: Item[];
  worn: Worn[];
  /** Turns the light still lasts. */
  light: number;
  /** What can be cast from which book in the pack. */
  books: { item: number; spells: Spell[] }[];
}

export interface Ask {
  /** Counts the waits; an answer names the one it is for. */
  wait: number;
  ask: Question;
  messages: string[];
  /** What the game remembers of the visit before; with the first command only. */
  history?: string[];
  kept?: true;
  bell?: true;
  dead?: true;
  status: Status | null;
  scene: Scene | null;
}

export const isStore = (ask: Question): ask is StoreQuestion => ask.kind === 'store' || ask.kind === 'ware';
