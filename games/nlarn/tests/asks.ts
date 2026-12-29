// SPDX-License-Identifier: GPL-3.0-or-later
/** Moments as the engine tells of them, for the tests of the interface. */
import type { Ask, Item, Landmark, Monster, Question, Scene, Spell, Status } from '../adapter/ask.ts';

export const STATUS: Status = {
  name: 'Ann',
  title: 'Greenhorn',
  level: 5,
  experience: 100,
  hp: 40,
  maxHp: 40,
  mp: 20,
  maxMp: 20,
  ac: 3,
  gold: 250,
  account: 2000,
  strength: [20, 20],
  dexterity: [15, 15],
  constitution: [16, 16],
  intelligence: [18, 18],
  wisdom: [12, 12],
  turn: 1,
  left: 29_999,
  mobul: 100,
  map: 3,
  place: 'C3',
  deepest: 3,
  carries: '4.6kg',
  canCarry: '52kg',
  effects: [],
};

export const item = (text: string, what: string, more: Partial<Item> = {}): Item => ({
  text,
  what,
  sort: { PO: 'IT_POTION', ST: 'IT_SCROLL', WT: 'IT_WEAPON', AT: 'IT_ARMOUR', SP: 'IT_BOOK' }[
    what.slice(0, 2)
  ]!,
  ...more,
});
export const ARMOUR = item('an uncursed leather armour +1', 'AT_LEATHER', { worn: true });
export const DAGGER = item('an uncursed dagger +0', 'WT_DAGGER', { worn: true });
export const HEAL = item('an uncursed potion of healing', 'PO_HEAL');
export const TELEPORT = item('two uncursed scrolls of teleportation', 'ST_TELEPORT', { count: 2 });
export const CURE = item('a potion of cure dianthroritis', 'PO_CURE_DIANTHR');

export const spell = (code: string, name: string, level = 1, knowledge = 3): Spell => ({
  code,
  name,
  level,
  knowledge,
});

export const foe = (x: number, y: number, what = 'MT_JACKAL', name = 'jackal'): Monster => ({
  x,
  y,
  what,
  name,
  symbol: 'J',
  about: `an uninjured ${name}`,
  foe: true,
});
export const mark = (x: number, y: number, what: string, text: string): Landmark => ({ x, y, what, text });

export const SCENE: Scene = {
  at: [10, 8],
  here: {},
  near: [],
  monsters: [],
  landmarks: [],
  pack: [ARMOUR, DAGGER],
  spells: [],
};

type More = Partial<Omit<Ask, 'status' | 'scene' | 'ask'>> & {
  status?: Partial<Status>;
  scene?: Partial<Scene>;
};
export const ask = (question: Question, { status = {}, scene = {}, ...more }: More = {}): Ask => ({
  wait: 1,
  ask: question,
  messages: [],
  status: { ...STATUS, ...status },
  scene: { ...SCENE, ...scene },
  ...more,
});
