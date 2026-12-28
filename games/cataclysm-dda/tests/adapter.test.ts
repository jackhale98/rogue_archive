// SPDX-License-Identifier: CC-BY-SA-3.0
import { describe, expect, it } from 'vitest';
import { SHELL_COMMAND } from '@rogue-archive/game-api';
import {
  CDDA_COMMANDS,
  MENU_PAD,
  PAD,
  PALETTE,
  controlsFor,
  findCommand,
  strokeFor,
  strokeForBinding,
} from '../adapter/input.ts';
import { TimePassing, detectContext, parseState, type CddaState } from '../adapter/state.ts';
import { stripTags } from '../adapter/index.ts';
import { IGNORE_REPORT } from '../adapter/ui.ts';

const base: CddaState = {
  context: '',
  contexts: [],
  registers: [],
  waiting: false,
  rawWait: false,
  waits: 0,
  inGame: false,
  mainMenu: false,
  termX: 80,
  termY: 24,
  cellW: 8,
  cellH: 16,
  imgui: [],
};
const state = (over: Partial<CddaState>): CddaState => ({ ...base, ...over });

describe('Cataclysm: DDA key strokes', () => {
  it('sends letters with the legacy keyCode and the character', () => {
    expect(strokeFor('a')).toMatchObject({ keyCode: 65, charCode: 97, shift: false });
    expect(strokeFor('E')).toMatchObject({ keyCode: 69, charCode: 69, shift: true });
  });

  it('marks shifted punctuation and digits as shifted', () => {
    expect(strokeFor('&')).toMatchObject({ keyCode: 55, charCode: 38, shift: true });
    expect(strokeFor('>')).toMatchObject({ keyCode: 190, charCode: 62, shift: true });
    expect(strokeFor(';')).toMatchObject({ keyCode: 186, charCode: 59, shift: false });
  });

  it('names keys as keybindings.json does', () => {
    expect(strokeForBinding('RETURN')).toMatchObject({ key: 'Enter', keyCode: 13 });
    expect(strokeForBinding('ESC')).toMatchObject({ key: 'Escape', keyCode: 27, charCode: 0 });
    expect(strokeForBinding('BACKTAB')).toMatchObject({ key: 'Tab', shift: true });
    expect(strokeForBinding('KEYPAD_8')).toMatchObject({ code: 'Numpad8', keyCode: 104 });
    expect(strokeForBinding('KEYPAD_DIVIDE')).toMatchObject({ code: 'NumpadDivide', keyCode: 111 });
    expect(strokeForBinding('F3')).toMatchObject({ keyCode: 114, charCode: 0 });
    expect(strokeForBinding('CTRL+U')).toMatchObject({ key: 'u', ctrl: true, charCode: 0 });
    expect(strokeForBinding('a', ['ctrl'])).toMatchObject({ ctrl: true, charCode: 0 });
    expect(strokeForBinding('NOT_A_KEY')).toBeNull();
  });

  it('names the key, as a keyboard would', () => {
    expect(strokeFor('a')).toMatchObject({ code: 'KeyA' });
    expect(strokeFor('&')).toMatchObject({ code: 'Digit7' });
    expect(strokeFor(' ')).toMatchObject({ code: 'Space' });
    expect(strokeFor('Escape')).toMatchObject({ code: 'Escape' });
    expect(strokeFor('a', 'KeyQ')).toMatchObject({ code: 'KeyQ' });
  });

  it('types any character as text', () => {
    expect(strokeFor('é')).toMatchObject({ keyCode: 0, charCode: 0xe9 });
  });
});

describe('Cataclysm: DDA commands', () => {
  it('have unique ids and one key each', () => {
    const ids = CDDA_COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const command of CDDA_COMMANDS) expect(command.keys).toHaveLength(1);
  });

  it('show the original key', () => {
    expect(findCommand('inventory')?.shortcut).toBe('i');
    expect(findCommand('action_menu')?.shortcut).toBe('Enter');
    expect(findCommand('craft')?.shortcut).toBe('&');
  });

  it('pad sends the vi keys, waiting in the centre', () => {
    expect(findCommand(PAD.n)?.keys[0]?.key).toBe('k');
    expect(findCommand(PAD.se)?.keys[0]?.key).toBe('n');
    expect(findCommand(PAD.center!)?.keys[0]?.key).toBe('.');
    expect(PALETTE).not.toContain('UP');
    expect(PALETTE).toContain('craft');
  });
});

describe('Cataclysm: DDA contexts', () => {
  it('tells the map from a direction prompt', () => {
    const map = state({
      inGame: true,
      waiting: true,
      context: 'DEFAULTMODE',
      registers: ['inventory', 'look'],
    });
    expect(detectContext(map)).toBe('map');
    expect(detectContext({ ...map, registers: ['QUIT', 'CONFIRM'] })).toBe('direction');
  });

  it('knows the title, menus, typing, loading and busy', () => {
    expect(detectContext(null)).toBe('loading');
    expect(detectContext(base)).toBe('loading');
    expect(detectContext(state({ mainMenu: true, waiting: true, context: 'MAIN_MENU' }))).toBe('title');
    expect(detectContext(state({ inGame: true, waiting: true, context: 'INVENTORY' }))).toBe('menu');
    expect(detectContext(state({ inGame: true, waiting: true, context: 'STRING_INPUT' }))).toBe('text');
    expect(detectContext(state({ inGame: true }))).toBe('busy');
  });

  it('knows from the game’s own note that time passes', () => {
    const map = state({
      inGame: true,
      waiting: true,
      context: 'DEFAULTMODE',
      registers: ['inventory', 'look'],
      wait: { text: 'waiting…', stops: true },
    });
    // The game looks for a key as if it waited on the map; a question it asks is still a question.
    expect(detectContext(map)).toBe('busy');
    expect(detectContext({ ...map, registers: ['QUIT', 'CONFIRM'] })).toBe('direction');
    expect(detectContext({ ...map, context: 'YESNO' })).toBe('menu');
  });

  it('tells turns that pass by themselves from the player’s own', () => {
    const passing = new TimePassing();
    // Waiting: turn after turn without the player.
    expect([1, 2, 3, 4, 5].map((turn) => passing.look(turn, turn * 100))).toEqual([
      false,
      false,
      false,
      true,
      true,
    ]);
    // Between two turns, for as long as one can take; then the game waits for the player.
    expect(passing.look(5, 900)).toBe(true);
    expect(passing.look(5, 1100)).toBe(false);
    // Walking: a turn for each step.
    for (let turn = 6; turn < 20; turn++) {
      passing.acted();
      expect(passing.look(turn, 1000 + turn * 100)).toBe(false);
    }
  });

  it('parses the snapshot', () => {
    expect(parseState('{"context":"UILIST"}')?.context).toBe('UILIST');
    expect(parseState('not json')).toBeNull();
  });

  it('the map: the pad and the usual commands, what suits the moment after them', () => {
    const map = controlsFor('map');
    expect(map.directionPad).toEqual(PAD);
    const commands = (layout: ReturnType<typeof controlsFor>) =>
      layout.actions.map((action) => (typeof action === 'string' ? action : action.command));
    expect(commands(map)).toEqual(['inventory', 'look', 'action_menu', SHELL_COMMAND.palette]);
    expect(controlsFor('direction').directionPad).toEqual(PAD);
    // Something that takes a while can be stopped; loading has nothing to press.
    expect(commands(controlsFor('busy'))).toEqual(['pause']);
    // Asleep, the game looks at no key.
    expect(commands(controlsFor('busy', '', null, false, false))).toEqual([]);
    expect(commands(controlsFor('loading'))).toEqual([]);
    const now = controlsFor('map', 'DEFAULTMODE', {
      context: 'DEFAULTMODE',
      now: [
        { id: 'pickup', name: 'Pickup nearby item(s)' },
        { id: 'examine', name: 'Examine nearby terrain' },
        { id: 'toggle_x', name: 'Toggle x-ray vision' },
        { id: 'eat', name: 'Consume item menu' },
      ],
    });
    expect(now.actions.slice(4)).toEqual([
      { command: 'do:pickup', label: 'Pick up', emphasis: 'primary' },
      { command: 'do:examine', label: 'Examine', emphasis: 'primary' },
      { command: 'do:toggle_x', label: 'X-ray vision', emphasis: 'primary' },
    ]);
  });

  it('the middle of the pad: OK where the game asks for one, else waiting', () => {
    const pad = (ids: string[]) =>
      controlsFor('menu', 'LOOK', { context: 'LOOK', actions: ids.map((id) => ({ id })) }).directionPad;
    expect(pad(['LEFTUP', 'CONFIRM'])).toEqual({ ...PAD, center: 'CONFIRM' });
    expect(pad(['LEFTUP', 'CONFIRM', 'pause'])).toEqual(PAD);
  });

  it('the main menu: its own tabs, the saved game first in reach', () => {
    const load = { i: 2000, label: 'Load', resume: true, items: [{ i: 2001, label: 'East Haven' }] };
    const start = { i: 1000, label: 'New Game', items: [{ i: 1000, label: 'Custom Character' }] };
    const help = { i: 6000, label: 'Help' };
    const title = (tabs: (typeof load | typeof start | typeof help)[]) =>
      controlsFor('title', 'MAIN_MENU', { context: 'MAIN_MENU', screen: { id: 0, kind: 'title', tabs } });
    const primary = { emphasis: 'primary', wide: true };
    expect(title([start, load, help]).actions).toEqual([
      { command: 'tab:1000', label: 'New Game' },
      { command: 'choose:6000', label: 'Help' },
      { command: 'choose:2001', label: 'Load', ...primary },
    ]);
    // More than one world: a list of them.
    const two = { ...load, items: [...load.items, { i: 2002, label: 'Dover' }] };
    expect(title([start, two]).actions.at(-1)).toMatchObject({ command: 'tab:2000' });
    // No saved game yet.
    expect(title([start, help]).actions.at(-1)).toEqual({
      command: 'tab:1000',
      label: 'New Game',
      ...primary,
    });
  });

  it('menus by touch: yes/no, creation tabs, arrows', () => {
    const commands = (layout: ReturnType<typeof controlsFor>) =>
      layout.actions.map((action) => (typeof action === 'string' ? action : action.command));
    // Menus move with the arrow keys, not the vi letters (entry hotkeys there).
    expect(findCommand(MENU_PAD.n)!.keys[0]!.key).toBe('ArrowUp');
    expect(commands(controlsFor('menu', 'UILIST'))).toEqual(['QUIT', 'CONFIRM']);
    // "Press any key".
    expect(detectContext(state({ waiting: true, rawWait: true }))).toBe('key');
    // (Space, not Enter: the game's error report takes no other key to go on.)
    expect(commands(controlsFor('key'))).toEqual(['ra:continue']);
    expect(findCommand('ra:continue')!.keys[0]).toMatchObject({ key: ' ', charCode: 32 });
    expect(commands(controlsFor('key', '', null, true))).toEqual(['ra:ignore-report', 'ra:continue']);
    expect(findCommand(IGNORE_REPORT)!.keys[0]!.key).toBe('i');
    // Yes/no: a capital Y (FORCE_CAPITAL_YN is on by default).
    expect(commands(controlsFor('menu', 'YESNO'))).toEqual(['ra:no', 'ra:yes']);
    expect(findCommand('ra:yes')!.keys[0]!.key).toBe('Y');
    expect(commands(controlsFor('menu', 'NEW_CHAR_STATS')).slice(0, 2)).toEqual([
      'do:PREV_TAB',
      'do:NEXT_TAB',
    ]);
    expect(commands(controlsFor('menu', 'NEW_CHAR_DESCRIPTION')).at(-1)).toBe('do:NEXT_TAB');
    // The helpers stay out of the command list (held to upstream's bindings).
    expect(CDDA_COMMANDS.some((command) => command.id.startsWith('ra:'))).toBe(false);
  });
});

describe('Cataclysm: DDA messages', () => {
  it('drop colour tags', () => {
    expect(stripTags('You hear a <color_red>loud</color> noise. <good>Yes</good>')).toBe(
      'You hear a loud noise. Yes',
    );
  });
});
