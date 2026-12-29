// SPDX-License-Identifier: GPL-3.0-or-later
/** Keys, walks, bargains and what is done with things. */
import { describe, expect, it } from 'vitest';
import { offers } from '../adapter/haggle.ts';
import {
  code,
  commandsFor,
  directed,
  directionKey,
  directionOf,
  keyOf,
  OWN,
  repeated,
  textCodes,
} from '../adapter/input.ts';
import {
  advance,
  cast,
  doWith,
  findItem,
  isPotion,
  leaving,
  shortName,
  SORT,
  verbsFor,
} from '../adapter/items.ts';
import { count, paragraphs, question, shopkeeper, signed } from '../adapter/text.ts';
import { aimAt, firstStep, nearest } from '../adapter/travel.ts';
import { ask, foe, item, levelOf, SCENE, spell, STATUS } from './asks.ts';

const typed = (keys: readonly number[]) => String.fromCharCode(...keys);

describe('keys', () => {
  it('are those of the set in use', () => {
    expect([keyOf('use-staff', false), keyOf('use-staff', true)]).toEqual([code('u'), code('Z')]);
    expect(directionKey(7, false)).toBe(code('7'));
    expect(directionKey(7, true)).toBe(code('y'));
    expect(typed(directed('open', 6, true).keys)).toBe('o');
    // One key and a direction, or one key for both.
    expect(directed(OWN.run, 4, false)).toMatchObject({ keys: [code('.')], then: [{ keys: [code('4')] }] });
    expect(directed(OWN.run, 4, true)).toMatchObject({ keys: [code('H')], then: [] });
    expect(repeated(9, directed('open', 6, false), false).keys).toEqual([code('#')]);
  });
  it('are shown with the commands', () => {
    const shown = (roguelike: boolean, id: string) =>
      commandsFor(roguelike).find((command) => command.id === id)?.shortcut;
    expect(shown(false, 'use-staff')).toContain('u');
    expect(shown(true, 'use-staff')).toContain('Z');
  });
  it('of the pad are directions, and text is what the game can read', () => {
    expect(directionOf('move-nw')).toBe(7);
    expect(directionOf('open')).toBeNull();
    expect(textCodes('Zoë\n')).toEqual([90, 111, 13]);
  });
});

describe('a walk', () => {
  const level = levelOf('########', '#..#...#', '#..#.#.#', '#....#1#', '########');
  it('goes around walls, one step at a time', () => {
    expect(firstStep(level, [2, 1], [4, 1])).toBe(2);
    expect(firstStep(level, [4, 3], [4, 1])).toBe(8);
    expect(firstStep(level, [2, 1], [2, 1])).toBeNull();
    // A wall is no place to go.
    expect(firstStep(level, [1, 1], [0, 0])).not.toBeNull();
  });
  it('enters a shop only if that is where it goes', () => {
    expect(firstStep(level, [6, 2], [6, 3])).toBe(2);
    expect(nearest(level, [1, 1], '1')).toEqual([6, 3]);
    expect(nearest(level, [1, 1], '>')).toBeNull();
  });
  it('goes around who stands in the way', () => {
    const room = levelOf('#####', '#...#', '#...#', '#####');
    expect(firstStep(room, [1, 1], [3, 1])).toBe(6);
    expect(firstStep(room, [1, 1], [3, 1], [{ x: 2, y: 1 }])).toBe(3);
  });
  it('steps on a trap only where there is no other way', () => {
    expect(firstStep(levelOf('#####', '#.^.#', '#...#', '#####'), [1, 1], [3, 1])).toBe(3);
    expect(firstStep(levelOf('#####', '#.^.#', '#####'), [1, 1], [3, 1])).toBe(6);
  });
});

describe('aiming', () => {
  const level = levelOf('##########', '#........#', '#...#....#', '#........#', '##########');
  it('needs a straight line, free of walls and of others', () => {
    expect(aimAt(level, [1, 1], foe(6, 1), [], 10)).toBe(6);
    expect(aimAt(level, [1, 1], foe(3, 3), [], 10)).toBe(3);
    expect(aimAt(level, [1, 1], foe(4, 3), [], 10)).toBeNull();
    expect(aimAt(level, [1, 2], foe(6, 2), [], 10)).toBeNull();
    expect(aimAt(level, [1, 1], foe(6, 1), [foe(3, 1)], 10)).toBeNull();
    expect(aimAt(level, [1, 1], foe(6, 1), [], 4)).toBeNull();
  });
});

describe('a bargain', () => {
  const buying = { kind: 'haggle', item: 'a Shovel', says: 'Asking', price: 100 } as const;
  const amounts = (from: Parameters<typeof offers>[0]) => offers(from).map(({ amount }) => amount);
  it('opens low, and can be over at once', () => {
    expect(amounts(buying)).toEqual([40, 55, 100]);
    expect(offers(buying).at(-1)).toMatchObject({ label: 'Pay 100', detail: 'what is asked' });
  });
  it('comes closer, never less than one more', () => {
    expect(amounts({ ...buying, last: 40 })).toEqual([52, 70, 100]);
    expect(amounts({ ...buying, price: 12, last: 10 })).toEqual([11, 12]);
  });
  it('ends with the final offer', () => {
    expect(offers({ ...buying, says: 'Final offer', price: 80, last: 70 })).toEqual([
      { amount: 80, label: 'Pay 80', detail: 'the final offer' },
    ]);
  });
  it('sells high', () => {
    expect(amounts({ ...buying, selling: true, price: 10 })).toEqual([40, 60, 20, 10]);
    expect(amounts({ ...buying, selling: true, price: 10, last: 40 })).toEqual([34, 25, 10]);
  });
});

describe('things', () => {
  const has = (...pack: ReturnType<typeof item>[]) => ({ ...SCENE, pack });
  const verbs = (thing: ReturnType<typeof item>, more = {}) =>
    verbsFor(thing, { ...has(thing), ...more }, STATUS).map(({ label }) => label);
  it('are used for what they are', () => {
    expect(verbs(item('a Potion of Healing', SORT.potion))).toEqual(['Quaff', 'Throw', 'Drop', 'Inscribe']);
    expect(verbs(item('a Dagger', 23))[0]).toBe('Wield');
    expect(verbs(item('a Flask of Oil', SORT.flask))).toEqual(['Throw', 'Fill the lamp', 'Drop', 'Inscribe']);
    const bow = { worn: [{ ...item('a Short Bow (x2)', SORT.bow), slot: 0, where: 'Wielding' }] };
    expect(verbs(item('9 Arrows', SORT.arrow))[0]).toBe('Throw');
    expect(verbs(item('9 Arrows', SORT.arrow), bow)[0]).toBe('Fire');
  });
  it('have short names', () => {
    expect(shortName('2 Potions of Cure Light Wounds')).toBe('Cure Light Wounds');
    expect(shortName('a Staff of Speed (3 charges)')).toBe('Speed');
    expect(shortName('5 Flasks of Oil')).toBe('Flask of Oil');
    expect(shortName('5 Wooden Torches with 4000 turns of light')).toBe('Wooden Torches');
    expect(findItem(has(item('a Ration of Food', 80), item('a Potion of Healing', 75)), isPotion)).toBe(1);
  });
  it('are found in either of the lists the game asks with', () => {
    const plan = doWith('drop', 2, true, false);
    const steps = [...plan.then];
    const which = { kind: 'item', prompt: 'Drop which one?', list: 'pack', both: true, choices: [0] };
    expect(typed(plan.keys)).toBe('d');
    // The list of the pack is on show, and the thing is worn.
    expect(advance(steps, ask(which as never))).toEqual([code('/')]);
    expect(advance(steps, ask({ ...which, list: 'worn', choices: [0, 1, 2] } as never))).toEqual([code('c')]);
    expect(steps).toEqual([]);
  });
  it('are left alone when the game asks for something else', () => {
    const { then } = cast(0, spell('b', 'Phase Door'), { ...STATUS, casts: 'spells' });
    expect(advance([...then], ask({ kind: 'yesno', prompt: 'Sure?' }))).toBeNull();
    expect(
      advance([...then], ask({ kind: 'item', prompt: '', list: 'pack', choices: [3] } as never)),
    ).toBeNull();
    expect(leaving(doWith('drop', 0, false, false)).keys).toEqual([27]);
  });
});

describe('the game’s texts', () => {
  it('ask without what only a keyboard needs', () => {
    expect(question('Rest for how long? ')).toBe('Rest for how long?');
    expect(question('Mana       =')).toBe('Mana');
  });
  it('flow, where they are no tables', () => {
    const wide = 'To give a count to a command, type a number, and then the command that';
    expect(paragraphs([wide, 'is to be repeated.', '', '  1   2   3'])).toEqual([
      `${wide} is to be repeated.`,
      '1   2   3',
    ]);
  });
  it('name the shopkeeper', () => {
    expect(shopkeeper('Erick the Honest       (Human)      General Store')).toEqual({
      name: 'Erick the Honest',
      race: 'Human',
      shop: 'General Store',
    });
    expect([signed(3), signed(-2), signed(0)]).toEqual(['+3', '-2', '0']);
    expect([count(1, 'turn'), count(2, 'turn')]).toEqual(['1 turn', '2 turns']);
  });
});
