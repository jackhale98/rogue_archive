// SPDX-License-Identifier: GPL-2.0-only
import { describe, expect, it } from 'vitest';
import type { Grid } from '@rogue-archive/term-view';
import type { EngineLayer, EnginePlayer, EngineState } from '../adapter/engine.ts';
import { DRL_COMMANDS, KEY, contextOf, controlsFor, keyToCurses } from '../adapter/input.ts';
import { importPath } from '../adapter/saves.ts';
import {
  ACS,
  boxRect,
  glyph,
  parseHud,
  playerCell,
  promptText,
  screenText,
  withoutPrompt,
} from '../adapter/state.ts';

const none = { shift: false, ctrl: false, alt: false, meta: false };
const key = (k: string, modifiers = none) => keyToCurses({ type: 'key', key: k, code: '', modifiers });

/** A 80x25 grid from text rows ('─' is the curses line character); `colours` per row, default 7. */
function grid(rows: Record<number, string>, colours: Record<number, number> = {}): Grid {
  const cells = new Uint8Array(80 * 25 * 2);
  for (let y = 0; y < 25; y++) {
    const text = rows[y] ?? '';
    for (let x = 0; x < 80; x++) {
      const char = text[x] ?? ' ';
      cells[(y * 80 + x) * 2] = char === '─' ? ACS('q') : char === '│' ? ACS('x') : char.charCodeAt(0);
      cells[(y * 80 + x) * 2 + 1] = colours[y] ?? 7;
    }
  }
  return { cols: 80, rows: 25, cells };
}

// DRL's console HUD, as it draws it (rows 22-24).
const HUD = {
  22: '  Tester                     A: none',
  23: '  Health: 100% Exp:  1/0%    W: pistol (2d4) [6/6] (40)',
  24: '                                                             Phobos Base Entry',
};

describe('keys as a terminal sends them', () => {
  it('maps the arrows, keypad keys and controls to curses codes', () => {
    expect(key('ArrowUp')).toBe(KEY.UP);
    expect(key('Home')).toBe(KEY.HOME);
    expect(key('End')).toBe(KEY.END);
    expect(key('PageUp')).toBe(KEY.PPAGE);
    expect(key('PageDown')).toBe(KEY.NPAGE);
    expect(key('Clear')).toBe(KEY.B2);
    expect(key('Enter')).toBe(13);
    expect(key('Escape')).toBe(27);
    expect(key('Backspace')).toBe(KEY.BACKSPACE);
    expect(key('F1')).toBe(KEY.F0 + 1);
    expect(key('Tab', { ...none, shift: true })).toBe(KEY.BTAB);
  });

  it('sends characters as typed, Ctrl+letter as a control code, nothing for Meta', () => {
    expect(key('f')).toBe(102);
    expect(key('F', { ...none, shift: true })).toBe(70);
    expect(key('7')).toBe(55);
    expect(key('a', { ...none, ctrl: true })).toBe(1);
    expect(key('a', { ...none, meta: true })).toBeNull();
    expect(key('Shift')).toBeNull();
  });

  it('gives every command a unique id, and a key unless it asks the engine', () => {
    const ids = DRL_COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(DRL_COMMANDS.filter((c) => !c.keys.length).map((c) => c.id)).toEqual([
      'heal',
      'heal-large',
      'phase',
      'quick-slots',
    ]);
  });
});

describe('reading the screen', () => {
  it('reads the HUD', () => {
    const hud = parseHud(grid(HUD));
    expect(hud).toMatchObject({
      name: 'Tester',
      armor: 'none',
      health: 100,
      healthText: '100%',
      level: 'Phobos Base Entry',
    });
    expect(hud?.weapon).toBe('pistol (2d4) [6/6] (40)');
    expect(parseHud(grid({}))).toBeNull();
  });

  it('reads health shown as current/maximum', () => {
    const hud = parseHud(grid({ ...HUD, 23: '  Health: 35/50   Exp:  1/0%    W: pistol' }));
    expect(hud?.health).toBe(70);
    expect(hud?.healthText).toBe('35/50');
  });

  it('finds a box over the map', () => {
    const menu = {
      ...HUD,
      7: '                         ──────────────────────────────',
      9: '                            Continue',
      17: '                         ──────────────────────────────',
    };
    expect(boxRect(grid(menu))).toEqual({ x: 25, y: 7, width: 30, height: 11 });
    expect(boxRect(grid(HUD))).toBeNull();
  });

  it('reads the prompt and the hint on the map’s first row, not the map', () => {
    /** A map row, and what DRL writes over it (yellow, or dark yellow), at columns. */
    const written = (map: string, ...labels: [number, string, number][]) => {
      const row = [...map.padEnd(80)];
      for (const [x, text] of labels) row.splice(x, text.length, ...text);
      const screen = grid({ ...HUD, 2: row.join('') });
      for (const [x, text, colour] of labels)
        for (let i = 0; i < text.length; i++) screen.cells[(160 + x + i) * 2 + 1] = colour;
      return screen;
    };
    expect(promptText(written(' ......T.....##....'))).toBe('');
    expect(promptText(written(' ........', [9, ' Hint : press <Space> to move! ', 11]))).toBe(
      'Hint : press <Space> to move!',
    );
    const target = written(
      '.'.repeat(80),
      [0, 'Choose fire target:', 11],
      [40, 'a former human (unhurt) | <', 11],
      [67, 'm', 15],
      [68, '>ore', 11],
    );
    expect(promptText(target)).toBe('Choose fire target: a former human (unhurt)');
    expect(screenText(withoutPrompt(target)).split('\n')[2]).toBe(
      ' '.repeat(19) + '.'.repeat(21) + ' '.repeat(32) + '.'.repeat(8),
    );
    expect(promptText(written('..!..', [3, ' imp (heavily wounded) 74% ', 3], [40, '!', 11]))).toBe(
      'imp (heavily wounded) 74%',
    );
    expect(promptText(written('', [40, ' out of vision ', 3]))).toBe('');
    // The words it stresses are white: they are part of what it says, letters on the map are not.
    const stressed = written(
      ' ..hh h',
      [8, ' Hint : use ', 11],
      [20, 'numpad', 15],
      [26, ' or ', 11],
      [30, 'left arrows', 15],
      [41, ' to go to the ', 11],
      [55, 'Settings', 15],
      [63, '! ', 11],
      [65, 'hh', 15],
    );
    expect(promptText(stressed)).toBe('Hint : use numpad or left arrows to go to the Settings!');
    expect(screenText(withoutPrompt(stressed)).split('\n')[2]?.replace(/ +/g, ' ')).toBe(' ..hh h hh');
  });

  it('finds the player and draws the line characters', () => {
    expect(playerCell(grid({ ...HUD, 11: ' ...@...' }))).toEqual({ x: 4, y: 11 });
    expect(glyph(ACS('q'))).toBe('─');
    expect(glyph(ACS('l'))).toBe('┌');
    expect(glyph(65)).toBe('A');
    expect(screenText(grid({ 0: '──' })).split('\n')[0]).toBe('──');
  });
});

const PLAYER: EnginePlayer = {
  name: 'Tester',
  hp: 50,
  hpMax: 50,
  level: 1,
  foes: 0,
  weapon: { name: 'pistol', info: 'pistol (2d4) [6/6]', ranged: true, ammo: 6, max: 6, cost: 1, stock: 40 },
  status: [],
  quick: [],
  medkits: [],
};
const playing = (top: EngineLayer | null, player: Partial<EnginePlayer> = {}): EngineState => ({
  session: 'playing',
  ...(top ? {} : { rest: true as const }),
  top,
  player: { ...PLAYER, ...player },
});
const layer = <T extends object>(rest: T) => ({ id: 1, ...rest }) as unknown as EngineLayer;
const commands = (state: EngineState) =>
  controlsFor(contextOf(state), state).actions.map((a) => (typeof a === 'string' ? a : a.command));
const lead = (state: EngineState) => controlsFor(contextOf(state), state).actions[0];

describe('what the game waits for, from the engine', () => {
  it('is the layer on top, or the map between turns', () => {
    expect(contextOf(null)).toBe('busy');
    expect(contextOf(playing(null))).toBe('map');
    expect(contextOf({ session: 'playing', top: null, player: PLAYER })).toBe('busy');
    expect(contextOf({ session: 'nextlevel', top: null })).toBe('busy');
    const contexts: [object, string][] = [
      [{ kind: 'main', mode: 'menu' }, 'title'],
      [{ kind: 'main', mode: 'text', text: 'Welcome' }, 'read'],
      [{ kind: 'main', mode: 'name' }, 'text'],
      [{ kind: 'main', mode: 'seed' }, 'text'],
      [{ kind: 'more' }, 'pager'],
      [{ kind: 'direction', text: 'Run' }, 'direction'],
      [{ kind: 'target', text: 'Fire' }, 'target'],
      [{ kind: 'look' }, 'look'],
      [{ kind: 'inventory', items: [] }, 'menu'],
      [{ kind: 'confirm', text: '?', yes: 'Yes', no: 'No' }, 'menu'],
      [{ kind: 'help', items: ['Controls'] }, 'menu'],
      [{ kind: 'help', title: 'Controls', lines: [] }, 'read'],
      [{ kind: 'messages', lines: [] }, 'read'],
      [{ kind: 'settings' }, 'menu'],
      [{ kind: 'loading' }, 'busy'],
      [{ kind: 'something new' }, 'menu'],
    ];
    for (const [top, context] of contexts) expect(contextOf(playing(layer(top)))).toBe(context);
  });
});

describe('the dock', () => {
  it('leads a quiet map with Run, and a fight with Fire', () => {
    expect(lead(playing(null))).toMatchObject({ command: 'run', emphasis: 'primary' });
    expect(lead(playing(null, { foes: 2 }))).toMatchObject({ command: 'fire', emphasis: 'primary' });
    expect(controlsFor('map', playing(null)).directionPad?.center).toBe('wait');
    // Fully loaded: no Reload.
    expect(commands(playing(null))).not.toContain('reload');
  });

  it('leads a fight with an empty weapon with Reload, or the other weapon', () => {
    const empty = { ...PLAYER.weapon!, ammo: 0 };
    const shotgun = { name: 'shotgun', info: 'shotgun', ranged: true as const, ammo: 1, max: 1, cost: 1 };
    expect(lead(playing(null, { foes: 1, weapon: { ...empty, reload: true } }))).toMatchObject({
      command: 'reload',
    });
    expect(lead(playing(null, { foes: 1, weapon: { ...empty, stock: 0 }, prepared: shotgun }))).toMatchObject(
      {
        command: 'swap',
        label: 'Swap to shotgun',
      },
    );
    expect(commands(playing(null, { foes: 1, weapon: empty }))).not.toContain('fire');
  });

  it('puts healing first at low health, and one lead only', () => {
    const state = playing(null, {
      hp: 12,
      foes: 1,
      medkits: [
        { id: 'smed', name: 'small med-pack', count: 2 },
        { id: 'lmed', name: 'large med-pack', count: 1 },
      ],
    });
    expect(lead(state)).toMatchObject({ command: 'heal', label: 'Use small med-pack', emphasis: 'primary' });
    const leads = controlsFor('map', state).actions.filter((a) => typeof a !== 'string' && a.emphasis);
    expect(leads).toHaveLength(1);
    // Nothing to heal with: the fight.
    expect(lead(playing(null, { hp: 12, foes: 1 }))).toMatchObject({ command: 'fire' });
  });

  it('tells med-packs from phase devices, which DRL lists with them', () => {
    const smed = { id: 'smed', name: 'small med-pack', count: 1 };
    const phase = { id: 'phase', name: 'phase device', count: 1 };
    const homing = { id: 'hphase', name: 'homing phase device', count: 1 };
    // Half the health gone in a fight: Fire leads, healing and a way out follow.
    const hurt = playing(null, { hp: 24, foes: 2, medkits: [smed, phase, homing] });
    expect(commands(hurt).slice(0, 3)).toEqual(['fire', 'heal', 'phase']);
    expect(controlsFor('map', hurt).actions[2]).toMatchObject({ label: 'Homing phase' });
    // One med-pack: no larger one, whatever else is carried.
    expect(controlsFor('map', hurt).actions[1]).toMatchObject({ alternates: ['phase', 'inventory'] });
    // A phase device alone heals nobody.
    const dying = playing(null, { hp: 5, foes: 2, medkits: [phase] });
    expect(commands(dying)).not.toContain('heal');
    expect(controlsFor('map', dying).actions[1]).toMatchObject({ command: 'phase', label: 'Phase away' });
    // Nobody about, or in good health: neither.
    expect(commands(playing(null, { hp: 24, medkits: [smed, phase] }))).not.toContain('phase');
    expect(commands(playing(null, { foes: 1, medkits: [smed, phase] }))).not.toContain('phase');
  });

  it('gets away from a ticking bomb', () => {
    const homing = { id: 'hphase', name: 'homing phase device', count: 1 };
    expect(lead(playing(null, { nuke: 80, foes: 1, stairs: true }))).toMatchObject({ label: 'Go down' });
    expect(lead(playing(null, { nuke: 80, medkits: [homing] }))).toMatchObject({ command: 'phase' });
    expect(lead(playing(null, { nuke: 80 }))).toMatchObject({ command: 'run' });
  });

  it('offers what is under and next to the player', () => {
    expect(lead(playing(null, { stairs: true }))).toMatchObject({ command: 'action', label: 'Go down' });
    expect(lead(playing(null, { closed: 1 }))).toMatchObject({ command: 'action', label: 'Open' });
    expect(lead(playing(null, { open: 1 }))).toMatchObject({ command: 'action', label: 'Close' });
    expect(
      lead(playing(null, { floor: { name: 'shotgun (8d3) [1/1]', take: true, wear: true } })),
    ).toMatchObject({ command: 'pickup', label: 'Pick up shotgun', alternates: ['alt-pickup'] });
    expect(lead(playing(null, { floor: { name: 'lever', lever: true } }))).toMatchObject({
      command: 'action',
      label: 'Use lever',
    });
  });

  it('shows the quick slots, the alternative fire and the skill only when there are any', () => {
    expect(commands(playing(null))).not.toContain('quick-slots');
    expect(commands(playing(null, { quick: [{ slot: 1, name: 'shotgun', count: 1 }] }))).toContain(
      'quick-slots',
    );
    const chaingun = { ...PLAYER.weapon!, altfire: 'chain fire' };
    expect(controlsFor('map', playing(null, { foes: 1, weapon: chaingun })).actions[1]).toMatchObject({
      command: 'alt-fire',
      label: 'Chain fire',
    });
    const alternates = (player: Partial<EnginePlayer>) => {
      const run = controlsFor('map', playing(null, player)).actions[0]!;
      return typeof run === 'string' ? [] : run.alternates;
    };
    expect(alternates({ skill: true })).toContain('active');
    expect(alternates({ skill: true, status: [{ label: 'tir', name: 'Tired', color: 8 }] })).not.toContain(
      'active',
    );
    // In a fight it has a button of its own.
    expect(commands(playing(null, { skill: true, foes: 1 }))[1]).toBe('active');
    expect(
      commands(playing(null, { skill: true, foes: 1, status: [{ label: 'tir', name: 'Tired', color: 8 }] })),
    ).not.toContain('active');
  });

  it('never covers the map with more than seven buttons, More among them', () => {
    const everything = playing(null, {
      hp: 5,
      foes: 3,
      stairs: true,
      closed: 1,
      floor: { name: 'shotgun', take: true },
      weapon: { ...PLAYER.weapon!, ammo: 2, reload: true, altfire: 'burst' },
      prepared: { name: 'knife', info: 'knife', melee: true },
      quick: [{ slot: 1, name: 'knife', count: 1 }],
      medkits: [{ id: 'smed', name: 'small med-pack', count: 1 }],
    });
    expect(commands(everything)).toHaveLength(7);
    expect(commands(everything).at(-1)).toBe('shell:palette');
    // The way to the items stays among them.
    expect(commands(everything).some((id) => id === 'inventory' || id === 'quick-slots')).toBe(true);
  });

  it('tells looking from targeting', () => {
    const target = playing(layer({ kind: 'target', text: 'Fire pistol' }));
    const look = playing(layer({ kind: 'look' }));
    expect(commands(target)).toEqual(['ok', 'next-target', 'more', 'escape']);
    expect(commands(look)).toEqual(['escape', 'more', 'more-self']);
  });

  it('answers menus, texts, prompts and typing', () => {
    const menu = playing(layer({ kind: 'settings' }));
    expect(lead(menu)).toMatchObject({ command: 'ok', label: 'Select' });
    // The pad moves through choices (and panels), Select in its centre.
    expect(controlsFor('menu', menu).directionPad).toMatchObject({ n: 'move-n', e: 'move-e', center: 'ok' });
    expect(controlsFor('pager').actions[0]).toMatchObject({ command: 'ok', wide: true });
    expect(controlsFor('text').actions[0]).toMatchObject({ command: 'ok', label: 'Done' });
    expect(controlsFor('read', playing(layer({ kind: 'plot', text: '' }))).actions[0]).toMatchObject({
      label: 'Continue',
      wide: true,
    });
    expect(commands(playing(layer({ kind: 'messages', lines: [] })))).toEqual([
      'escape',
      'page-down',
      'page-up',
    ]);
  });

  it('has no way out of the choice of a gained trait, and names what the inventory does', () => {
    const trait = playing(layer({ kind: 'traits', choose: true, items: [] }));
    expect(controlsFor('menu', trait).actions).toEqual([
      { command: 'ok', label: 'Choose', emphasis: 'primary' },
    ]);
    const inventory = playing(layer({ kind: 'inventory', mode: 'all', items: [] }));
    expect(controlsFor('menu', inventory).actions).toEqual([
      { command: 'ok', label: 'Use', emphasis: 'primary' },
      { command: 'backspace', label: 'Drop' },
      { command: 'more', label: 'Info' },
      { command: 'escape', label: 'Back' },
    ]);
  });
});

describe('imported files', () => {
  it('go where desktop DRL keeps them', () => {
    expect(importPath('save')).toBe('user/drl/save');
    expect(importPath('score.wad')).toBe('user/drl/score.wad');
    expect(importPath('user/drl/mortem/x.txt')).toBe('user/drl/mortem/x.txt');
    expect(importPath('settings.lua')).toBe('settings.lua');
    expect(importPath('runtime.log')).toBeNull();
    expect(importPath('../etc/passwd')).toBeNull();
    expect(importPath('other/file')).toBeNull();
  });
});
