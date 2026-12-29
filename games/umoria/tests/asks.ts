// SPDX-License-Identifier: GPL-3.0-or-later
/** Moments as the engine tells of them, for the tests of the interface. */
import type { Ask, Creature, Item, Question, Scene, Spell, Status, Worn } from '../adapter/ask.ts';
import { SORT } from '../adapter/items.ts';
import type { Level } from '../adapter/travel.ts';

export const STATUS: Status = {
  name: 'Ada',
  sex: 'Female',
  race: 'Half-Elf',
  class: 'Warrior',
  title: 'Rookie',
  level: 5,
  exp: 100,
  maxExp: 100,
  nextExp: 120,
  hp: 40,
  maxHp: 40,
  mana: 0,
  maxMana: 0,
  ac: 9,
  gold: 250,
  depth: 3,
  deepest: 3,
  is: [],
  weight: 252,
  limit: 1200,
  stats: ['16', '12', '9', '14', '15', '8'].map((now) => ({ now })),
  age: 29,
  height: 70,
  bodyWeight: 130,
  socialClass: 26,
  history: ['You are the only child of a Yeoman.  You have brown', 'eyes, and a fair complexion.'],
  toHit: 0,
  toDamage: 0,
  toAc: 0,
  abilities: [{ name: 'Fighting', rating: 'Good' }],
  infra: 20,
};

export const item = (text: string, sort: number, more: Partial<Item> = {}): Item => ({
  text,
  sort,
  count: Number(/^\d+/.exec(text)?.[0] ?? 1),
  weight: '1.0',
  ...more,
});
export const worn = (text: string, sort: number, slot: number, where: string): Worn => ({
  ...item(text, sort),
  slot,
  where,
});

export const TORCH = worn('a Wooden Torch with 3999 turns of light', SORT.light, 10, 'Light source');
export const spell = (key: string, name: string, more: Partial<Spell> = {}): Spell => ({
  key,
  name,
  level: 1,
  mana: 1,
  fail: 5,
  ...more,
});

export const SCENE: Scene = {
  at: [5, 2],
  size: [12, 5],
  panel: [0, 0, 11, 4],
  near: [],
  monsters: [],
  pack: [item('5 Rations of Food', SORT.food)],
  worn: [TORCH],
  light: 3999,
  books: [],
};

export const levelOf = (...rows: string[]): Level => ({
  width: rows[0]!.length,
  height: rows.length,
  characters: Uint8Array.from(rows.join(''), (symbol) => (symbol === ' ' ? 0 : symbol.charCodeAt(0))),
});
/** A room, with the character in the middle of it. */
export const ROOM = levelOf('############', '#..........#', '#....@.....#', '#..........#', '############');

export const foe = (x: number, y: number, name = 'Kobold', symbol = 'k'): Creature => ({
  x,
  y,
  name,
  symbol,
});

export const ask = (
  question: Question,
  {
    status = {},
    scene = {},
    ...more
  }: Partial<Omit<Ask, 'status' | 'scene' | 'ask'>> & {
    status?: Partial<Status>;
    scene?: Partial<Scene>;
  } = {},
): Ask => ({
  wait: 1,
  ask: question,
  messages: [],
  status: { ...STATUS, ...status },
  scene: { ...SCENE, ...scene },
  ...more,
});
