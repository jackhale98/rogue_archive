// SPDX-License-Identifier: GPL-3.0-or-later
/** The dialogs: what they show of what the engine tells, and the keys their answers are. */
import { describe, expect, it } from 'vitest';
import type { Ask, Question } from '../adapter/ask.ts';
import { promptOf, troubles } from '../adapter/band.ts';
import { ESCAPE, RETURN } from '../adapter/input.ts';
import { SORT } from '../adapter/items.ts';
import { pageView, replyTo, viewOf, type Page, type View } from '../adapter/sheets.ts';
import { ask, item, SCENE, spell, STATUS, worn } from './asks.ts';

type More = Parameters<typeof ask>[1];
const view = (question: Question, more: More = {}, subject: string | null = null): View =>
  viewOf(ask(question, more), { subject, covered: true })!;
const page = (open: Page, of: Ask, known: (symbol: string) => boolean = () => true): View =>
  pageView(open, of, known)!;

const rows = ({ sheet }: View) =>
  (sheet.items ?? []).map(({ label, detail }) => (detail ? `${label}: ${detail}` : label));
/** The keys an answer is, as text. */
const typed = (from: View, id: string) => {
  const reply = replyTo(from, { type: 'item', id });
  return reply && 'keys' in reply ? String.fromCharCode(...reply.keys) : reply;
};

const FOOD = item('5 Rations of Food', SORT.food);
const DAGGER = item('a Dagger (1d4)', 23);
const store = (more: object = {}) =>
  ({
    kind: 'store',
    store: 0,
    owner: 'Erick the Honest       (Human)      General Store',
    page: 0,
    wares: Array.from({ length: 14 }, (_, i) => ({ text: `a Shovel ${i}`, sort: 25, price: 100 + i })),
    buys: [0],
    ...more,
  }) as Question;

describe('a new character', () => {
  const stats = [0, 1, 0, 1, -1, 1];
  it('chooses with the race’s changes in view', () => {
    const elf = { key: 'b', name: 'Half-Elf', stats, exp: 110, infra: 20, classes: ['Mage', 'Priest'] };
    const race = view({ kind: 'create', step: 'race', choices: [elf] } as never);
    expect(rows(race)[0]).toMatch(
      /^Half-Elf: .* · Int \+1, Dex \+1, Con -1, Cha \+1 · needs 110% of the experience · infra-vision 20 feet · cannot be a Warrior or Rogue or Ranger or Paladin$/,
    );
    expect(typed(race, 'b')).toBe('b');
    // The game has no way back here.
    expect(race.sheet.cancel).toBeNull();
  });
  it('rolls until it is well', () => {
    const roll = view({ kind: 'create', step: 'roll', person: { ...STATUS } } as never);
    expect(roll.sheet.facts?.[0]?.facts?.[0]).toEqual({ label: 'Strength', value: '16' });
    expect([typed(roll, 'again'), typed(roll, 'keep')]).toEqual([' ', '\x1b']);
  });
});

describe('the pack', () => {
  const at = ask({ kind: 'command' }, { scene: { pack: [FOOD, DAGGER] } });
  it('has what is carried and what is worn, in the game’s order', () => {
    const bag = page({ kind: 'bag' }, at);
    expect(bag.sheet.subtitle).toBe('25.2 of 120 pounds, 250 gold');
    expect(bag.sheet.items?.map(({ key, label, group }) => [key, label, group])).toEqual([
      ['a', '5 Rations of Food', 'Pack'],
      ['b', 'A Dagger (1d4)', 'Pack'],
      ['a', 'A Wooden Torch with 3999 turns of light', 'Worn'],
    ]);
    expect(replyTo(bag, { type: 'item', id: 'worn:0' })).toEqual({
      page: { kind: 'item', worn: true, index: 0 },
    });
  });
  it('offers what a thing is for, with its key', () => {
    const dagger = page({ kind: 'item', worn: false, index: 1 }, at);
    expect(dagger.sheet.items?.map(({ key, label }) => `${key} ${label}`)).toEqual([
      'w Wield',
      'f Throw',
      'd Drop',
      '{ Inscribe',
    ]);
    expect(pageView({ kind: 'item', worn: false, index: 9 }, at, () => true)).toBeNull();
  });
  it('is asked for one of the things that will do', () => {
    const question = {
      kind: 'item',
      prompt: 'Eat what?',
      list: 'pack',
      choices: [0],
      both: true,
    } as Question;
    const which = view(question, { scene: at.scene! });
    expect(rows(which)).toEqual(['5 Rations of Food: 1.0 pounds together']);
    expect([typed(which, 'a'), typed(which, 'other')]).toEqual(['a', '/']);
  });
});

describe('a shop', () => {
  const inside = (more: object = {}) => ask(store(more), { scene: { pack: [FOOD, DAGGER] } });
  const at = (more: object = {}) => viewOf(inside(more), { subject: null, covered: true })!;
  it('has its wares and what it buys on one page', () => {
    const shop = at();
    expect(shop.sheet).toMatchObject({
      title: 'General Store',
      subtitle: 'Erick the Honest (Human) · you have 250 gold',
      cancel: 'Leave',
    });
    expect(shop.sheet.items).toHaveLength(15);
    expect(rows(shop).at(-1)).toBe('5 Rations of Food: 1.0 pounds together');
  });
  it('turns to the ware’s page first', () => {
    expect(at().replies['buy:2']).toEqual({ plan: { keys: [112], then: [{ on: ['ware'], keys: [99] }] } });
    expect(at().replies['buy:13']).toEqual({
      plan: {
        keys: [98],
        then: [
          { on: ['store'], keys: [112] },
          { on: ['ware'], keys: [98] },
        ],
      },
    });
  });
  it('says what is too dear even after a bargain', () => {
    const details = rows(
      at({
        wares: [
          { text: 'a Lantern', sort: 15, price: 400 },
          { text: 'a Lantern', sort: 15, price: 400, fixed: true },
          { text: 'a Lantern', sort: 15, price: 600 },
        ],
      }),
    );
    expect(details.slice(0, 3)).toEqual([
      'A Lantern: 400 gold',
      'A Lantern: 400 gold · fixed price · more than you have',
      'A Lantern: 600 gold · more than you have',
    ]);
  });
  it('buys only its own things', () => {
    const labels = (index: number) => rows(page({ kind: 'item', worn: false, index }, inside()));
    expect(labels(0)).toEqual(['Sell']);
    expect(labels(1)).toEqual(['Wield']);
  });
});

describe('a bargain', () => {
  const haggle = { kind: 'haggle', item: 'a Shovel', says: 'Asking', price: 100, last: 40 } as const;
  it('takes a tap for each price', () => {
    const dialog = view(haggle);
    expect(dialog.sheet).toMatchObject({
      title: 'A Shovel',
      subtitle: 'Asked: 100 gold · you offered 40 · you have 250',
      cancel: 'No deal',
    });
    expect(rows(dialog)).toEqual([
      'Offer 52: a small step closer',
      'Offer 70: meet in the middle',
      'Pay 100: what is asked',
      'Another price',
    ]);
    expect(typed(dialog, 'offer:52')).toBe('52\r');
    expect(dialog.replies.own).toEqual({ page: { kind: 'price' } });
  });
  it('takes a number of the player’s own', () => {
    const price = page({ kind: 'price' }, ask(haggle));
    expect(replyTo(price, { type: 'text', text: '61' })).toEqual({ keys: [54, 49, RETURN] });
    expect(replyTo(price, { type: 'text', text: 'free' })).toBeNull();
    expect(pageView({ kind: 'price' }, ask({ kind: 'command' }), () => true)).toBeNull();
  });
});

describe('spells', () => {
  const books = [{ item: 0, spells: [spell('a', 'Magic Missile'), spell('b', 'Fire Ball', { mana: 9 })] }];
  const pack = [item('a Book of Magic Spells [Beginners-Magick]', SORT.magicBook)];
  const mage = ask(
    { kind: 'command' },
    { status: { casts: 'spells', mana: 4, maxMana: 8 }, scene: { books, pack } },
  );
  it('are cast from a list of all books', () => {
    const spells = page({ kind: 'spells' }, mage);
    expect(spells.sheet.subtitle).toBe('4 of 8 mana');
    expect(rows(spells)).toEqual([
      'Magic Missile: 1 mana · 5% to fail · level 1',
      'Fire Ball: 9 mana · 5% to fail · level 1 · more mana than you have',
    ]);
    expect(spells.replies['0:b']).toMatchObject({
      plan: { keys: [109], then: [{ keys: [97] }, { on: ['spell'], keys: [98] }] },
    });
    expect(pageView({ kind: 'spells' }, ask({ kind: 'command' }), () => true)).toBeNull();
  });
});

describe('questions', () => {
  it('have yes and no; leaving is no', () => {
    const quit = view({ kind: 'yesno', prompt: 'Do you want to quit?' });
    expect(quit.sheet.actions?.map(({ id, destructive }) => [id, destructive ?? false])).toEqual([
      ['n', false],
      ['y', true],
    ]);
    expect(replyTo(quit, { type: 'cancel' })).toEqual({ keys: [110] });
  });
  it('of how many to drop are asked in order', () => {
    const all = view({ kind: 'yesno', prompt: 'Drop all? [y/n]', abort: true }, {}, 'three Daggers');
    expect(all.sheet).toMatchObject({ title: 'Drop all of them?', subtitle: 'Three Daggers' });
    expect(replyTo(all, { type: 'cancel' })).toEqual({ keys: [ESCAPE] });
  });
  it('take text, and a count in place of the one that stands there', () => {
    const inscribe = view({ kind: 'text', max: 20, prompt: 'Inscription: ' });
    expect(replyTo(inscribe, { type: 'text', text: 'a\nb' })).toEqual({ keys: [97, 32, 98, RETURN] });
    const times = view({ kind: 'count', value: '99' });
    expect(replyTo(times, { type: 'text', text: '5' })).toEqual({ keys: [8, 8, 53, 32] });
  });
  it('of what lies in the dungeon stay on the map', () => {
    for (const kind of ['command', 'look', 'map', 'direction'] as const)
      expect(viewOf(ask({ kind } as never), { subject: null, covered: false })).toBeNull();
    expect(viewOf(ask({ kind: 'more', text: 'You die.' }), { subject: null, covered: false })).toBeNull();
    expect(promptOf(ask({ kind: 'command' }), null)).toBeNull();
    expect(promptOf(ask({ kind: 'direction', prompt: 'Which direction? ' }), null)).toBe('Which direction?');
  });
  it('about options go down to the line, and turn it', () => {
    const options = [true, false, true].map((on, i) => ({ name: `Option ${i}`, on }));
    const dialog = view({ kind: 'options', options, at: 1 });
    expect(dialog.replies['1']).toEqual({ keys: [121] });
    // The cursor goes on from the last line to the first.
    expect(dialog.replies['0']).toEqual({ keys: [RETURN, RETURN, 110] });
  });
});

describe('texts', () => {
  it('of the help are rows, with the directions as they lie', () => {
    const lines = [
      '  a     Aim a wand              |     B     Break',
      '@ f ~   Force                   |     F     Fill lamp',
      '',
      'Directions:  7  8  9',
      '             4     6',
      '             1  2  3',
    ];
    const help = view({ kind: 'file', name: 'data/help.txt', lines });
    expect(help.sheet.items?.map(({ key, label }) => `${key}: ${label}`)).toEqual([
      'a: Aim a wand',
      'f ~: Force',
      'B: Break',
      'F: Fill lamp',
    ]);
    expect(help.sheet.facts?.[0]?.facts?.[0]?.value).toBe('7  8  9\n4     6\n1  2  3');
  });
  it('of the scores have a row for each', () => {
    const score = {
      rank: 1,
      points: 1,
      name: 'Ada',
      sex: 'F',
      race: 'Elf',
      class: 'Mage',
      level: 3,
      deepest: 4,
      died: 'Jackal',
    };
    expect(rows(view({ kind: 'scores', scores: [score] }))).toEqual([
      'Ada: 1 point: level 3 Elf Mage · Jackal · deepest level 4',
    ]);
  });
  it('of what the dead carried are a list', () => {
    const lines = ['a) Wielding    : a Dagger (1d4).      1.2 lb', 'b) a Cloak.      1.0 lb'];
    expect(rows(view({ kind: 'more', text: 'You are using:', lines }))).toEqual([
      'A Dagger (1d4): Wielding · 1.2 lb',
      'A Cloak: 1.0 lb',
    ]);
  });
});

describe('the character', () => {
  it('has numbers, story and state', () => {
    const { sheet } = page({ kind: 'character' }, ask({ kind: 'command' }, { status: { is: ['poisoned'] } }));
    expect(sheet).toMatchObject({ title: 'Ada', subtitle: 'Level 5 Half-Elf Warrior, Rookie' });
    const facts = sheet.facts!.flatMap((group) => group.facts);
    expect(facts).toContainEqual({ label: 'State', value: 'Poisoned' });
    expect(facts).toContainEqual({ label: 'Depth', value: '150 feet' });
  });
  it('has troubles, told in the band', () => {
    const lamp = worn('a Brass Lantern', SORT.light, 10, 'Light source');
    const scene = { ...SCENE, worn: [lamp], light: 90 };
    const told = (status: object, of = scene) =>
      troubles({ ...STATUS, ...status }, of).map(({ text }) => text);
    expect(told({})).toEqual(['Light for 90 turns']);
    expect(told({ is: ['hungry'], speed: 'SLOW', weight: 1300 }, { ...scene, light: 0 })).toEqual([
      'Hungry',
      'Slow',
      'No light',
      'Carries too much',
    ]);
    // By day no one needs a lamp.
    expect(told({ depth: 0 })).toEqual([]);
  });
});
