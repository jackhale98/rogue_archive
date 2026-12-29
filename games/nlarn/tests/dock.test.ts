// SPDX-License-Identifier: GPL-3.0-or-later
import type { TouchAction } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import type { Question, Scene, Status } from '../adapter/ask.ts';
import { dockFor, type Moment } from '../adapter/dock.ts';
import { EVENT } from '../adapter/protocol.ts';
import { viewOf } from '../adapter/sheets.ts';
import { ask, CURE, DAGGER, foe, HEAL, item, mark, spell, TELEPORT } from './asks.ts';

const at = (scene: Partial<Scene> = {}, status: Partial<Status> = {}, moment: Moment = {}) =>
  dockFor(ask({ kind: 'command' }, { scene, status }), moment, null);
const labels = (actions: readonly (TouchAction | string)[] = []) =>
  (actions as TouchAction[])
    .map(({ label, command, emphasis }) => `${label ?? command}${emphasis === 'primary' ? '*' : ''}`)
    .join(', ');
/** The labels in order; the one that leads with a star. */
const dock = (...where: Parameters<typeof at>): string => labels(at(...where).layout.actions);

const REST = 'Run, Bag, Look, More';
const FIGHT = 'Bag, Look, More';
const effect = (what: string) => ({ what, text: what });
const effects = (...what: string[]) => ({ effects: what.map(effect) });
const HOME = mark(52, 13, 'LS_HOME', 'your home');
const DOWN = mark(20, 8, 'LS_STAIRSDOWN', 'a staircase leading down');
const UP = mark(5, 8, 'LS_STAIRSUP', 'a staircase leading up');

describe('buttons in peace', () => {
  it('do not lead anywhere of themselves', () => {
    expect(dock()).toBe(REST);
    // Who comes down stairs stands on stairs up.
    expect(dock({ here: { what: 'LS_STAIRSUP' } })).toBe(`Up, ${REST}`);
    expect(dock({}, { hp: 30 })).toBe(`Rest, ${REST}`);
  });
  it('lead down, and to the stairs once they are known', () => {
    expect(dock({ here: { what: 'LS_STAIRSDOWN' } })).toBe(`Down*, ${REST}`);
    expect(dock({ landmarks: [UP, DOWN] })).toBe(`To stairs down, ${REST}`);
    expect(dock({ landmarks: [UP] })).toBe(`To stairs up, ${REST}`);
  });
  it('are the town’s places there, and the way back', () => {
    const cave = mark(40, 3, 'LS_CAVERNS_ENTRY', 'the entrance to the caverns');
    expect(dock({ landmarks: [HOME, cave] }, { map: 0 })).toBe(`Places, To the caverns, ${REST}`);
    expect(dock({ here: { what: 'LS_BANK' }, landmarks: [cave] }, { map: 0 })).toMatch(/^Enter\*, Places/);
    // They have just come out of it.
    expect(dock({ here: { what: 'LS_BANK' }, landmarks: [cave] }, { map: 0 }, { been: true })).toBe(
      `Places, To the caverns, Enter, ${REST}`,
    );
    expect(dock({ here: { what: 'LS_ELEVATORDOWN' } }, { map: 0 })).toMatch(/^Volcano\*/);
  });
  it('go home with the cure', () => {
    expect(dock({ pack: [CURE], landmarks: [UP, DOWN] }, { map: 13 })).toBe(`To stairs up, ${REST}`);
    expect(dock({ pack: [CURE], landmarks: [HOME] }, { map: 0 })).toMatch(/^Home\*/);
    expect(dock({ pack: [CURE], here: { what: 'LS_HOME' }, landmarks: [HOME] }, { map: 0 })).toMatch(
      /^Enter\*/,
    );
  });
  it('pick up, open and disarm what is there', () => {
    expect(dock({ here: { items: [HEAL] } })).toBe(`Pick up*, ${REST}`);
    const chest = item('a chest', 'CT_CHEST', { sort: 'IT_CONTAINER' });
    expect(dock({ here: { items: [chest] } })).toBe(`Pick up*, Open, ${REST}`);
    const door = at({ near: [{ dir: 6, what: 'LS_CLOSEDDOOR' }] });
    expect(labels(door.layout.actions)).toBe(`Open →*, ${REST}`);
    expect(door.plans['open:6']).toMatchObject({ then: [{ on: ['direction'] }] });
    expect(dock({ near: [{ dir: 9, trap: 'a pit' }] })).toBe(`Disarm ↗, ${REST}`);
    expect(dock({ here: { what: 'LS_ALTAR' } })).toBe(`Altar, ${REST}`);
  });
  it('put first what cannot wait', () => {
    expect(dock({ pack: [HEAL] }, { hp: 15 })).toBe(`Healing*, Rest, ${REST}`);
    expect(dock({ spells: [spell('cpo', 'cure poison', 2)] }, effects('ET_POISON'))).toBe(
      'Cure poison*, Run, Cast, Bag, Look, More',
    );
    const recovery = item('a potion of recovery', 'PO_RECOVERY');
    expect(dock({ pack: [recovery] }, effects('ET_DEC_STR'))).toBe(`Recovery*, ${REST}`);
    // A cursed potion does harm.
    const cursed = item('a cursed potion of healing', 'PO_HEAL');
    expect(dock({ pack: [cursed] }, { hp: 15 })).toBe(`Rest, ${REST}`);
  });
  it('turn the clock back when little is left of it', () => {
    const warp = item('a scroll of time warp', 'ST_TIMEWARP');
    expect(dock({ pack: [warp] }, { left: 20_000 })).toBe(REST);
    expect(dock({ pack: [warp] }, { left: 5000 })).toBe(`Time warp*, ${REST}`);
    // Blind, one reads nothing.
    expect(dock({ pack: [warp] }, { left: 5000, ...effects('ET_BLINDNESS') })).toBe(`Rest, ${REST}`);
  });
  it('go on with a journey that was broken off', () => {
    expect(dock({ landmarks: [DOWN] }, {}, { tripping: true })).toBe(`Go on*, To stairs down, ${REST}`);
  });
});

describe('buttons in a fight', () => {
  it('strike what stands beside', () => {
    expect(dock({ monsters: [foe(11, 7)] })).toBe(`Attack ↗*, ${FIGHT}`);
    expect(dock({ monsters: [foe(14, 8)] })).toBe(FIGHT);
    // Someone of the town is no foe.
    const { foe: _, ...baker } = foe(11, 8, 'MT_TOWN_PERSON', 'baker');
    expect(dock({ monsters: [baker] }, { map: 0 })).toBe(`Places, ${REST}`);
  });
  it('shoot and throw', () => {
    const bow = item('an uncursed bow +0', 'WT_BOW', { worn: true, ranged: true });
    const arrows = item('50 uncursed arrows +0', 'AMT_ARROW', { sort: 'IT_AMMO', worn: true, count: 50 });
    const monsters = [foe(14, 8)];
    const shot = at({ monsters, pack: [bow, arrows] });
    expect(labels(shot.layout.actions)).toBe(`Fire →*, ${FIGHT}`);
    expect(shot.plans['fire-at']!.then[0]!.give(ask({ kind: 'command' }))).toEqual([[EVENT.aim, 14, 8]]);
    const spear = item('an uncursed spear +0', 'WT_SPEAR');
    expect(dock({ monsters, pack: [DAGGER, spear] })).toBe(`Throw spear →*, ${FIGHT}`);
    // The weapon in the hand stays there.
    expect(dock({ monsters, pack: [DAGGER] })).toBe(FIGHT);
  });
  it('cast what does most, and spare the mana', () => {
    const spells = [spell('mle', 'magic missile'), spell('cld', 'cone of cold', 4)];
    const cold = (what: string) => dock({ monsters: [foe(14, 8, what)], spells });
    expect(cold('MT_ORC')).toBe(`Cone of cold →*, Cast, ${FIGHT}`);
    // It does nothing to a yeti, and costs too much with little mana.
    expect(cold('MT_YETI')).toMatch(/^Magic missile/);
    expect(dock({ monsters: [foe(14, 8, 'MT_ORC')], spells }, { mp: 10 })).toMatch(/^Magic missile/);
    // A blast that close burns who casts it.
    expect(dock({ monsters: [foe(12, 8, 'MT_ORC')], spells })).toMatch(/^Magic missile/);
    // Nothing can be cast in confusion, or by who is not clever enough.
    expect(dock({ monsters: [foe(14, 8)], spells }, effects('ET_CONFUSION'))).toBe(`Cast, ${FIGHT}`);
    expect(dock({ monsters: [foe(14, 8)], spells: [spell('fgr', 'finger of death', 7)] })).toBe(
      `Cast, ${FIGHT}`,
    );
  });
  it('name the ways out when it goes badly', () => {
    const scene = { monsters: [foe(11, 8)], pack: [HEAL, TELEPORT] };
    expect(dock(scene, { hp: 18 })).toBe(`Attack →*, Teleport, Healing, ${FIGHT}`);
    expect(dock(scene, { hp: 10 })).toBe(`Teleport*, Healing, Attack →, ${FIGHT}`);
    // Nobody follows over the stairs; the scroll does nothing in the town.
    expect(dock({ ...scene, here: { what: 'LS_STAIRSUP' } }, { hp: 10 })).toMatch(/^Up\*, Teleport/);
    expect(dock(scene, { hp: 10, map: 0 })).toBe(`Healing*, Attack →, ${FIGHT}`);
    expect(dock(scene, { hp: 10, ...effects('ET_BLINDNESS') })).toBe(`Healing*, Attack →, ${FIGHT}`);
  });
  it('do not wait for the blow that kills', () => {
    const dragon = [foe(14, 8, 'MT_RED_DRAGON', 'red dragon')];
    const pack = [TELEPORT];
    expect(dock({ monsters: dragon, pack }, { hp: 80, maxHp: 90 })).toMatch(/^Teleport\*/);
    expect(dock({ monsters: dragon, pack }, { hp: 200, maxHp: 200 })).toBe(`Teleport, ${FIGHT}`);
  });
  it('prepare for the great ones', () => {
    const speed = item('a scroll of speed', 'ST_SPEED');
    const demon = [foe(14, 8, 'MT_DEMONLORD_II', 'demon lord')];
    const strong = { hp: 300, maxHp: 300 };
    expect(dock({ monsters: demon, pack: [speed] }, strong)).toBe(`Speed*, ${FIGHT}`);
    expect(dock({ monsters: demon, pack: [speed] }, { ...strong, ...effects('ET_SPEED') })).toBe(FIGHT);
    expect(dock({ monsters: [foe(14, 8, 'MT_ORC')], pack: [speed] }, strong)).toBe(FIGHT);
  });
  it('do not urge anyone to stand beside what paralyses', () => {
    const spells = [spell('mle', 'magic missile')];
    expect(dock({ monsters: [foe(11, 8, 'MT_FLOATING_EYE')], spells })).toMatch(
      /^Magic missile →\*, Attack →/,
    );
  });
});

describe('buttons while the game asks', () => {
  const asked = (question: Question, drawn = false) => {
    const from = ask(question, { scene: { monsters: [foe(11, 8)] } });
    return dockFor(from, {}, drawn ? viewOf(from) : null);
  };
  it('leave the pad for a direction or a square', () => {
    const { context, layout } = asked({ kind: 'direction', text: 'Open which?', directions: [4, 6] });
    expect([context, labels(layout.actions), layout.directionPad?.center]).toEqual([
      'direction',
      'Cancel',
      null,
    ]);
    const target = { kind: 'position', text: 'Fire at?', at: [1, 1] } as const;
    expect(labels(asked({ ...target, at: [1, 1] }).layout.actions)).toBe('Select*, Next, Cancel');
    expect(labels(asked({ ...target, at: [1, 1], travel: true }).layout.actions)).toMatch(/^Travel here\*/);
    const look = asked({ ...target, at: [1, 1], text: 'Choose a position to examine' });
    expect([look.context, labels(look.layout.actions)]).toEqual(['look', 'Next*, Done']);
    expect(at({}, {}, { latch: true }).context).toBe('direction');
  });
  it('have the answers of a screen the game draws itself', () => {
    const options = [
      { text: 'Yes', key: 'y' },
      { text: 'No', key: 'n' },
    ];
    const drawn = (question: Question) => labels(asked(question, true).layout.actions);
    expect(drawn({ kind: 'yesno', text: 'Pay?', at: 0, options })).toBe('Yes, No');
    const both = [
      { text: '(u)nequip', key: 'u', for: [0] },
      { text: '(u)se', key: 'u', for: [1] },
      { text: '(o)pen', key: 'o', for: [] },
    ];
    expect(drawn({ kind: 'list', title: 'Inventory', items: [DAGGER, HEAL], actions: both })).toBe(
      'u Unequip / Use, ▲, ▼, Back',
    );
    expect(drawn({ kind: 'message', text: 'You feel fine.' })).toBe('▲, ▼, Continue*');
  });
  it('never are so many that they cover the map', () => {
    const { layout } = at(
      {
        here: { what: 'LS_FOUNTAIN', items: [HEAL] },
        near: [
          { dir: 6, what: 'LS_CLOSEDDOOR' },
          { dir: 4, trap: 'a pit' },
        ],
        landmarks: [UP, DOWN],
        pack: [HEAL, TELEPORT],
        spells: [spell('hel', 'healing'), spell('cpo', 'cure poison')],
      },
      { hp: 5, ...effects('ET_POISON', 'ET_DEC_STR') },
      { tripping: true },
    );
    expect((layout.actions as TouchAction[]).length).toBeLessThanOrEqual(9);
  });
});
