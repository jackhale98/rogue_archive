import type { GameInput, TouchAction, TouchControlLayout } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import type { Ask, Hud } from '../adapter/ask.ts';
import {
  COMMANDS,
  MOD,
  SDLK,
  contextOf,
  controlsFor,
  directionId,
  findCommand,
  keyEvent,
  keyToEvent,
  plainLabel,
  textToEvents,
} from '../adapter/input.ts';

const press = (
  key: string,
  extra: { code?: string; shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean } = {},
) =>
  ({
    type: 'key',
    key,
    code: extra.code ?? '',
    modifiers: { shift: !!extra.shift, ctrl: !!extra.ctrl, alt: !!extra.alt, meta: !!extra.meta },
  }) as Extract<GameInput, { type: 'key' }>;

const HUD: Hud = {
  name: 'Ada Marsh',
  bg: 'Rogue',
  hp: 12,
  hpMax: 12,
  sp: 3,
  spMax: 3,
  shock: 0,
  insanity: 0,
  level: 1,
  depth: 1,
  turn: 0,
  weight: 30,
  armor: 0,
  panel: [],
  props: [],
  throwable: 0,
  usable: 2,
  spells: 0,
};
const REVOLVER = { name: 'S&W Revolver', ranged: true, reach: 1, loaded: 6, max: 6, spare: 8 };
const DAGGER = { name: 'Dagger', ranged: false, reach: 1 };
const map = (ask: Partial<Ask> = {}, hud: Partial<Hud> = {}): Ask => ({
  playing: true,
  screen: 'map',
  hud: { ...HUD, ...hud },
  ...ask,
});
type Dock = Omit<TouchControlLayout, 'actions'> & { actions: readonly TouchAction[] };
const dock = (ask: Ask, run = false) => controlsFor(contextOf(ask), ask, { run }) as Dock;
const ids = (ask: Ask, run = false) => dock(ask, run).actions.map(({ command }) => command);
const lead = (ask: Ask) => dock(ask).actions.find(({ emphasis }) => emphasis === 'primary')?.command;

describe('keys', () => {
  it('sends characters as typed, and the named keys by SDL’s numbers', () => {
    expect(keyToEvent(press('G', { shift: true }))).toEqual(keyEvent('G', MOD.shift));
    expect(keyToEvent(press('ArrowLeft', { ctrl: true }))).toEqual(keyEvent(SDLK.LEFT, MOD.ctrl));
    expect(keyToEvent(press('Escape'))).toEqual(keyEvent(SDLK.ESCAPE));
  });

  it('takes the numeric pad by its place, whatever Num Lock says, except where a number is typed', () => {
    expect(keyToEvent(press('End', { code: 'Numpad1' }))).toEqual(keyEvent(SDLK.KP_1));
    expect(keyToEvent(press('1', { code: 'Numpad1' }))).toEqual(keyEvent(SDLK.KP_1));
    expect(keyToEvent(press('1', { code: 'Numpad1' }), true)).toEqual(keyEvent('1'));
  });

  it('leaves the browser’s own keys alone', () => {
    expect(keyToEvent(press('r', { ctrl: true }))).toBeNull();
    expect(keyToEvent(press('r', { meta: true }))).toBeNull();
    expect(keyToEvent(press('Shift', { shift: true }))).toBeNull();
    expect(keyToEvent(press('é'))).toBeNull();
  });

  it('types text a character at a time', () => {
    expect(textToEvents('a 1\né')).toEqual([
      keyEvent('a'),
      keyEvent(' '),
      keyEvent('1'),
      keyEvent(SDLK.RETURN),
    ]);
  });
});

describe('commands', () => {
  it('have ids of their own, and every button has one behind it', () => {
    expect(new Set(COMMANDS.map(({ id }) => id)).size).toBe(COMMANDS.length);
    const layouts = [
      dock(map()),
      dock(map({ foes: 2, inReach: 1 }, { wpn: REVOLVER, spells: 1 })),
      dock(map({ item: 'a Flare', doors: 1, traps: 1 }, { hp: 3, medical: 4 })),
      ...['look', 'fire', 'attack', 'throw', 'explosive', 'teleport', 'control'].map((kind) =>
        dock({ playing: true, screen: 'marker', kind, mark: [1, 1], creature: true, targets: [[2, 2]] }),
      ),
      ...(['name', 'note', 'page', 'minimap', 'other'] as const).map((screen) =>
        dock({ playing: true, screen }),
      ),
      ...(['yes-no', 'dir', 'more', 'letter', 'key'] as const).map((query) => dock(map({ query }))),
      dock({ playing: false, screen: 'main', saved: true }),
    ];
    for (const { actions, directionPad, palette } of layouts) {
      const used = [
        ...actions.flatMap(({ command, alternates }) => [command, ...(alternates ?? [])]),
        ...Object.values(directionPad ?? {}),
        ...(palette ?? []),
      ].filter((id): id is string => !!id);
      for (const id of used) if (!/^(choose|shell):/.test(id)) expect(findCommand(id), id).toBeDefined();
    }
  });

  it('knows directions by their sign', () => {
    expect(directionId(0, -4)).toBe('n');
    expect(directionId(1, 1)).toBe('se');
    expect(directionId(0, 0)).toBeNull();
  });

  it('takes the key out of the game’s labels', () => {
    expect(plainLabel('(D)escend')).toBe('Descend');
    expect(plainLabel('Treat wound')).toBe('Treat wound');
    expect(plainLabel(undefined)).toBe('');
  });
});

describe('the dock on the map', () => {
  it('leads with the way out of a fight', () => {
    expect(lead(map({ foes: 1, inReach: 1 }, { wpn: DAGGER }))).toBe('auto-interact');
    expect(lead(map({ foes: 1 }, { wpn: REVOLVER }))).toBe('fire');
    expect(lead(map({ foes: 1 }, { wpn: { ...REVOLVER, loaded: 0 } }))).toBe('reload');
    expect(lead(map({ foes: 1 }, { wpn: DAGGER, throwable: 1 }))).toBe('throw');
    expect(lead(map({ foes: 3, inReach: 1 }, { wpn: REVOLVER, lit: 'Lit Dynamite' }))).toBe('throw');
  });

  it('offers the other weapon when the gun is empty for good', () => {
    const ask = map({ foes: 1 }, { wpn: { ...REVOLVER, loaded: 0, spare: 0 }, alt: DAGGER });
    expect(ids(ask)).toContain('swap');
  });

  it('offers what is here when it is quiet', () => {
    expect(lead(map({ item: 'a Flare' }))).toBe('get');
    expect(ids(map({ doors: 1 }))).toContain('close');
    expect(ids(map({ traps: 1 }))).toContain('disarm');
    expect(ids(map())).not.toContain('close');
  });

  it('offers healing to the hurt who can, spells to those who know some, and light in the dark', () => {
    expect(lead(map({}, { hp: 4, medical: 12 }))).toBe('medical');
    expect(ids(map({}, { hp: 4, medical: 0 }))).not.toContain('medical');
    expect(ids(map({}, { spells: 2 }))).toContain('cast');
    const dark = [['DARK AREA', '#808080']] as const;
    expect(ids(map({}, { props: dark, lantern: { on: false, turns: 90 } }))).toContain('lantern');
    expect(ids(map({}, { props: dark, lantern: { on: true, turns: 90 } }))).not.toContain('lantern');
    expect(ids(map({}, { props: dark }))).not.toContain('lantern');
  });

  it('treats an infection or a wound whatever the hit points', () => {
    for (const name of ['Infected', 'Wounded', 'Wounded(2)']) {
      const props = [[name, '#c04040']] as const;
      expect(lead(map({}, { props, medical: 6 }))).toBe('medical');
      expect(ids(map({}, { props, medical: 0 }))).not.toContain('medical');
    }
  });

  it('has the explosives at hand in a fight, and the kick for a corpse that will rise', () => {
    expect(ids(map({ foes: 2 }, { explosive: 1, usable: 1 }))).toContain('apply');
    expect(ids(map({ foes: 2 }, { explosive: 0, usable: 1 }))).not.toContain('apply');
    expect(lead(map({ rising: 1 }))).toBe('kick');
    expect(ids(map({ rising: 0 }))).not.toContain('kick');
  });

  it('presses nobody to attack those that have not noticed them', () => {
    expect(lead(map({ foes: 1, aware: 0 }, { wpn: REVOLVER }))).toBeUndefined();
    expect(ids(map({ foes: 1, aware: 0 }, { wpn: REVOLVER }))[0]).toBe('fire');
    expect(lead(map({ foes: 1, aware: 1 }, { wpn: REVOLVER }))).toBe('fire');
  });

  it('never has more than eight buttons, and always More', () => {
    const everything = map(
      { item: 'a Flare', doors: 1, traps: 1 },
      { hp: 2, medical: 9, spells: 4, wpn: { ...REVOLVER, loaded: 1 } },
    );
    for (const ask of [everything, { ...everything, foes: 4, inReach: 2 }]) {
      expect(ids(ask).length).toBeLessThanOrEqual(8);
      expect(dock(ask).actions.at(-1)!.label).toBe('More');
    }
  });

  it('keeps Run on until a direction is given', () => {
    expect(dock(map(), true).actions.find(({ command }) => command === 'run')).toMatchObject({
      active: true,
    });
    expect(ids(map({ foes: 1 }), true)).toContain('run');
  });
});

describe('the dock elsewhere', () => {
  it('has the pad wherever a direction or a square is asked', () => {
    expect(dock(map({ query: 'dir' })).directionPad).toMatchObject({ n: 'move-n', center: null });
    expect(dock(map({ query: 'dir', center: true })).directionPad).toMatchObject({ center: 'wait' });
    for (const kind of ['look', 'fire', 'throw', 'explosive', 'teleport', 'control'])
      expect(dock({ playing: true, screen: 'marker', kind }).directionPad).toMatchObject({ n: 'move-n' });
  });

  it('offers the next creature only if there is another', () => {
    const marker = { playing: true, screen: 'marker', kind: 'fire', mark: [4, 4] } as const;
    expect(ids({ ...marker, targets: [[4, 4]] })).not.toContain('next-target');
    expect(
      ids({
        ...marker,
        targets: [
          [4, 4],
          [9, 4],
        ],
      }),
    ).toContain('next-target');
  });

  it('has no way out of a teleport the player controls, as in the game', () => {
    expect(ids({ playing: true, screen: 'marker', kind: 'teleport' })).toEqual(['confirm']);
  });

  it('names the context for the page', () => {
    expect(contextOf(null)).toBe('busy');
    expect(contextOf({ playing: true })).toBe('busy');
    expect(contextOf(map({ query: 'more' }))).toBe('more');
    expect(contextOf({ playing: true, screen: 'marker', kind: 'throw' })).toBe('aim');
    expect(contextOf({ playing: false, screen: 'background' })).toBe('menu');
  });
});
