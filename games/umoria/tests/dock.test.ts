// SPDX-License-Identifier: GPL-3.0-or-later
import type { TouchAction } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import type { Scene, Status } from '../adapter/ask.ts';
import { dockFor } from '../adapter/dock.ts';
import { RETURN } from '../adapter/input.ts';
import { SORT } from '../adapter/items.ts';
import type { Level } from '../adapter/travel.ts';
import { viewOf } from '../adapter/sheets.ts';
import { ask, foe, item, levelOf, ROOM, spell, worn } from './asks.ts';

const at = (scene: Partial<Scene>, status: Partial<Status> = {}, level: Level | null = ROOM) =>
  dockFor(ask({ kind: 'command' }, { scene, status }), level, null, null);

const labels = (actions: readonly (TouchAction | string)[] = []) =>
  (actions as TouchAction[])
    .map(({ label, command, emphasis }) => `${label ?? command}${emphasis === 'primary' ? '*' : ''}`)
    .join(', ');
/** The labels in order; the one that leads with a star. */
const dock = (...where: Parameters<typeof at>): string =>
  labels(at(...where).layout.actions as TouchAction[]);

const PHASE = item('2 Scrolls of Phase Door', SORT.scroll);
const TELEPORT = item('a Scroll of Teleport', SORT.scroll);
const CURE = item('a Potion of Cure Light Wounds', SORT.potion);
const CRITICAL = item('a Potion of Cure Critical Wounds', SORT.potion);
const FOOD = item('5 Rations of Food', SORT.food);
const RECALL = item('a Scroll of Word-of-Recall', SORT.scroll2);
const MAGE: Partial<Status> = { class: 'Mage', casts: 'spells', hp: 30, maxHp: 30, mana: 20, maxMana: 20 };
const BOOK = item('a Book of Magic Spells [Beginners-Magick]', SORT.magicBook);
const books = (...spells: ReturnType<typeof spell>[]) => [{ item: 0, spells }];
const REST = 'Run, Bag, Look, More';

describe('buttons in peace', () => {
  it('do not lead anywhere of themselves', () => {
    expect(dock({})).toBe(REST);
    expect(dock({ here: { kind: 'up', text: 'an up staircase' } })).toBe(`Up, ${REST}`);
  });
  it('lead down, and to the stairs once they are known', () => {
    expect(dock({ here: { kind: 'down', text: 'a down staircase' } })).toBe(`Down*, ${REST}`);
    expect(dock({}, {}, levelOf('#####', '#.@>#', '#####'))).toBe(`To stairs, ${REST}`);
    expect(dock({}, {}, levelOf('#####', '#.@<#', '#####'))).toBe(`To stairs up, ${REST}`);
  });
  it('offer the shops in the town, and the way back down', () => {
    expect(dock({}, { depth: 0, deepest: 0 })).toBe(`Shops, ${REST}`);
    expect(dock({ pack: [FOOD, RECALL] }, { depth: 0, deepest: 9 })).toBe(`Recall*, Shops, ${REST}`);
    expect(dock({ pack: [FOOD, RECALL] }, { depth: 0, deepest: 9, is: ['recall'] })).toBe(`Shops, ${REST}`);
    expect(dock({ here: { kind: 'shop', text: 'the entrance', shop: 0 } }, { depth: 0 })).toMatch(
      /^Enter, Shops/,
    );
  });
  it('open, disarm, clear and dig what is beside the character', () => {
    expect(dock({ near: [{ kind: 'door', text: 'a closed door', dir: 6 }] })).toBe(`Open →*, ${REST}`);
    expect(dock({ near: [{ kind: 'trap', text: 'a pit', dir: 9 }] })).toBe(`Disarm ↗*, ${REST}`);
    // As often as it takes: the count, then the command and where.
    expect(at({ near: [{ kind: 'rubble', text: 'rubble', dir: 4 }] }).plans).toMatchObject({
      'tunnel:4': { keys: [35] },
    });
  });
  it('put first what cannot wait', () => {
    expect(dock({}, { is: ['hungry'] })).toBe(`Eat*, ${REST}`);
    expect(dock({ light: 150, pack: [item('3 Wooden Torches with 4000 turns of light', SORT.light)] })).toBe(
      `Light*, ${REST}`,
    );
    const lamp = worn('a Brass Lantern with 90 turns of light', SORT.light, 10, 'Light source');
    expect(dock({ light: 90, worn: [lamp], pack: [item('2 Flasks of Oil', SORT.flask)] })).toBe(
      `Fill lamp*, ${REST}`,
    );
    expect(dock({ pack: [CURE] }, { is: ['blind'] })).toBe(`Cure Light Wounds*, Rest, ${REST}`);
    // Its poison is what that potion does nothing about.
    expect(dock({ pack: [CURE] }, { is: ['poisoned'] })).toBe(REST);
    expect(dock({ pack: [CRITICAL] }, { is: ['poisoned'] })).toBe(`Cure Critical Wounds*, ${REST}`);
  });
  it('rest until all is well', () => {
    expect(dock({}, { hp: 20 })).toMatch(/^(.*, )?Rest, Run/);
    expect(at({}, { hp: 30 }).plans['rest-whole']).toMatchObject({
      keys: [82],
      then: [{ on: ['text'], keys: [42, RETURN] }],
    });
  });
});

describe('buttons in a fight', () => {
  it('strike what stands beside a fighter', () => {
    expect(dock({ monsters: [foe(6, 2)] })).toBe('Attack*, Bag, Look, More');
    // Nobody fights with who passes by in the town, until they stand there.
    expect(dock({ monsters: [foe(9, 2)] }, { depth: 0 })).toMatch(/^Shops, Run/);
    // Who is afraid cannot.
    expect(dock({ monsters: [foe(6, 2)] }, { is: ['afraid'] })).not.toContain('Attack');
  });
  it('shoot along the eight directions only', () => {
    const pack = [item('20 Arrows (1d7) (+0,+0)', SORT.arrow)];
    const bow = worn('a Short Bow (x2) (+0,+0)', SORT.bow, 0, 'Wielding');
    expect(dock({ monsters: [foe(8, 2)], pack, worn: [bow] })).toBe('Arrow →*, Bag, Look, More');
    expect(dock({ monsters: [foe(8, 1)], pack, worn: [bow] })).toBe('Bag, Look, More');
    // The key, the arrows, and the way.
    expect(at({ monsters: [foe(8, 2)], pack, worn: [bow] }).plans['throw:0']).toEqual({
      keys: [102],
      then: [
        { on: ['item'], keys: [97], worn: false },
        { on: ['direction'], keys: [54] },
      ],
    });
  });
  it('cast what is worth its mana', () => {
    const scene = {
      monsters: [foe(8, 2)],
      pack: [BOOK],
      books: books(
        spell('a', 'Magic Missile', { mana: 1 }),
        spell('b', 'Frost Bolt', { mana: 6 }),
        spell('c', 'Fire Bolt', { mana: 9, fail: 80 }),
      ),
    };
    expect(dock(scene, MAGE)).toBe('Magic Missile →*, cast, Bag, Look, More');
    // Nothing is saved by the dead.
    expect(dock(scene, { ...MAGE, hp: 12 })).toMatch(/^Frost Bolt →\*/);
    // A mage beside a monster still casts first; without light nothing can be read.
    expect(dock({ ...scene, monsters: [foe(6, 2)] }, MAGE)).toMatch(/^Magic Missile →\*, Attack/);
    expect(dock({ ...scene, monsters: [foe(6, 2)] }, { ...MAGE, dark: true })).toMatch(/^Attack\*/);
  });
  it('name the ways out when it goes badly, the farther one first', () => {
    const scene = { monsters: [foe(6, 2)], pack: [CURE, PHASE, TELEPORT] };
    expect(dock(scene, { hp: 18 })).toBe('Attack*, Phase Door, Teleport, Cure Light Wounds, Bag, Look, More');
    expect(dock(scene, { hp: 9 })).toBe('Teleport*, Phase Door, Cure Light Wounds, Attack, Bag, Look, More');
    // Stairs are the surest.
    expect(dock({ ...scene, here: { kind: 'up', text: 'an up staircase' } }, { hp: 9 })).toMatch(/^Up\*/);
    // Blind, one reads nothing, and is cured first.
    expect(dock(scene, { hp: 9, is: ['blind'] })).toBe('Cure Light Wounds*, Attack, Bag, Look, More');
  });
  it('do not wait for a breath that kills', () => {
    const dragon = foe(9, 2, 'Ancient Multi-Hued Dragon', 'D');
    const wand = item('a Wand of Teleport Away (5 charges)', SORT.wand);
    const scene = { monsters: [dragon], pack: [PHASE, TELEPORT, wand] };
    expect(dock(scene, { depth: 40, hp: 600, maxHp: 600 })).toBe(
      'Teleport*, Phase Door, Wand: Teleport Away →, Bag, Look, More',
    );
    // Someone who can bear it chooses; nothing leads.
    expect(dock(scene, { depth: 40, hp: 900, maxHp: 900 })).toBe(
      'Phase Door, Teleport, Wand: Teleport Away →, Bag, Look, More',
    );
    const empty = item('a Wand of Teleport Away (0 charges)', SORT.wand);
    expect(dock({ ...scene, pack: [empty] }, { depth: 40, hp: 600, maxHp: 600 })).toBe('Bag, Look, More');
  });
  it('hasten deep down, once', () => {
    const scene = { monsters: [foe(6, 2)], pack: [item('a Potion of Haste Self', SORT.potion)] };
    expect(dock(scene)).toBe('Attack*, Bag, Look, More');
    expect(dock(scene, { depth: 30 })).toBe('Attack*, Haste Self, Bag, Look, More');
    expect(dock(scene, { depth: 30, speed: 'Fast' })).toBe('Attack*, Bag, Look, More');
  });
  it('do not urge anyone to touch what paralyses', () => {
    const eye = foe(6, 2, 'Floating Eye', 'e');
    expect(dock({ monsters: [eye] })).toBe('Attack, Bag, Look, More');
    const ring = worn('a Ring of Free Action', SORT.ring, 6, 'On left hand');
    expect(dock({ monsters: [eye], worn: [ring] })).toMatch(/^Attack\*/);
  });
  it('light the dark', () => {
    const pack = [item('2 Wooden Torches with 4000 turns of light', SORT.light)];
    expect(dock({ monsters: [foe(6, 2)], light: 0, worn: [], pack }, { dark: true })).toBe(
      'Attack*, Light, Bag, Look, More',
    );
  });
});

describe('buttons while the game asks', () => {
  it('leave the pad for a direction, and the way back', () => {
    const { layout, context } = dockFor(
      ask({ kind: 'direction', prompt: 'Which direction?' } as never),
      ROOM,
      null,
      null,
    );
    expect(context).toBe('direction');
    expect(layout.directionPad).toBeTruthy();
    expect(labels(layout.actions)).toBe('Cancel');
  });
  it('have the rows of a list the game draws itself', () => {
    const question = ask(
      { kind: 'item', prompt: 'Drop which one?', list: 'pack', choices: [0, 1] } as never,
      {
        scene: { pack: [FOOD, PHASE] },
      },
    );
    const view = viewOf(question, { subject: null, covered: false });
    expect(labels(dockFor(question, ROOM, null, view).layout.actions)).toBe(
      'a Ration of Food, b Phase Door, Back',
    );
  });
  it('have the keys of the lists of what is carried and worn', () => {
    const question = ask({ kind: 'gear', header: '', shows: 'pack' });
    const view = viewOf(question, { subject: null, covered: false });
    const { layout, plans } = dockFor(question, ROOM, null, view);
    expect(labels(layout.actions)).toBe('e What you wear, t Take off, w Wear, x Swap weapons, d Drop, Back');
    expect(plans['gear:t']).toEqual({ keys: [116], then: [] });
  });
  it('never are so many that they cover the map', () => {
    const { layout } = at(
      {
        here: { kind: 'item', text: 'a Dagger' },
        near: [{ kind: 'door', text: 'a closed door', dir: 6 }],
        pack: [BOOK, RECALL, FOOD, CRITICAL],
        books: books(spell('a', 'Magic Missile')),
        light: 0,
        worn: [],
      },
      { ...MAGE, hp: 5, is: ['hungry', 'poisoned', 'study'], depth: 0, deepest: 5 },
    );
    expect((layout.actions as TouchAction[]).length).toBeLessThanOrEqual(9);
  });
});
