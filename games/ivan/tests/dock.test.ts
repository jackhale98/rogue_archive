// SPDX-License-Identifier: GPL-2.0-or-later
import type { TouchAction, TouchControlLayout } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import type { Scene, Status } from '../adapter/ask.ts';
import { facing, troubles, underfoot } from '../adapter/band.ts';
import { dockFor, mayPray } from '../adapter/dock.ts';
import { ask, SCENE, STATUS, VIEW } from './asks.ts';

const at = (scene: Partial<Scene>, status: Partial<Status> = {}, wilderness = false) =>
  dockFor(
    ask(
      { kind: 'command' },
      {
        scene: { ...SCENE, ...scene },
        status: { ...STATUS, ...status },
        view: { ...VIEW, wilderness },
      },
    ),
  );
const buttons = ({ actions = [] }: TouchControlLayout) => actions as TouchAction[];

/** The labels in order; the one that leads with a star. */
const dock = (...where: Parameters<typeof at>): string =>
  buttons(at(...where).layout)
    .map(({ label, emphasis }) => `${label}${emphasis === 'primary' ? '*' : ''}`)
    .join(', ');

const FOE = { name: 'the goblin', distance: 1, at: [33, 32] as [number, number] };
const FAR = { ...FOE, distance: 5 };
const SEGES = { name: 'Seges' };
const REST = 'Explore, Go, Bag, Look, More';

describe('buttons in peace', () => {
  it('do not lead anywhere of themselves', () => {
    expect(dock({})).toBe(REST);
    // Who has just come down stands on the stairs up.
    expect(dock({ here: { up: true } })).toBe(`Up, ${REST}`);
  });
  it('go on to the stairs once the level is known', () => {
    expect(dock({ ways: {} })).toBe('Go, Bag, Look, More');
    expect(dock({ ways: { down: true } })).toBe('Stairs down, Go, Bag, Look, More');
    expect(dock({ ways: { down: true }, here: { down: true } })).toBe('Down*, Go, Bag, Look, More');
  });
  it('name what lies here', () => {
    expect(dock({ here: { down: true, items: 2 } })).toBe(`Down*, Pick up, ${REST}`);
    expect(dock({ here: { items: 1, shop: true } })).toBe(`Buy, Sell, ${REST}`);
    expect(dock({ here: { altar: true } })).toBe(`Pray, Offer, ${REST}`);
  });
  it('put first what cannot wait', () => {
    expect(dock({ hunger: -2, carried: { items: 1, eat: true }, here: { items: 1 } })).toBe(
      `Eat*, Pick up, ${REST}`,
    );
    // Starving without food: a god may help.
    expect(dock({ hunger: -3, gods: [SEGES] })).toBe(`Pray*, ${REST}`);
    expect(dock({ load: 3 })).toBe(`Drop*, ${REST}`);
    expect(dock({ burning: true, near: { water: true }, gods: [SEGES] })).toBe(`Dip*, Pray, ${REST}`);
    const lost = [{ name: 'left arm', vital: false }];
    expect(dock({ gods: [SEGES] }, { body: lost })).toBe(`Pray*, ${REST}`);
  });
  it('never are so many that they cover the map', () => {
    const all = buttons(
      at(
        {
          here: { down: true, up: true, items: 1, altar: true, fountain: true, throne: true, edible: true },
          near: { chest: 1, people: [{ name: 'a farmer', team: false }] },
          carried: { items: 9, eat: true },
          gods: [SEGES],
          hunger: -2,
          load: 3,
          burning: true,
        },
        { bad: true },
      ).layout,
    );
    expect(all).toHaveLength(9);
    expect(new Set(all.map(({ command }) => command)).size).toBe(9);
    expect(all.slice(-5).map(({ label }) => label)).toEqual(['Explore', 'Go', 'Bag', 'Look', 'More']);
  });
});

describe('buttons in a fight', () => {
  const armed = { items: 3, zap: true, weapon: true, drink: true };
  it('begin with what reaches the enemy', () => {
    expect(dock({ foes: [FOE], carried: armed })).toBe('Attack*, Zap, Throw, Kick, Bag, Look, More');
    expect(dock({ foes: [FAR], carried: armed })).toBe('Zap*, Throw, Drink, Go, Bag, Look, More');
  });
  it('have the ways out beside it when the game senses danger', () => {
    expect(dock({ foes: [FOE], danger: true, gods: [SEGES], here: { up: true } })).toBe(
      'Attack*, Up, Pray, Run, Kick, Bag, Look, More',
    );
  });
  it('have the ways out first when it goes badly', () => {
    const escape = [{ how: 'read' as const, name: 'a scroll of teleportation' }];
    const badly = { foes: [FOE], gods: [SEGES], carried: { items: 1, escape } };
    expect(dock(badly, { bad: true })).toBe('Escape: Read*, Pray, Run, Attack, Bag, Look, More');
    // Already running: the button turns it off, and stands at the end.
    expect(dock(badly, { bad: true, running: true })).toBe(
      'Escape: Read*, Pray, Attack, Run, Bag, Look, More',
    );
    expect(dock({ foes: [FAR] }, { running: true })).toBe('Run, Go, Bag, Look, More');
  });
});

describe('prayer', () => {
  it('is offered to a god who may listen', () => {
    const gods = (...some: Scene['gods']) => mayPray({ ...SCENE, gods: some });
    expect(gods()).toBe(false);
    expect(gods({ name: 'Seges' })).toBe(true);
    expect(gods({ name: 'Seges', prayed: 60, mood: 1 })).toBe(false);
    expect(gods({ name: 'Seges', prayed: 200, mood: 1 })).toBe(true);
    expect(gods({ name: 'Seges', prayed: 9000, mood: -2 })).toBe(false);
  });
});

describe('buttons elsewhere', () => {
  it('on the world map enter the place that is there', () => {
    expect(dock({ here: { place: 'Attnam' } }, {}, true)).toBe('Enter*, Bag, Look, More');
    expect(dock({ hunger: -1, carried: { items: 1, eat: true } }, {}, true)).toBe('Eat, Bag, Look, More');
  });
  it('for a direction offer the last one again, and a way back only if there is one', () => {
    const which = { kind: 'direction', topic: 'Which way?', required: false, self: true } as const;
    const { layout } = dockFor(ask({ ...which, again: 107, last: 1 }));
    expect(buttons(layout).map(({ label }) => label)).toEqual(['Again north', 'Cancel']);
    expect(layout.directionPad?.center).toBe('self');
    expect(dockFor(ask({ ...which, required: true })).layout.actions).toEqual([]);
  });
  it('are the game’s own keys when it draws its own screen', () => {
    const { context, layout } = dockFor(ask({ kind: 'number', topic: 'How many?' }));
    expect(context).toBe('other');
    expect(
      buttons(layout)
        .map(({ command }) => command)
        .slice(0, 3),
    ).toEqual(['enter', 'space', 'escape']);
  });
});

describe('the band', () => {
  it('names the nearest enemy and how many more', () => {
    expect(facing({ ...SCENE, foes: [{ ...FOE, health: 'not hurt' }, FAR] })).toEqual([
      { text: 'Goblin beside you, not hurt, and 1 more', bad: true },
    ]);
    expect(facing({ ...SCENE, foes: [FAR] })[0]!.text).toBe('Goblin 5 steps away');
  });
  it('tells what is wrong and nothing else', () => {
    expect(troubles(STATUS, SCENE)).toEqual([]);
    const body = [
      { name: 'head', hp: 1, maxHp: 9, usable: true, vital: true },
      { name: 'left arm', vital: false },
    ];
    expect(
      troubles({ ...STATUS, body, notes: [{ text: 'Poisoned', color: '#ff0000' }] }, SCENE).map(
        ({ text }) => text,
      ),
    ).toEqual(['No left arm', 'Head 1/9', 'Poisoned']);
  });
  it('tells what lies here', () => {
    expect(underfoot({ ...SCENE, here: { terrain: 'an altar', items: 3 } })[0]!.text).toBe(
      'Here: an altar, 3 things',
    );
    // The text of a sign is a message already.
    const terrain = 'balsa sign with text "The home of the guardian."';
    expect(underfoot({ ...SCENE, here: { terrain } })[0]!.text).toBe('Here: balsa sign');
    expect(underfoot(SCENE)).toEqual([]);
  });
});
