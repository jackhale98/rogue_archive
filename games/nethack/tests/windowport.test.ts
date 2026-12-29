import { describe, expect, it } from 'vitest';
import type { TouchAction } from '@rogue-archive/game-api';
import {
  DIR,
  FIGHT,
  FIRE,
  KEY,
  NETHACK_COMMANDS,
  TEXT,
  controlsFor,
  dynamicKeys,
  endOfGame,
  keyToNetHack,
  KICK,
  mapLeads,
  promptChoices,
} from '../adapter/input.ts';
import { TROUBLE, directionTo, heroCell, parseState, type NetHackState } from '../adapter/state.ts';
import {
  WindowPort,
  promptContext,
  type NhFrame,
  type NhInput,
  type NhModule,
} from '../adapter/windowport.ts';

const COMMANDS = [
  ['pray', 'pray to the gods for help', '#pray'],
  ['kick', 'kick something', '^D'],
  ['wizwish', 'wish for something', '#wizwish'],
];

/**
 * A stand-in for the WebAssembly module: a byte heap for the pointers the
 * window port reads and writes, and the glue functions it calls.
 */
function fakeModule() {
  const heap = new DataView(new ArrayBuffer(1 << 16));
  let top = 1024;
  const strings = new Map<number, string>();
  const menus = new Map<number, number[]>();
  const stacks = new Map<number, number>();
  const numbers: number[] = [];
  const force: number[] = [];
  const text = (value: string | undefined) => {
    if (value === undefined) return 0;
    const ptr = malloc(8);
    strings.set(ptr, value);
    return ptr;
  };
  const selected: { window: number; indices: number[]; counts: number[] }[] = [];
  const malloc = (size: number) => {
    const ptr = top;
    top += Math.max(8, size + ((8 - (size % 8)) % 8));
    return ptr;
  };
  const glyphs = new Map<number, { ch: number; color: number; tile: number; flags: number }>();
  const mod: NhModule = {
    UTF8ToString: (ptr) => strings.get(ptr) ?? '',
    stringToUTF8: (text, ptr) => {
      strings.set(ptr, text);
    },
    getValue: (ptr, type) => (type === 'i16' ? heap.getInt16(ptr, true) : heap.getInt32(ptr, true)),
    setValue: (ptr, value, type) =>
      type === 'i16' ? heap.setInt16(ptr, value, true) : heap.setInt32(ptr, value, true),
    _malloc: malloc,
    _ra_free: () => undefined,
    _ra_gi_char: (info) => glyphs.get(info)?.ch ?? 32,
    _ra_gi_color: (info) => glyphs.get(info)?.color ?? 8,
    _ra_gi_tile: (info) => glyphs.get(info)?.tile ?? -1,
    _ra_gi_flags: (info) => glyphs.get(info)?.flags ?? 0,
    _ra_gi_glyph: (info) => (glyphs.has(info) ? 1 : -1),
    _ra_menu_start: (window) => void menus.set(window, []),
    _ra_menu_keep: (window, value) => {
      const list = menus.get(window) ?? [];
      list.push(value);
      menus.set(window, list);
      return list.length - 1;
    },
    _ra_menu_selectable: (window, index) => ((menus.get(window)?.[index] ?? 0) !== 0 ? 1 : 0),
    _ra_menu_select: (window, out, indices, counts, n) => {
      const read = (base: number) => Array.from({ length: n }, (_, i) => heap.getInt32(base + i * 4, true));
      selected.push({ window, indices: read(indices), counts: read(counts) });
      heap.setInt32(out, 4242, true);
      return n;
    },
    _ra_menu_quan: (window, index) => stacks.get(menus.get(window)?.[index] ?? 0) ?? 1,
    _ra_letter_quan: () => 1,
    _ra_ext_cmd_index: (ptr) => {
      const index = COMMANDS.findIndex(([name]) => name === strings.get(ptr));
      return index < 0 ? -1 : index + 5;
    },
    _ra_ext_cmd_text: (index) => text(COMMANDS[index]?.[0]),
    _ra_ext_cmd_desc: (index) => text(COMMANDS[index]?.[1]),
    _ra_ext_cmd_key: (index) => text(COMMANDS[index]?.[2]),
    _ra_ext_cmd_offered: (index) => (COMMANDS[index]?.[0] === 'wizwish' ? 0 : 1),
    _ra_set_yn_number: (count) => void numbers.push(count),
    _ra_set_force_invmenu: (on) => void force.push(on),
    _ra_checkpoint: () => 1,
    _ra_conditions: (mask, out) => void strings.set(out, mask & 2 ? ' Blind' : ''),
    _ra_file_text: () => 0,
    _ra_set_plname: () => undefined,
    _ra_state: () => 512,
    _ra_state_fields: () => 10,
  };
  return { mod, heap, strings, selected, glyphs, malloc, stacks, numbers, force };
}

/** A window port whose player presses the given keys (or gives the given answers) in turn. */
function setup(keys: (number | string | NhInput)[] = []) {
  const fake = fakeModule();
  const frames: NhFrame[] = [];
  const messages: string[] = [];
  const queue: NhInput[] = keys.map((key) =>
    typeof key === 'object' ? key : { key: typeof key === 'string' ? key.charCodeAt(0) : key },
  );
  const port = new WindowPort({
    nextInput: () => {
      const next = queue.shift();
      return next ? Promise.resolve(next) : new Promise<NhInput>(() => undefined);
    },
    frame: (frame) => frames.push({ ...frame, cells: frame.cells.slice() }),
    message: (text) => messages.push(text),
    delay: () => Promise.resolve(),
  });
  port.attach(fake.mod);
  const row = (y: number) => {
    const frame = frames.at(-1)!;
    let text = '';
    for (let x = 0; x < 80; x++) text += String.fromCharCode(frame.cells[(y * 80 + x) * 2]!);
    return text.trimEnd();
  };
  return { port, fake, frames, messages, row };
}

describe('NetHack window port', () => {
  it('draws the map, the message line and tty’s two status lines', async () => {
    const { port, fake, messages, row } = setup();
    const map = (await port.call('shim_create_nhwindow', 3)) as number;
    const msg = (await port.call('shim_create_nhwindow', 1)) as number;
    fake.glyphs.set(900, { ch: 64, color: 15, tile: 330, flags: 0 });
    fake.glyphs.set(904, { ch: 100, color: 7, tile: 12, flags: 0x10 });
    await port.call('shim_print_glyph', map, 10, 5, 900, 0);
    await port.call('shim_print_glyph', map, 11, 5, 904, 0);
    await port.call('shim_putstr', msg, 0, 'Hello, welcome to NetHack!');
    const text = (field: number, value: string) => {
      const ptr = fake.malloc(32);
      fake.strings.set(ptr, value);
      return port.call('shim_status_update', field, ptr, 0, 0, 8, 0);
    };
    await text(0, 'Tester the Stripling');
    await text(1, '18/02');
    await text(20, 'Dlvl:1');
    await text(10, '$:0');
    await text(18, '12');
    await text(19, '14');
    const mask = fake.malloc(4);
    fake.heap.setInt32(mask, 2, true);
    await port.call('shim_status_update', 22, mask, 0, 0, 8, 0);
    await port.call('shim_status_update', -1, 0, 0, 0, 8, 0);
    expect(row(0)).toBe('Hello, welcome to NetHack!');
    expect(row(6).slice(9, 11)).toBe('@d');
    expect(row(22)).toBe('Tester the Stripling St:18/02');
    expect(row(23)).toBe('Dlvl:1 $:0 HP:12(14) Blind');
    expect(messages).toEqual(['Hello, welcome to NetHack!']);
    expect(port.statusLines()[1]).toContain('HP:12(14)');
  });

  it('answers yn_function as tty: Esc gives q or n, Enter the default, other keys wait', async () => {
    expect(await setup([27]).port.call('shim_yn_function', 'Really quit?', 'ynq', 110)).toBe(113);
    expect(await setup([27]).port.call('shim_yn_function', 'Really save?', 'yn', 110)).toBe(110);
    expect(await setup([13]).port.call('shim_yn_function', 'Really save?', 'yn', 110)).toBe(110);
    expect(await setup(['x', 'Y']).port.call('shim_yn_function', 'Really save?', 'yn', 110)).toBe(121);
    // No choices (an item or a direction prompt): any key is the answer.
    expect(
      await setup(['f']).port.call('shim_yn_function', 'What do you want to eat? [f or ?*]', '', 0),
    ).toBe(102);
  });

  it('runs a menu with tty’s keys and returns the chosen identifiers', async () => {
    const { port, fake, frames } = setup(['b']);
    const w = (await port.call('shim_create_nhwindow', 4)) as number;
    await port.call('shim_start_menu', w, 0);
    await port.call('shim_add_menu', w, 0, 0, 0, 0, 0, 0, 'Weapons', 0);
    await port.call('shim_add_menu', w, 0, 11, 0, 0, 0, 0, 'a spear', 0);
    await port.call('shim_add_menu', w, 0, 22, 0, 0, 0, 0, 'a dagger', 0);
    await port.call('shim_end_menu', w, 'Wield what?');
    const out = fake.malloc(4);
    expect(await port.call('shim_select_menu', w, 1, out)).toBe(1);
    expect(fake.selected).toEqual([{ window: w, indices: [2], counts: [-1] }]);
    expect(fake.heap.getInt32(out, true)).toBe(4242);
    // While waiting, the menu was on screen as tty draws it, with letters assigned.
    const menuFrame = frames.find((frame) => frame.context === 'menu')!;
    expect(menuFrame.menu?.items.map((item) => [String.fromCharCode(item.key || 32), item.text])).toEqual([
      [' ', 'Weapons'],
      ['a', 'a spear'],
      ['b', 'a dagger'],
    ]);
    expect(menuFrame.overlay).toMatchObject({ y: 0 });
  });

  it('selects several items with counts and accepts with Enter; Esc cancels', async () => {
    const { port, fake } = setup(['a', '3', 'b', 13]);
    const w = (await port.call('shim_create_nhwindow', 4)) as number;
    await port.call('shim_start_menu', w, 0);
    await port.call('shim_add_menu', w, 0, 1, 0, 0, 0, 0, 'gold', 0);
    await port.call('shim_add_menu', w, 0, 2, 0, 0, 0, 0, 'arrows', 0);
    const out = fake.malloc(4);
    expect(await port.call('shim_select_menu', w, 2, out)).toBe(2);
    expect(fake.selected[0]).toEqual({ window: w, indices: [0, 1], counts: [-1, 3] });
    const cancel = setup([27]);
    const w2 = (await cancel.port.call('shim_create_nhwindow', 4)) as number;
    await cancel.port.call('shim_start_menu', w2, 0);
    await cancel.port.call('shim_add_menu', w2, 0, 1, 0, 0, 0, 0, 'gold', 0);
    expect(await cancel.port.call('shim_select_menu', w2, 2, cancel.fake.malloc(4))).toBe(-1);
  });

  it('reads lines for getlin and extended commands; Esc gives "\\033"', async () => {
    const { port, fake } = setup(['E', 'l', 'b', 8, 'r', 'e', 'b', 'e', 13]);
    const buffer = fake.malloc(256);
    await port.call('shim_getlin', 'What do you want to name it?', buffer);
    expect(fake.strings.get(buffer)).toBe('Elrebe');
    const esc = setup([27]);
    const b2 = esc.fake.malloc(256);
    await esc.port.call('shim_getlin', 'Name?', b2);
    expect(esc.fake.strings.get(b2)).toBe('\u001b');
    expect(await setup(['p', 'r', 'a', 'y', 13]).port.call('shim_get_ext_cmd')).toBe(5);
    // The start of a name is enough when only one begins so.
    expect(await setup(['k', 'i', 13]).port.call('shim_get_ext_cmd')).toBe(6);
    expect(await setup([27]).port.call('shim_get_ext_cmd')).toBe(-1);
  });

  it('takes a dialog’s answers: a menu line by its place, marks, counts, a line; stale ones are dropped', async () => {
    const answer = (extra: object, dialog = 1): NhInput => ({ answer: { dialog, ...extra } });
    const menu = async (how: number, answers: NhInput[]) => {
      const made = setup(answers);
      const { port, fake } = made;
      fake.stacks.set(3, 12);
      const w = (await port.call('shim_create_nhwindow', 4)) as number;
      await port.call('shim_start_menu', w, 0);
      await port.call('shim_add_menu', w, 0, 0, 0, 0, 7, 0, 'Weapons', 0);
      await port.call('shim_add_menu', w, 0, 1, 0, 0, 0, 0, 'a spear', 0);
      await port.call('shim_add_menu', w, 0, 2, 0, 0, 0, 0, 'every item', 2);
      await port.call('shim_add_menu', w, 0, 3, 0, 0, 0, 0, '12 arrows', 0);
      await port.call('shim_end_menu', w, 'Drop what?');
      return { ...made, result: await port.call('shim_select_menu', w, how, fake.malloc(4)) };
    };
    const one = await menu(1, [answer({ item: 1 }, 9), answer({ item: 0 }), answer({ item: 3 })]);
    expect(one.fake.selected[0]).toMatchObject({ indices: [3], counts: [-1] });
    expect(one.frames.find((frame) => frame.list)?.list).toMatchObject({
      title: 'Drop what?',
      items: [{ title: true, text: 'Weapons' }, { index: 1 }, { index: 2 }, { max: 12 }],
    });
    // Everything but the line that is not part of "all", then five of the arrows.
    const many = await menu(2, [answer({ mark: 'all' }), answer({ item: 3, count: 5 }), answer({ key: 13 })]);
    expect(many.fake.selected[0]).toMatchObject({ indices: [1, 3], counts: [-1, 5] });
    const none = await menu(2, [answer({ mark: 'all' }), answer({ mark: 'none' }), answer({ key: 13 })]);
    expect(none.result).toBe(0);

    const line = setup([answer({ line: 'Fang' })]);
    const buffer = line.fake.malloc(256);
    await line.port.call('shim_getlin', 'Name it?', buffer);
    expect(line.fake.strings.get(buffer)).toBe('Fang');
    expect(await setup([answer({ line: 'kick' })]).port.call('shim_get_ext_cmd')).toBe(6);
    // A count at a question that takes one ('#' in its answers), typed or from the dialog.
    const typed = setup(['1', '2', 13]);
    expect(await typed.port.call('shim_yn_function', 'Pick up 20 arrows?', 'yn#aq', 121)).toBe(35);
    expect(typed.fake.numbers).toEqual([12]);
  });

  it('keeps every message of the turn past a --More--, without the answered questions', async () => {
    const { port, frames, row } = setup([32, 'y']);
    const msg = (await port.call('shim_create_nhwindow', 1)) as number;
    const map = (await port.call('shim_create_nhwindow', 3)) as number;
    await port.call('shim_putstr', msg, 0, 'The newt bites!');
    await port.call('shim_display_nhwindow', msg, true);
    await port.call('shim_putstr', msg, 0, 'You kill the newt!');
    await port.call('shim_yn_function', 'Eat it?', 'yn', 110);
    await port.call('shim_display_nhwindow', map, false);
    expect(frames.at(-1)?.messages).toEqual(['The newt bites!', 'You kill the newt!']);
    expect(frames.find((frame) => frame.context === 'yn')).toMatchObject({
      prompt: 'Eat it? [yn] (n)',
      ask: { query: 'Eat it?', choices: 'yn', default: 'n' },
    });
    // tty's message line shows the question with its answer.
    expect(row(0)).toBe('Eat it? y');
  });

  it('stops at a map shown to be looked at', async () => {
    const { port, frames } = setup([32]);
    const map = (await port.call('shim_create_nhwindow', 3)) as number;
    await port.call('shim_display_nhwindow', map, true);
    expect(frames.find((frame) => frame.waiting)).toMatchObject({ context: 'more', hold: true });
  });

  it('opens the item lists directly only while the dialogs are on (force_invmenu)', async () => {
    const { port, fake } = setup();
    await port.call('shim_init_nhwindows');
    expect(fake.force).toEqual([]);
    port.setItemMenus(true);
    port.setItemMenus(true);
    port.setItemMenus(false);
    expect(fake.force).toEqual([1, 0]);
  });

  it('returns map clicks from nh_poskey with the cell in NetHack’s coordinates', async () => {
    const fake = fakeModule();
    const port = new WindowPort({
      nextInput: () => Promise.resolve({ click: { x: 12, y: 6, button: 1 } }),
      frame: () => undefined,
      message: () => undefined,
      delay: () => Promise.resolve(),
    });
    port.attach(fake.mod);
    const [x, y, mod] = [fake.malloc(2), fake.malloc(2), fake.malloc(4)];
    expect(await port.call('shim_nh_poskey', x, y, mod)).toBe(0);
    expect([fake.heap.getInt16(x, true), fake.heap.getInt16(y, true), fake.heap.getInt32(mod, true)]).toEqual(
      [13, 5, 1],
    );
  });

  it('chooses NetHack’s own role selection and safe string returns', async () => {
    const { port } = setup();
    expect(await port.call('shim_player_selection_or_tty')).toBe(true);
    expect(await port.call('shim_getmsghistory', true)).toBe('');
  });
});

describe('NetHack prompts, keys and docks', () => {
  it('tells item, direction and answer prompts apart', () => {
    expect(promptContext('What do you want to eat? [fg or ?*]', '')).toBe('item');
    expect(promptContext('In what direction?', '')).toBe('direction');
    expect(
      promptContext("Shall I pick character's race, role, gender and alignment for you? [ynaq]", ''),
    ).toBe('yn');
    expect(promptContext('Really save?', 'yn')).toBe('yn');
    expect(promptContext('Cast which spell? [a-c *?]', '')).toBe('item');
    // One character that is not an item.
    for (const query of [
      'What do you look for?',
      'Split off how many?',
      'What command?',
      'Adjust letter to what [a-zA-Z$]?',
    ])
      expect(promptContext(query, ''), query).toBe('key');
    expect(promptChoices('Really save? [yn] (n)')).toEqual(['y', 'n']);
    expect(promptChoices('What do you want to wield? [- a-c or ?*]')).toEqual(['-', 'a', 'b', 'c']);
  });

  it('maps the shell’s keys to NetHack’s (vi keys, Shift runs, Ctrl, Alt as meta)', () => {
    const key = (k: string, mods: Partial<{ shift: boolean; ctrl: boolean; alt: boolean }> = {}, code = '') =>
      keyToNetHack({
        type: 'key',
        key: k,
        code,
        modifiers: { shift: false, ctrl: false, alt: false, meta: false, ...mods },
      });
    expect(key('ArrowUp')).toEqual([107]);
    expect(key('ArrowLeft', { shift: true })).toEqual([72]);
    expect(key('7', {}, 'Numpad7')).toEqual([121]);
    expect(key('d', { ctrl: true })).toEqual([4]);
    expect(key('p', { alt: true })).toEqual([112 | 0x80]);
    expect(key('Escape')).toEqual([27]);
    expect(key('F1')).toBeNull();
  });

  it('offers each prompt’s answers and a dock per context', () => {
    const dock = {
      state: null,
      prompt: 'Really save? [yn] (n)',
      ask: { query: 'Really save?', choices: 'yn', default: 'n' },
      menu: null,
    };
    const yn = controlsFor('yn', dock).actions.map((a) =>
      typeof a === 'string' ? a : (a.label ?? a.command),
    );
    // (Escape answers No, which is a button already.)
    expect(yn).toEqual(['Yes', 'No']);
    expect(controlsFor('yn', dock).actions[0]).toMatchObject({ command: `${KEY}121` });
    expect(controlsFor('direction', dock).directionPad?.center).toBe('self');
    expect(controlsFor('start', dock).actions).toEqual([]);
  });

  it('labels character creation’s questions and menus by what they do', () => {
    const label = (a: TouchAction | string) => (typeof a === 'string' ? a : (a.label ?? a.command));
    const pick = controlsFor('yn', {
      state: null,
      prompt: 'Shall I pick a character for you? [ynaq]',
      ask: { query: 'Shall I pick a character for you? [ynaq]', choices: 'ynaq', default: '' },
      menu: null,
    }).actions.map(label);
    expect(pick).toEqual(['Pick for me', 'Let me choose', 'Pick, no questions', 'Quit']);
    const item = (key: string, text: string) => ({ key: key.charCodeAt(0), text });
    // A short menu: a button per choice.
    const ok = controlsFor('menu', {
      state: null,
      prompt: '',
      menu: {
        how: 1,
        page: 0,
        pages: 1,
        items: [
          { key: 0, text: 'Tester, lawful female dwarvish Valkyrie' },
          item('y', 'Yes; start game'),
          item('n', 'No; choose role again'),
          item('q', 'Quit'),
        ],
      },
    }).actions;
    expect(ok.map(label)).toEqual(['Yes; start game', 'No; choose role again', 'Quit', 'cancel']);
    expect(ok[0]).toMatchObject({ command: `${KEY}121`, emphasis: 'primary' });
    // A long one (the roles): its Random line.
    const roles = 'abcdefghijklm'.split('').map((key) => item(key, `role ${key}`));
    const role = controlsFor('menu', {
      state: null,
      prompt: '',
      menu: { how: 1, page: 0, pages: 1, items: [...roles, item('*', 'Random'), item('q', 'Quit')] },
    }).actions.map(label);
    expect(role).toEqual(['Random', 'cancel']);
  });

  it('reads the state snapshot', () => {
    const state = parseState([
      1, 12, 16, 3, 5, 2, 40, 10, 77, 2, 1, 2, 3, 0b10010, 100, 4, 70, 3, 32, 1, 1, 1, 0, 1, 0, 1, 12, 4, 0,
      0, 1, 1, 0, 0b100, 0b1000, 0,
    ]);
    expect(state).toMatchObject({
      underfoot: 'down',
      objects: 2,
      containerHere: true,
      corpseHere: true,
      adjacent: [1, 4],
      adjacentChar: 'd',
      target: { dir: 4, char: 'F', distance: 3 },
      trouble: TROUBLE.hp,
      encumbrance: 1,
      quiverReady: true,
      spellsKnown: true,
      unpaid: false,
      carryingCorpse: true,
      choosingPosition: false,
      atCommand: true,
      stairsDown: { x: 12, y: 4 },
      stairsUp: null,
      riding: true,
      carryingFood: true,
      carryingAmulet: false,
      doors: [2],
      traps: [3],
      over: false,
    });
    expect(state).toMatchObject({
      inGame: true,
      hp: 12,
      hpMax: 16,
      depth: 2,
      x: 40,
      y: 10,
      moves: 77,
      hunger: 2,
    });
    expect(heroCell(state)).toEqual({ x: 39, y: 11 });
  });
});

describe('NetHack touch controls (docs/design/nethack-controls.md)', () => {
  const base: NetHackState = parseState([1, 20, 20, 5, 5, 1, 40, 10, 100, 1]);
  const at = (extra: Partial<NetHackState>): NetHackState => ({ ...base, ...extra });
  const dock = (state: NetHackState, extra: object = {}) => ({ state, prompt: '', menu: null, ...extra });
  const commands = (state: NetHackState, extra: object = {}) =>
    controlsFor('map', dock(state, extra)).actions.map((a) => (typeof a === 'string' ? a : a.command));
  const labels = (state: NetHackState) =>
    controlsFor('map', dock(state)).actions.map((a) => (typeof a === 'string' ? a : (a.label ?? a.command)));

  it('explores with Search, Travel, Pack, Look and More, and a lead for the place', () => {
    expect(commands(base)).toEqual(['search', 'travel', 'inventory', 'farlook', 'shell:palette']);
    expect(labels(at({ underfoot: 'down' }))[0]).toBe('Down >');
    expect(commands(at({ objects: 2 }))[0]).toBe('pickup');
    expect(commands(at({ objects: 1, containerHere: true }))[0]).toBe('loot');
    expect(commands(at({ underfoot: 'altar', carryingCorpse: true }))[0]).toBe('offer');
    expect(labels(at({ underfoot: 'fountain' }))[0]).toBe('Fountain…');
    expect(commands(at({ underfoot: 'vibrating' }))[0]).toBe('apply');
    // The Amulet: up is the way on, and on the Astral Plane an altar wins the game.
    expect(controlsFor('map', dock(at({ underfoot: 'up', carryingAmulet: true }))).actions[0]).toMatchObject({
      command: 'upstairs',
      emphasis: 'primary',
    });
    expect(commands(at({ underfoot: 'altar', carryingAmulet: true, depth: -5 }))[0]).toBe('offer');
    expect(commands(at({ underfoot: 'altar', carryingAmulet: true, depth: 30 }))[0]).toBe('here-menu');
    expect(commands(at({ underfoot: 'throne' }))[0]).toBe('sit');
    expect(commands(at({ hunger: 2 }))[0]).toBe('eat');
    expect(commands(at({ encumbrance: 2 }))[0]).toBe('drop-many');
    // Priority: a skill to enhance, then paying, then the stairs.
    const leads = (state: NetHackState, enhance = false) =>
      mapLeads(state, enhance).map((lead) => lead.command);
    expect(leads(at({ unpaid: true, underfoot: 'down' }), true)).toEqual(['enhance', 'pay']);
    expect(leads(at({ unpaid: true, objects: 1 }))).toEqual(['pay', 'pickup']);
    expect(leads(at({ underfoot: 'down', objects: 3 }))).toEqual(['downstairs', 'pickup']);
    // Two leads take Look's place (it stays in Search's fan); one button is highlighted.
    const both = controlsFor('map', dock(at({ underfoot: 'down', objects: 3 }))).actions;
    expect(both.map((action) => (typeof action === 'string' ? action : action.command))).toEqual([
      'downstairs',
      'pickup',
      'search',
      'travel',
      'inventory',
      'shell:palette',
    ]);
    expect(both.filter((action) => typeof action !== 'string' && action.emphasis === 'primary')).toHaveLength(
      1,
    );
  });

  it('leads with what the place allows: food when hungry, a locked box or door, a trap, an altar', () => {
    const lead = (state: NetHackState, messages: string[] = []) =>
      mapLeads(state, false, messages)[0]?.command;
    expect(lead(at({ hunger: 2, objects: 1, corpseHere: true, foodHere: true }))).toBe('eat');
    expect(lead(at({ objects: 1, containerHere: true, lockedHere: true }))).toBe('force');
    expect(lead(at({ underfoot: 'trap' }))).toBe('untrap');
    expect(lead(at({ underfoot: 'altar' }))).toBe('here-menu');
    expect(lead(at({ doors: [4] }), ['This door is locked.'])).toBe(`${KICK}4`);
    expect(dynamicKeys(`${KICK}4`)).toEqual([4, 108]);
    // Up from the first level leaves the dungeon: no lead without the Amulet.
    expect(lead(at({ underfoot: 'up', depth: 1 }))).toBeUndefined();
    expect(lead(at({ underfoot: 'up', depth: 1, carryingAmulet: true }))).toBe('upstairs');
    expect(lead(at({ underfoot: 'up', depth: 2 }))).toBe('upstairs');
  });

  it('offers travel only to the stairs the hero has seen', () => {
    const fan = (state: NetHackState) => {
      const travel = controlsFor('map', dock(state)).actions.find(
        (action) => typeof action !== 'string' && action.command === 'travel',
      );
      return typeof travel === 'string' ? [] : (travel?.alternates ?? []);
    };
    expect(fan(base)).not.toContain('travel-down');
    expect(fan(at({ stairsDown: { x: 3, y: 3 } }))).toContain('travel-down');
    expect(fan(at({ stairsDown: { x: 3, y: 3 } }))).not.toContain('travel-up');
    expect(fan(at({ riding: true }))[0]).toBe('ride');
  });

  it('fights an adjacent monster in one tap, and fires at one lined up with a loaded quiver', () => {
    const adjacent = controlsFor('map', dock(at({ adjacent: [1], adjacentChar: 'd' }))).actions;
    expect(adjacent[0]).toMatchObject({ command: `${FIGHT}1`, label: 'Fight ↖d', emphasis: 'primary' });
    expect(dynamicKeys(`${FIGHT}1`)).toEqual([70, 121]);
    const lined = controlsFor(
      'map',
      dock(at({ target: { dir: 4, char: 'j', distance: 4 }, quiverReady: true })),
    ).actions;
    expect(lined[0]).toMatchObject({ command: `${FIRE}4`, label: 'Fire →j', emphasis: 'primary' });
    expect(dynamicKeys(`${FIRE}4`)).toEqual([102, 108]);
    // No quiver: Throw instead; spells known: Cast, else Zap; Elbereth always there.
    const noQuiver = commands(at({ target: { dir: 4, char: 'j', distance: 4 } }));
    expect(noQuiver[0]).toBe('throw');
    expect(noQuiver).toContain('zap');
    expect(noQuiver).toContain('elbereth');
    expect(commands(at({ adjacent: [0], spellsKnown: true }))).toContain('cast');
    // The way out, when the hero stands on it; the pack, when Elbereth doesn't take its place.
    expect(commands(at({ adjacent: [0], underfoot: 'up', depth: 3 }))[1]).toBe('upstairs');
    expect(commands(at({ adjacent: [0] }), { shortcuts: false })).toContain('inventory');
    // Swallowed: any direction is the monster.
    expect(controlsFor('map', dock(at({ trouble: TROUBLE.engulfed }))).actions[0]).toMatchObject({
      command: `${FIGHT}4`,
      label: 'Fight',
    });
  });

  it('knows what a deep game adds: no prayer in Gehennom, wands beside spells, whom not to hit', () => {
    const low = { trouble: TROUBLE.hp, hp: 5, hpMax: 100, adjacent: [4], adjacentChar: 'V' };
    expect(commands(at(low))[0]).toBe('pray');
    const hell = commands(at({ ...low, prayerless: true, carryingWand: true }));
    expect(hell).not.toContain('pray');
    expect(hell).toEqual(expect.arrayContaining(['quaff', 'fight:4', 'zap']));
    // Spells and wands both.
    const caster = at({ adjacent: [4], adjacentChar: 'V', spellsKnown: true, carryingWand: true });
    expect(commands(caster)).toEqual(
      expect.arrayContaining(['fight:4', 'cast', 'zap', 'inventory', 'shell:palette']),
    );
    // A floating eye: never a one-tap Fight, unless someone else is there to hit.
    const eye = { adjacent: [4], adjacentChar: 'e', noMelee: [4] };
    expect(commands(at(eye)).filter((id) => id.startsWith('fight'))).toEqual([]);
    expect(commands(at({ ...eye, quiverReady: true, target: { dir: 4, char: 'e', distance: 1 } }))[0]).toBe(
      'fire:4',
    );
    expect(commands(at({ ...eye, adjacent: [0, 4], noMelee: [0] }))[0]).toBe('fight:4');
    // Half the hit points gone: the known way up, then healing.
    const hurt = commands(
      at({ adjacent: [4], adjacentChar: 'T', hp: 40, hpMax: 100, stairsUp: { x: 3, y: 3 } }),
    );
    expect(hurt.slice(0, 3)).toEqual(['fight:4', 'travel-up', 'quaff']);
    // Nobody about: rest, not one turn's search. A unicorn horn cures what ails.
    expect(commands(at({ hp: 40, hpMax: 100 }))[0]).toBe('rest-20');
    expect(commands(at({ trouble: TROUBLE.confused, carryingHorn: true }))[0]).toBe('apply');
    expect(commands(at({ trouble: TROUBLE.confused }))[0]).toBe('search');
  });

  it('prays, heals and holds them off when in trouble the player can see', () => {
    expect(commands(at({ trouble: TROUBLE.hp, stairsUp: { x: 3, y: 3 } }))).toEqual([
      'pray',
      'quaff',
      'elbereth',
      'travel-up',
      'inventory',
      'shell:palette',
    ]);
    // Flee only where the stairs are known; up them when standing there.
    expect(commands(at({ trouble: TROUBLE.hp }))).not.toContain('travel-up');
    expect(commands(at({ trouble: TROUBLE.hp, underfoot: 'up', depth: 2 }))).toContain('upstairs');
    // Weak with hunger and food at hand: eat first.
    expect(commands(at({ trouble: TROUBLE.hunger, carryingFood: true })).slice(0, 2)).toEqual([
      'eat',
      'pray',
    ]);
    // A prayer this recent would anger the god: it no longer leads.
    expect(commands(at({ trouble: TROUBLE.hp }), { prayed: true })[0]).toBe('quaff');
    expect(commands(at({ trouble: TROUBLE.hunger, adjacent: [2], adjacentChar: 'k' }))[2]).toBe(`${FIGHT}2`);
    // Blindness or levitation alone are not a reason to pray.
    expect(commands(at({ trouble: TROUBLE.blind | TROUBLE.levitating }))[0]).toBe('search');
  });

  it('suggests Elbereth only with strategy shortcuts on', () => {
    const off = controlsFor('map', dock(at({ trouble: TROUBLE.hp }), { shortcuts: false }));
    expect(off.actions.map((a) => (typeof a === 'string' ? a : a.command))).not.toContain('elbereth');
    expect(off.palette).not.toContain('elbereth');
    for (const action of off.actions)
      if (typeof action !== 'string') expect(action.alternates ?? []).not.toContain('elbereth');
    const engrave = controlsFor(
      'getlin',
      dock(base, { prompt: 'What do you want to write in the dust here?', shortcuts: false }),
    );
    expect(engrave.actions.map((a) => (typeof a === 'string' ? a : a.command))).not.toContain(
      `${TEXT}Elbereth`,
    );
    expect(controlsFor('map', dock(at({ trouble: TROUBLE.hp }), { shortcuts: true })).palette).toContain(
      'elbereth',
    );
  });

  it('answers directions, positions, item prompts and engravings', () => {
    const direction = controlsFor('direction', dock(at({ adjacent: [6], adjacentChar: 'r' }))).actions;
    expect(direction[0]).toMatchObject({ command: `${DIR}6`, label: 'At ↓r' });
    expect(dynamicKeys(`${DIR}6`)).toEqual([106]);
    expect(
      controlsFor('position', dock(base)).actions.map((a) => (typeof a === 'string' ? a : a.command)),
    ).toEqual(['pos-select', 'pos-monster', 'pos-anything', 'pos-self', 'cancel']);
    // Looking around a detected map: done when you are.
    expect(controlsFor('position', dock(at({ browsing: true }))).actions[0]).toMatchObject({
      command: 'done',
    });
    const item = controlsFor(
      'item',
      dock(base, { prompt: 'What do you want to write with? [- abc or ?*]' }),
    ).actions;
    expect(item.map((a) => (typeof a === 'string' ? a : a.command))).toContain('hands');
    // A few items: a button each, named from the game's answer to `?`.
    const food = controlsFor(
      'item',
      dock(base, {
        prompt: 'What do you want to eat? [d or ?*]',
        messages: ['What do you want to eat? [d or ?*] ?', 'd - an uncursed food ration.'],
      }),
    ).actions;
    expect(food[0]).toMatchObject({ command: `${KEY}100`, label: 'd food ration', emphasis: 'primary' });
    const two = controlsFor(
      'item',
      dock(base, {
        prompt: 'What do you want to eat? [d or ?*]',
        messages: ['d - 2 uncursed food rations.'],
      }),
    ).actions;
    expect(two[0]).toMatchObject({ label: 'd 2 food rations' });
    const engrave = controlsFor(
      'getlin',
      dock(base, { prompt: 'What do you want to write in the dust here?' }),
    );
    expect(engrave.actions[0]).toMatchObject({ command: `${TEXT}Elbereth` });
    expect(dynamicKeys(`${TEXT}Elbereth`)).toEqual([...[...'Elbereth'].map((c) => c.charCodeAt(0)), 13]);
  });

  it('turns a tap into the direction NetHack reads from a sloppy click', () => {
    const hero = at({ x: 40, y: 10 }); // screen cell (39, 11)
    expect(directionTo(hero, { x: 45, y: 11 })).toBe(4);
    expect(directionTo(hero, { x: 38, y: 10 })).toBe(1);
    expect(directionTo(hero, { x: 39, y: 11 })).toBeNull();
  });

  it('gives every command a key, and every dock command is known', () => {
    for (const command of NETHACK_COMMANDS)
      if (!['elbereth', 'travel-down', 'travel-up'].includes(command.id))
        expect(command.keys.length, command.id).toBeGreaterThan(0);
    const ids = new Set(NETHACK_COMMANDS.map((command) => command.id));
    expect(ids.size).toBe(NETHACK_COMMANDS.length);
    const situations = [
      base,
      at({ underfoot: 'down', objects: 1 }),
      at({ adjacent: [3], adjacentChar: 'x', target: { dir: 3, char: 'x', distance: 1 }, quiverReady: true }),
      at({ trouble: TROUBLE.hp, adjacent: [0] }),
    ];
    for (const state of situations)
      for (const action of controlsFor('map', dock(state, { enhance: true })).actions) {
        const id = typeof action === 'string' ? action : action.command;
        if (id.startsWith('shell:') || dynamicKeys(id)) continue;
        expect(ids.has(id), id).toBe(true);
        for (const alternate of (typeof action === 'string' ? [] : action.alternates) ?? [])
          expect(ids.has(alternate), alternate).toBe(true);
      }
  });
});

describe('the end of a game', () => {
  const labels = (layout: ReturnType<typeof controlsFor>) =>
    layout.actions.map((a) => (typeof a === 'string' ? a : (a.label ?? a.command)));

  it('knows the end-of-game questions and says what q does there', () => {
    expect(endOfGame('Do you want your possessions identified? [ynq] (n)')).toBe(true);
    expect(endOfGame('Do you want to see what you had when you died? [ynq] (n)')).toBe(true);
    expect(endOfGame('Really quit without saving? [yn] (n)')).toBe(false);
    const dock = {
      state: null,
      prompt: 'Do you want to see your conduct? [ynq] (n)',
      ask: { query: 'Do you want to see your conduct?', choices: 'ynq', default: 'n' },
      menu: null,
      ending: true,
    };
    expect(labels(controlsFor('yn', dock))).toEqual(['Yes', 'No', 'Skip to the end']);
  });

  it('continues past the lists, the tombstone and "Goodbye" with one button', () => {
    const menu = { how: 1, items: [{ key: 97, text: 'a - a +2 bullwhip' }], page: 0, pages: 1 };
    const ending = { state: null, prompt: '', menu, ending: true };
    expect(labels(controlsFor('menu', ending))).toEqual(['Continue']);
    expect(labels(controlsFor('text', ending))).toEqual(['continue']);
    expect(labels(controlsFor('text', { ...ending, ending: false }))).toEqual(['Next', 'Close']);
  });

  it('has a way to quit without saving in the command list', () => {
    const quit = NETHACK_COMMANDS.find((command) => command.id === 'quit');
    expect(quit?.keys).toEqual([...'#quit'].map((c) => c.charCodeAt(0)).concat(13));
  });

  it('marks the window system as up while it is (the tombstone and scores depend on it)', async () => {
    const globals = { iflags: { window_inited: false } };
    (globalThis as { nethackGlobal?: unknown }).nethackGlobal = { globals };
    try {
      const { port } = setup();
      await port.call('shim_init_nhwindows');
      expect(globals.iflags.window_inited).toBe(true);
      await port.call('shim_exit_nhwindows', '');
      expect(globals.iflags.window_inited).toBe(false);
      await port.call('shim_raw_print', ' No  Points     Name                     Hp [max]');
      expect(port.closingText).toBe('No  Points  Name  Hp [max]');
    } finally {
      delete (globalThis as { nethackGlobal?: unknown }).nethackGlobal;
    }
  });
});
