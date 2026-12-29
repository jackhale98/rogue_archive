// SPDX-License-Identifier: GPL-3.0-or-later
/** Keys, commands of more than one step, and the game's texts. */
import { describe, expect, it } from 'vitest';
import type { GameInput } from '@rogue-archive/game-api';
import type { Ask } from '../adapter/ask.ts';
import {
  COMMANDS,
  directionOf,
  ESCAPE,
  eventOf,
  eventsOf,
  press,
  RETURN,
  run,
  towards,
  typed,
  type Plan,
} from '../adapter/input.ts';
import { EVENT } from '../adapter/protocol.ts';
import { capital, isTable, mobuls, paragraphs, plain, shortName } from '../adapter/text.ts';
import { advance, canCast, cast, choose, doWith, nearest, travelTo } from '../adapter/things.ts';
import { ask, DAGGER, HEAL, mark, SCENE, spell, STATUS, TELEPORT } from './asks.ts';

const key = (name: string, held: Partial<Record<'ctrl' | 'shift' | 'alt', true>> = {}, moving = true) =>
  eventsOf(
    {
      type: 'key',
      key: name,
      code: '',
      modifiers: { ctrl: false, shift: false, alt: false, meta: false, ...held },
    } as Extract<GameInput, { type: 'key' }>,
    moving,
  );

describe('keys', () => {
  it('are the game’s own', () => {
    expect(key('i')).toEqual([press('i')]);
    expect(key('Enter')).toEqual([press(RETURN)]);
    expect(key('P', { ctrl: true, shift: true })).toEqual([press(16)]);
    expect(key('Shift')).toBeNull();
    expect(key('F5')).toBeNull();
    expect(key('x', { alt: true })).toBeNull();
    // AltGr makes characters.
    expect(key('\\', { ctrl: true, alt: true })).toEqual([press('\\')]);
  });
  it('run with Shift and an arrow, but only on the map', () => {
    expect(key('ArrowLeft', { shift: true })).toEqual([press('/'), press('4')]);
    expect(key('ArrowLeft', { shift: true }, false)).toEqual(key('ArrowLeft'));
    expect(run(9)).toMatchObject({ events: [press('/')], then: [{ on: ['run'] }] });
  });
  it('belong to a command each, once', () => {
    const ids = COMMANDS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(eventOf('save')).toEqual(press(19));
    expect(eventOf('wizard-map')).toEqual(press(6));
    expect(eventOf('places')).toBeNull();
  });
  it('of the pad are directions', () => {
    expect([directionOf('move-nw'), directionOf('stay'), directionOf('open')]).toEqual([7, 5, null]);
    expect([towards([5, 5], [9, 1]), towards([5, 5], [5, 9]), towards([5, 5], [5, 5])]).toEqual([9, 2, 5]);
  });
  it('of a phone’s keyboard are typed one by one', () => {
    expect(typed('a é\n')).toEqual([press('a'), press(' '), press('é'), press(RETURN)]);
  });
});

/** Plays a plan against the questions that come; what it answers to each. */
const played = (plan: Plan, ...questions: Ask['ask'][]) => {
  const steps = [...plan.then];
  return questions.map((question) => advance(steps, ask(question)));
};
const list = { kind: 'list', title: 'Choose a potion to drink', items: [DAGGER, HEAL] } as const;
const fountain = {
  kind: 'yesno',
  text: 'There is a fountain here, drink from it?',
  at: 0,
  options: [],
} as Ask['ask'];

describe('commands of more than one step', () => {
  it('find the thing in the list the game shows', () => {
    const plan = doWith('quaff', HEAL);
    expect(plan.events).toEqual([press('q')]);
    expect(played(plan, { ...list, items: [...list.items] })).toEqual([[choose(1)]]);
    // It is the potion that was meant, and not the water.
    expect(played(plan, fountain, { ...list, items: [...list.items] })).toEqual([[choose(1)], [choose(1)]]);
  });
  it('close the pack first', () => {
    const plan = doWith('read', TELEPORT, { list: true });
    expect(plan.events).toEqual([press(ESCAPE)]);
    expect(played(plan, { kind: 'command' }, { ...list, items: [TELEPORT] })).toEqual([
      [press('r')],
      [choose(0)],
    ]);
  });
  it('are left alone when the game asks for something else', () => {
    expect(played(doWith('quaff', HEAL), { kind: 'message', text: 'No.' })).toEqual([null]);
    expect(played(doWith('quaff', HEAL), { ...list, items: [DAGGER] })).toEqual([null]);
  });
  it('aim', () => {
    const missile = spell('mle', 'magic missile');
    const spells = [spell('pro', 'protection'), missile];
    const at = { kind: 'position', text: 'Where?', at: [1, 1] } as Ask['ask'];
    expect(played(cast(missile, { x: 3, y: 4 }), { kind: 'spells', spells }, at)).toEqual([
      [choose(1)],
      [[EVENT.aim, 3, 4]],
    ]);
    expect(travelTo({ x: 3, y: 4 })).toMatchObject({ events: [press('v')], to: [3, 4] });
  });
});

describe('what the character can do', () => {
  it('is cast with enough mana and wit', () => {
    expect(canCast(spell('mle', 'magic missile'), STATUS)).toBe(true);
    expect(canCast(spell('mle', 'magic missile', 3), { ...STATUS, mp: 2 })).toBe(false);
    expect(canCast(spell('fgr', 'finger of death', 7), STATUS)).toBe(false);
  });
  it('is to go to the nearest of the stairs, but not to where they stand', () => {
    const stairs = [
      mark(30, 8, 'LS_STAIRSUP', ''),
      mark(12, 9, 'LS_STAIRSUP', ''),
      mark(10, 8, 'LS_STAIRSUP', ''),
    ];
    expect(nearest({ ...SCENE, landmarks: stairs }, ['LS_STAIRSUP'])).toBe(stairs[1]);
    expect(nearest(SCENE, ['LS_STAIRSUP'])).toBeUndefined();
  });
});

describe('the game’s texts', () => {
  it('have no marks for the keys, which are shown apart', () => {
    expect(['a) Strong character', 'w)ithdraw', '(d)rop', 'go u)p', '(,) get'].map(plain)).toEqual([
      'Strong character',
      'Withdraw',
      'Drop',
      'Go up',
      'Get',
    ]);
  });
  it('have short names for things', () => {
    expect(shortName('an uncursed potion of healing')).toBe('Healing');
    expect(shortName('two uncursed scrolls of teleportation')).toBe('Teleportation');
    expect(shortName('a blessed spear +2 (noted)')).toBe('Spear');
    expect(shortName('magic missile')).toBe('Magic missile');
  });
  it('flow, where they are no tables', () => {
    expect(paragraphs('One line.\n\n  Another. \n')).toEqual(['One line.', 'Another.']);
    expect(isTable('Name   Level\nAnn        5')).toBe(true);
    expect(isTable('One line.\nAnother.')).toBe(false);
  });
  it('count the time in whole mobuls', () => {
    expect([mobuls(29_999, 100), mobuls(99, 100), mobuls(-5, 100)]).toEqual([299, 0, 0]);
    expect(capital('caverns 3')).toBe('Caverns 3');
  });
});
