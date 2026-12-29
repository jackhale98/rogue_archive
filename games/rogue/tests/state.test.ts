import type { TouchAction } from '@rogue-archive/game-api';
import type { Grid } from '@rogue-archive/term-view';
import { describe, expect, it } from 'vitest';
import {
  CHOOSE,
  continueFirst,
  controlsFor,
  directedKeys,
  isDirectionKey,
  keyToRogue,
  ROGUE_COMMANDS,
  runKeys,
  USE,
} from '../adapter/input.ts';
import {
  answerSheet,
  contextOf,
  IDENTIFIED_SYMBOLS,
  itemUses,
  optionKeys,
  sheetFor,
  type PackItem,
  type RogueScreen,
} from '../adapter/screens.ts';
import {
  heroCell,
  listBox,
  mapLeads,
  mapOverlay,
  mapSymbols,
  parseState,
  scoreList,
  statusParts,
  writtenBox,
} from '../adapter/state.ts';

const actions = (layout: { actions: (string | TouchAction)[] }): TouchAction[] =>
  layout.actions.map((action) => (typeof action === 'string' ? { command: action } : action));

function grid(lines: string[], cursor?: Grid['cursor']): Grid {
  const cols = 80;
  const rows = 24;
  const cells = new Uint8Array(cols * rows * 2);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) cells[(y * cols + x) * 2] = (lines[y]?.[x] ?? ' ').charCodeAt(0);
  return { cols, rows, cells, cursor };
}

const raw = (fields: number[]) => parseState(Int32Array.from(fields));
// in game, hp 7/12, level 3, hero at 40,11, 15 gold, waiting
const playing = raw([1, 7, 12, 3, 40, 11, 15, 1]);
const MAP = [
  '',
  ...Array(9).fill(''),
  '                                  |.......|',
  '                                  |...@...|',
  ...Array(11).fill(''),
  'Level: 3  Gold: 15     Hp: 7(12)  Str: 16(16)  Arm: 4   Exp: 1/0',
];

/** The pack a new character has, a few finds, and what the port says about each. */
const PACK: PackItem[] = [
  { key: 'a', type: ':', count: 1, name: 'Some food', known: true },
  { key: 'b', type: ']', count: 1, name: '+1 ring mail [protection 4]', used: 'armor', known: true },
  { key: 'c', type: ')', count: 1, name: 'A +1,+1 mace', used: 'weapon', known: true },
  { key: 'd', type: ')', count: 1, name: 'A +1,+0 short bow', known: true },
  { key: 'e', type: ')', count: 28, name: '28 +0,+0 arrows', known: true, missile: true, needsBow: true },
  { key: 'f', type: ')', count: 4, name: '4 darts', missile: true },
  { key: 'g', type: '!', count: 1, name: 'A pink potion' },
  { key: 'h', type: '=', count: 1, name: 'An onyx ring', used: 'left' },
  { key: 'i', type: ':', count: 1, name: 'A slime-mold', known: true },
];
const prompt = (purpose: string, type: string | null, insist = false): RogueScreen => ({
  kind: 'item',
  serial: 5,
  purpose,
  insist,
  pack: PACK.map((item) => ({ ...item, suits: type === null || item.type === type })),
});

describe('Rogue state', () => {
  it('parses the snapshot; the hero is at his screen position', () => {
    expect(playing).toMatchObject({ inGame: true, hp: 7, maxHp: 12, level: 3, gold: 15, waiting: true });
    expect(heroCell(playing)).toEqual({ x: 40, y: 11 });
    expect(heroCell(raw([0, 0, 0, 0, 0, 0, 0, 1]))).toBeNull();
    // On the stairs, with the Amulet, Weak, a potion underfoot, armour worn, hallucinating.
    expect(raw([1, 7, 12, 3, 40, 11, 15, 1, 0, 1, 1, 2, 33, 1, 1])).toMatchObject({
      onStairs: true,
      amulet: true,
      hunger: 2,
      under: '!',
      armor: true,
      hallucinating: true,
    });
    expect(playing).toMatchObject({ onStairs: false, amulet: false, hunger: 0, under: '', armor: false });
  });

  it('reads the monsters next to the hero and an aquator in sight', () => {
    const map = (rows: string[]) => grid(['', ...Array(9).fill(''), ...rows]);
    // The hero at 40,11: a bat above, an emu to the right; an aquator further off.
    const screen = map([`${' '.repeat(36)}|A..B..|`, `${' '.repeat(36)}|...@E.|`]);
    expect(mapLeads(screen, playing)).toEqual({
      adjacent: [
        { key: 'k', arrow: '↑', letter: 'B' },
        { key: 'l', arrow: '→', letter: 'E' },
      ],
      inLine: { key: 'k', arrow: '↑', letter: 'B' },
      monsters: true,
      aquator: true,
    });
    // Hallucinating, the letters are random: monsters, but not which ones.
    expect(mapLeads(screen, { ...playing, hallucinating: true })).toEqual({
      adjacent: [
        { key: 'k', arrow: '↑', letter: '' },
        { key: 'l', arrow: '→', letter: '' },
      ],
      inLine: { key: 'k', arrow: '↑', letter: '' },
      monsters: true,
      aquator: false,
    });
    const nobody = { adjacent: [], inLine: null, monsters: false, aquator: false };
    expect(mapLeads(grid(MAP), playing)).toEqual(nobody);
    // Down a line: the nearest monster with only floor and things between; walls and doors stop a missile.
    const lines = (row: string) => grid(['', ...Array(10).fill(''), row]);
    const at40 = (rest: string) => `${' '.repeat(36)}|...@${rest}`;
    expect(mapLeads(lines(at40('..!.K..Z')), playing).inLine).toEqual({ key: 'l', arrow: '→', letter: 'K' });
    expect(mapLeads(lines(at40('..|.K')), playing)).toMatchObject({ inLine: null, monsters: true });
    expect(mapLeads(lines(at40('..+.K')), playing).inLine).toBeNull();
    // The status line's letters are not monsters.
    expect(mapLeads(grid(MAP), { ...playing, heroY: 22 }).adjacent).toEqual([]);
  });

  it('reads a list Rogue draws over the map as a tappable list', () => {
    const inventory = grid([
      '',
      'a) Some food',
      'b) +1 ring mail [protection 4] (being worn)',
      'c) A +1,+1 mace (weapon in hand)',
      '',
      '--Press space to continue--',
    ]);
    expect(mapOverlay(inventory)).toMatchObject({ x: 0, y: 1 });
    expect(listBox(inventory)).toMatchObject({ x: 0, y: 1, height: 3 });
    expect(writtenBox(inventory)).toEqual({ x: 0, y: 1, width: 43, height: 5 });
    expect(writtenBox(grid([]))).toBeNull();
  });

  it('shortens the status line for a phone, hit points first', () => {
    expect(statusParts(MAP.at(-1)!)).toEqual(['Hp 7/12', 'Level 3', '$15', 'Str 16', 'Arm 4', 'Exp 1/0']);
    expect(statusParts('Level: 1  Gold: 0      Hp: 12(12)  Str: 14(16)  Arm: 4   Exp: 1/0  Weak')).toContain(
      'Str 14(16)',
    );
  });

  it('lists the different symbols on the map', () => {
    expect(mapSymbols(grid(MAP))).toEqual(['.', '@', '|']);
  });
});

describe('What Rogue is waiting for (port/rogue-archive.c)', () => {
  const at = (screen: object, waiting = true, page = false) =>
    contextOf({ serial: 1, ...screen } as RogueScreen, waiting, page);
  it('names the dock for each question', () => {
    expect(at({ kind: 'map' }, false)).toBe('busy');
    expect(contextOf(null, true, false)).toBe('busy');
    expect(at({ kind: 'map' })).toBe('map');
    expect(at({ kind: 'more' })).toBe('more');
    // Detected monsters or magic, and lists, are read and closed.
    expect(at({ kind: 'overlay' }, true, true)).toBe('menu');
    expect(at({ kind: 'page' }, true, true)).toBe('menu');
    expect(at({ kind: 'direction' })).toBe('direction');
    expect(at({ kind: 'item' })).toBe('item');
    expect(at({ kind: 'hand' })).toBe('hand');
    expect(at({ kind: 'quit' })).toBe('yesno');
    expect(at({ kind: 'save' })).toBe('yesno');
    expect(at({ kind: 'name' })).toBe('text');
    expect(at({ kind: 'end' })).toBe('enter');
    // The question, then the page it leads to.
    expect(at({ kind: 'help' })).toBe('help');
    expect(at({ kind: 'help' }, true, true)).toBe('menu');
    expect(at({ kind: 'discoveries' })).toBe('discoveries');
    // Rogue's options ask one at a time, then wait for Space.
    expect(at({ kind: 'options', asking: 'yes-no' }, true, true)).toBe('options');
    expect(at({ kind: 'options', asking: 'text' }, true, true)).toBe('text');
    expect(at({ kind: 'options', asking: '' }, true, true)).toBe('menu');
  });

  it('shows the pack, then what an item can do, and closes the list first', () => {
    const pack: RogueScreen = { kind: 'inventory', serial: 3, pack: PACK };
    const sheet = sheetFor(pack)!;
    expect(sheet.items?.map((item) => [item.group, item.key])).toEqual([
      ['Weapons', 'c'],
      ['Weapons', 'd'],
      ['Weapons', 'e'],
      ['Weapons', 'f'],
      ['Armor', 'b'],
      ['Rings', 'h'],
      ['Potions', 'g'],
      ['Food', 'a'],
      ['Food', 'i'],
    ]);
    expect(sheet.items?.[0]).toMatchObject({ label: 'A +1,+1 mace', detail: 'in hand' });
    const picked = answerSheet(pack, null, { type: 'item', id: 'g' });
    expect(picked).toEqual({ view: { serial: 3, picked: 'g' } });
    const view = (picked as { view: { serial: number; picked: string } }).view;
    const potion = sheetFor(pack, view)!;
    expect(potion.title).toBe('A pink potion');
    expect(potion.actions?.map((action) => action.id)).toEqual(['quaff', 'throw', 'drop', 'call']);
    expect(potion.actions?.[0]).toMatchObject({ label: 'Quaff', primary: true });
    expect(answerSheet(pack, view, { type: 'action', id: 'quaff' })).toEqual({
      keys: [27],
      use: { command: 'quaff', item: PACK[6] },
    });
    expect(answerSheet(pack, view, { type: 'cancel' })).toEqual({ view: { serial: 3 } });
    expect(answerSheet(pack, null, { type: 'cancel' })).toEqual({ keys: [27] });
    // A new list starts at the top, not at an item of the old one.
    expect(sheetFor({ ...pack, serial: 9 }, view)?.title).toBe('Pack');
  });

  it('knows what each thing is for from its class, whatever it is called', () => {
    const uses = (key: string) => itemUses(PACK.find((item) => item.key === key)!);
    expect(uses('a')).toEqual(['eat', 'throw', 'drop']);
    // The fruit is food too, whatever the player calls it.
    expect(uses('i')).toEqual(['eat', 'throw', 'drop']);
    expect(uses('b')).toEqual(['take-off', 'drop', 'call']);
    // Rogue neither throws nor wields what is in hand; missiles are for throwing.
    expect(uses('c')).toEqual(['drop', 'call']);
    expect(uses('d')[0]).toBe('wield');
    expect(uses('f')).toEqual(['throw', 'wield', 'drop', 'call']);
    expect(uses('h')[0]).toBe('remove-ring');
    expect(
      itemUses({ key: 'x', type: '!', count: 1, name: 'A potion of healing', known: true }),
    ).not.toContain('call');
    expect(itemUses({ key: 'x', type: ',', count: 1, name: 'The Amulet of Yendor' })).toEqual(['drop']);
    const ids = new Set(ROGUE_COMMANDS.map((command) => command.id));
    for (const type of '!?/=]):,')
      for (const id of itemUses({ key: 'x', type, count: 1, name: 'x' })) expect(ids.has(id), id).toBe(true);
  });

  it('answers item questions with the letter, and offers what the question is about', () => {
    const quaff = sheetFor(prompt('quaff', '!'))!;
    expect(quaff.title).toBe('Quaff which potion?');
    expect(quaff.items?.map((item) => item.id)).toEqual(['g']);
    expect(quaff.cancel).toBe('Cancel');
    expect(answerSheet(prompt('quaff', '!'), null, { type: 'item', id: 'g' })).toEqual({ keys: [103] });
    // Throwing: what is made for it first, then anything else; not what is in use.
    const throwing = sheetFor(prompt('throw', ')'))!;
    expect(throwing.items?.map((item) => item.id).slice(0, 2)).toEqual(['f', 'c']);
    expect(throwing.items?.find((item) => item.id === 'e')?.detail).toBe('needs the bow in hand');
    expect(throwing.items?.find((item) => item.id === 'c')?.disabled).toBe('In hand');
    expect(throwing.items?.at(-1)?.group).toBe('Other things');
    // Nothing fits: say so. A scroll of identify insists until it is told to look.
    expect(sheetFor(prompt('read', '?'))).toMatchObject({
      text: ['You have nothing to read.'],
      cancel: 'Close',
    });
    const insist = prompt('identify', '?', true);
    expect(sheetFor(insist)).toMatchObject({ cancel: null, actions: [{ id: 'nothing' }] });
    expect(answerSheet(insist, null, { type: 'action', id: 'nothing' })).toEqual({ keys: [42] });
    expect(sheetFor(prompt('identify', '!', true))?.cancel).toBeNull();
  });

  it('goes through the options once, in order, with the changes', () => {
    const options: RogueScreen = {
      kind: 'options',
      serial: 2,
      asking: 'yes-no',
      options: [
        { id: 'terse', label: 'Terse output', value: false },
        { id: 'passgo', label: 'Follow turnings in passageways', value: false },
        { id: 'inven', label: 'Inventory style', value: 2 },
        { id: 'name', label: 'Name', value: 'Tester' },
        { id: 'fruit', label: 'Fruit', value: 'slime-mold' },
        { id: 'file', label: 'Save file', value: '/rogue/Tester.save' },
      ],
    };
    expect(sheetFor(options)?.items).toEqual([
      { id: 'terse', label: 'Terse output', detail: 'Off' },
      { id: 'passgo', label: 'Follow turnings in passageways', detail: 'Off' },
      { id: 'fruit', label: 'Fruit', detail: 'slime-mold' },
    ]);
    let view = (answerSheet(options, null, { type: 'item', id: 'passgo' }) as { view: { serial: number } })
      .view;
    expect(sheetFor(options, view)?.items?.[1]?.detail).toBe('On');
    view = (answerSheet(options, view, { type: 'item', id: 'fruit' }) as { view: { serial: number } }).view;
    expect(sheetFor(options, view)?.input).toMatchObject({ value: 'slime-mold' });
    view = (answerSheet(options, view, { type: 'text', text: '~fig' }) as { view: { serial: number } }).view;
    const keys = [13, 116, 13, 13, ...[...'fig'].map((char) => char.charCodeAt(0)), 13, 13, 32];
    expect(answerSheet(options, view, { type: 'action', id: 'done' })).toEqual({ keys });
    expect(optionKeys(options.options, {})).toEqual([13, 13, 13, 13, 13, 13, 32]);
    expect(answerSheet(options, null, { type: 'cancel' })).toEqual({ keys: [27, 32] });
  });

  it('names things, and an empty name is no name', () => {
    const name: RogueScreen = { kind: 'name', serial: 4, thing: 'pink potion', was: '' };
    expect(sheetFor(name)).toMatchObject({ title: 'Name the pink potion', cancel: 'No name' });
    expect(answerSheet(name, null, { type: 'text', text: 'hp' })).toEqual({ keys: [104, 112, 13] });
    expect(answerSheet(name, null, { type: 'text', text: '  ' })).toEqual({ keys: [27] });
    expect(answerSheet(name, null, { type: 'cancel' })).toEqual({ keys: [27] });
  });

  it('asks before quitting and saving, and tells how the game ended', () => {
    const quit: RogueScreen = { kind: 'quit', serial: 1 };
    expect(sheetFor(quit)?.actions).toEqual([{ id: 'y', label: 'Quit', key: 'y', destructive: true }]);
    expect(answerSheet(quit, null, { type: 'cancel' })).toEqual({ keys: [27] });
    expect(answerSheet(quit, null, { type: 'action', id: 'y' })).toEqual({ keys: [121] });
    const end = {
      kind: 'end',
      serial: 1,
      flags: 0,
      gold: 45,
      level: 3,
      maxLevel: 3,
      name: 'Tester',
    } as const;
    expect(sheetFor({ ...end, killer: 'a kestrel' })).toMatchObject({
      title: 'You died',
      subtitle: 'Killed by a kestrel',
      text: ['Tester died on level 3 with 45 gold.'],
    });
    expect(sheetFor({ ...end, flags: 1 })?.title).toBe('You quit');
    const won = sheetFor({
      ...end,
      flags: 2,
      lines: ['   Worth  Item', 'a)    10  Food', '', '[Press return to continue]'],
    });
    expect(won).toMatchObject({ preformatted: true, text: ['   Worth  Item', 'a)    10  Food'] });
    expect(answerSheet({ ...end }, null, { type: 'cancel' })).toEqual({ keys: [13] });
  });

  it('shows the commands, discoveries and symbols from the tables of the game', () => {
    const help: RogueScreen = {
      kind: 'help',
      serial: 1,
      help: [
        { code: 105, keys: 'i', text: 'inventory', listed: true },
        { code: 0, keys: '', text: '<SHIFT><dir>: run that way', listed: true },
        { code: 116, keys: 't', text: '<dir>\tthrow something', listed: true },
        { code: 72, keys: 'H', text: 'run left' },
      ],
    };
    expect(sheetFor(help)?.items).toEqual([
      { id: '105', key: 'i', label: 'Inventory' },
      { id: '116', key: 't', label: 'Throw something', detail: 'then a direction' },
    ]);
    expect(answerSheet(help, null, { type: 'item', id: '105' })).toEqual({ keys: [27, 105] });
    const known: RogueScreen = { kind: 'discoveries', serial: 1, discoveries: [] };
    expect(sheetFor(known)?.text).toEqual(["You haven't discovered anything yet."]);
    expect(
      sheetFor({ ...known, discoveries: [{ type: '!', name: 'A potion called hp(pink)' }] })?.items,
    ).toEqual([
      { id: '0', label: 'A potion called hp(pink)', group: 'Potions', detail: 'your own name for it' },
    ]);
    const monsters = Array.from({ length: 26 }, (_, i) => `monster ${i}`);
    const look = sheetFor({ kind: 'symbol', serial: 1, monsters }, null, ['%', 'B', '~']);
    expect(look?.items).toEqual([
      { id: 'B', key: 'B', label: 'Monster 1', group: 'Monsters' },
      { id: '%', key: '%', label: 'A staircase', group: 'Things' },
    ]);
    expect(IDENTIFIED_SYMBOLS['^']).toBe('trap');
  });

  it('keeps the map for moving, directions, messages and what was detected', () => {
    for (const kind of ['busy', 'more', 'overlay', 'direction'] as const)
      expect(sheetFor({ kind, serial: 1 })).toBeNull();
    expect(sheetFor({ kind: 'map', pack: PACK })).toBeNull();
  });
});

describe('Rogue keys and docks', () => {
  const none = { shift: false, ctrl: false, alt: false, meta: false };
  it('maps keys to what Rogue reads', () => {
    expect(keyToRogue({ type: 'key', key: 'ArrowUp', code: 'ArrowUp', modifiers: none })).toEqual([107]);
    expect(
      keyToRogue({ type: 'key', key: 'ArrowUp', code: 'ArrowUp', modifiers: { ...none, shift: true } }),
    ).toEqual([75]);
    // The keypad moves; the top-row digits are repeat counts.
    expect(keyToRogue({ type: 'key', key: '4', code: 'Numpad4', modifiers: none })).toEqual([104]);
    expect(keyToRogue({ type: 'key', key: '4', code: 'Digit4', modifiers: none })).toEqual([52]);
    expect(keyToRogue({ type: 'key', key: 'p', code: 'KeyP', modifiers: { ...none, ctrl: true } })).toEqual([
      16,
    ]);
    expect(keyToRogue({ type: 'key', key: 'Shift', code: 'ShiftLeft', modifiers: none })).toBeNull();
  });

  it('has unique command ids, and every dock action is a command or a choice', () => {
    const ids = new Set(ROGUE_COMMANDS.map((command) => command.id));
    expect(ids.size).toBe(ROGUE_COMMANDS.length);
    for (const context of [
      'start',
      'map',
      'more',
      'enter',
      'yesno',
      'direction',
      'item',
      'menu',
      'text',
      'hand',
      'options',
      'symbol',
      'help',
      'discoveries',
      'busy',
    ] as const) {
      const layout = controlsFor(
        context,
        { hp: 3, maxHp: 12, run: false, adjacent: [{ key: 'y', arrow: '↖', letter: 'E' }], under: true },
        [{ key: 'a', label: 'Some food' }],
      );
      for (const action of actions(layout)) {
        const known =
          ids.has(action.command) ||
          action.command.startsWith(CHOOSE) ||
          action.command.startsWith('shell:') ||
          directedKeys(action.command) !== null;
        expect(known, `${context}: ${action.command}`).toBe(true);
        for (const alternate of action.alternates ?? []) expect(ids.has(alternate), alternate).toBe(true);
      }
    }
  });

  it('offers the actions of an item picked in the list Rogue drew', () => {
    const uses = itemUses(PACK[6]!);
    const layout = actions(
      controlsFor('menu', { hp: 10, maxHp: 10, run: false, picked: { letter: 'g', uses } }),
    );
    expect(layout.map((action) => action.command)).toEqual([
      `${USE}quaff:g`,
      `${USE}throw:g`,
      `${USE}drop:g`,
      `${USE}call:g`,
      'continue',
    ]);
    expect(layout[0]).toMatchObject({ label: 'Quaff g)', emphasis: 'primary' });
    // A list answering an item prompt keeps its lettered choices.
    expect(
      actions(
        controlsFor('menu', { hp: 10, maxHp: 10, run: false, picked: { letter: 'g', uses: [] } }, [
          { key: 'a', label: 'Some food' },
        ]),
      )[0]?.command,
    ).toBe(`${CHOOSE}a`);
  });

  it('leads the map dock with what the situation calls for', () => {
    const map = (state: Partial<Parameters<typeof controlsFor>[1]> = {}) =>
      actions(controlsFor('map', { hp: 10, maxHp: 10, run: false, ...state }));
    const labels = (state: Partial<Parameters<typeof controlsFor>[1]> = {}) =>
      map(state).map((action) => action.label ?? action.command);
    expect(labels()).toEqual(['search', 'rest', 'inventory', 'run', 'Look', 'More']);
    // Search's fan: counts and the careful run; Again sits with Fight and Pack.
    expect(map()[0]?.alternates).toEqual(expect.arrayContaining(['search-10', 'rest-10', 'run-ctrl']));
    expect(map()[0]?.alternates).not.toContain('repeat');
    expect(map()[1]?.alternates).toContain('repeat');
    expect(map()[2]?.alternates).toContain('repeat');

    // A monster next to the hero: one gesture fights it (f + direction).
    const bat = map({ adjacent: [{ key: 'y', arrow: '↖', letter: 'B' }] })[1]!;
    expect(bat).toMatchObject({ command: 'fight-at:y', label: 'Fight ↖B' });
    expect(bat.alternates).toContain('fight');
    expect(directedKeys('fight-at:y')).toEqual({ keys: [102, 121], item: null });
    expect(directedKeys('throw-at:n:f')).toEqual({ keys: [116, 110], item: 'f' });
    expect(directedKeys('fight-at:x')).toBeNull();
    // (E is an emu in this version, and harmless: a fight like any other.)
    expect(map({ adjacent: [{ key: 'l', arrow: '→', letter: 'E' }] })[1]).toMatchObject({
      command: 'fight-at:l',
      label: 'Fight →E',
    });
    // With a wand, Zap takes the place of Search.
    const troll = [{ key: 'j', arrow: '↓', letter: 'T' }];
    const commands = (extra: Parameters<typeof map>[0]) => map(extra).map((action) => action.command);
    expect(commands({ adjacent: troll, monsters: true, wand: true }).slice(0, 2)).toEqual([
      'zap',
      'fight-at:j',
    ]);
    // Badly hurt: what the pack has against it, then the fight.
    expect(
      commands({
        hp: 20,
        maxHp: 90,
        adjacent: troll,
        monsters: true,
        wand: true,
        potions: true,
        scrolls: true,
      }),
    ).toEqual(['zap', 'read', 'quaff', 'fight-at:j', 'inventory', 'run', 'shell:palette']);
    expect(
      commands({ hp: 20, maxHp: 90, adjacent: troll, monsters: true, onStairs: true, potions: true }),
    ).toEqual(['downstairs', 'quaff', 'fight-at:j', 'inventory', 'identify', 'shell:palette']);
    expect(commands({ hp: 20, maxHp: 90, adjacent: troll, monsters: true })).toEqual([
      'fight-at:j',
      'inventory',
      'run',
      'identify',
      'shell:palette',
    ]);
    // Hallucinating: the direction, not the letter.
    expect(map({ adjacent: [{ key: 'h', arrow: '←', letter: '' }] })[1]).toMatchObject({
      command: 'fight-at:h',
      label: 'Fight ←',
    });

    // Further off: throw what is made for it; else the wand or Throw; nobody about: rest.
    const inLine = { key: 'l', arrow: '→', letter: 'K' };
    expect(map({ monsters: true, inLine, missile: { key: 'f', name: '4 darts' } })[1]).toMatchObject({
      command: 'throw-at:l:f',
      label: 'Throw →K',
    });
    expect(map({ monsters: true, inLine })[1]?.command).toBe('throw');
    expect(map({ monsters: true, wand: true })[1]?.command).toBe('zap');
    expect(map({ hp: 3 })[1]).toMatchObject({ command: 'rest-10', emphasis: 'primary' });

    // Something underfoot: pick it up (Search stays in the fan and the pad).
    expect(map({ under: true })[0]).toMatchObject({ command: 'pickup', emphasis: 'primary' });
    expect(map({ under: true })[0]?.alternates).toContain('search');
    // Hungry: eat; Weak: eat first. An aquator in sight with armour on: take it off.
    expect(map({ hunger: 1, food: true })[2]).toMatchObject({ command: 'eat' });
    expect(map({ hunger: 1, food: true })[2]?.emphasis).toBeUndefined();
    expect(map({ hunger: 2, food: true })[2]).toMatchObject({ command: 'eat', emphasis: 'primary' });
    expect(map({ hunger: 2 })[2]?.command).toBe('inventory');
    expect(map({ hunger: 1, armor: true, aquator: true })[2]).toMatchObject({
      command: 'take-off',
      emphasis: 'primary',
    });
    expect(map({ aquator: true })[2]?.command).toBe('inventory');
    // Stairs: on them, down; with the Amulet, up.
    expect(map({ onStairs: true })[3]).toMatchObject({
      command: 'downstairs',
      emphasis: 'primary',
    });
    expect(map({ amulet: true, onStairs: true })[3]).toMatchObject({
      command: 'upstairs',
      emphasis: 'primary',
    });
    // Floating, neither the stairs nor what lies below can be reached.
    expect(map({ onStairs: true, under: true, floating: true }).map((action) => action.command)).toEqual([
      'search',
      'rest',
      'inventory',
      'run',
      'identify',
      'shell:palette',
    ]);

    // A latched run shows where it was pressed; on the stairs, as the first button.
    expect(map({ run: 'run' })[3]).toMatchObject({ command: 'run', label: 'Run ⇧', active: true });
    expect(map({ run: 'run-ctrl' })[3]).toMatchObject({ command: 'run-ctrl', label: 'Run ⌃', active: true });
    expect(map({ run: 'run', onStairs: true })[0]).toMatchObject({ command: 'run', active: true });
    expect(runKeys('run', 'y')).toEqual([89]);
    expect(runKeys('run-ctrl', 'y')).toEqual([25]);
    // Rogue reads no keys while busy: no Stop.
    expect(actions(controlsFor('busy', { hp: 10, maxHp: 10, run: false }))).toEqual([]);
  });

  it('at --More--, the pad stays and a move continues first', () => {
    const more = controlsFor('more', { hp: 10, maxHp: 10, run: false });
    expect(more.directionPad).toBeDefined();
    expect(actions(more)[0]?.command).toBe('continue');
    const h = 'h'.charCodeAt(0);
    expect(continueFirst('more', [h], { commandId: 'move-w' })).toEqual([32, h]);
    expect(continueFirst('more', [115], { commandId: 'search' })).toEqual([32, 115]);
    expect(continueFirst('more', [105], { commandId: 'inventory' })).toEqual([105]);
    expect(continueFirst('map', [h], { commandId: 'move-w' })).toEqual([h]);
    const key = (key: string, code = '') => ({
      type: 'key' as const,
      key,
      code,
      modifiers: { shift: false, ctrl: false, alt: false, meta: false },
    });
    expect(isDirectionKey(key('ArrowLeft', 'ArrowLeft'))).toBe(true);
    expect(isDirectionKey(key('h', 'KeyH'))).toBe(true);
    expect(isDirectionKey(key('i', 'KeyI'))).toBe(false);
    expect(continueFirst('more', [h], { directionKey: true })).toEqual([32, h]);
    expect(continueFirst('more', [32], { directionKey: false })).toEqual([32]);
  });
});

describe('the scores Rogue prints as it ends', () => {
  it('keeps the top ten (rip.c score()) for the start screen', () => {
    const printed = [
      '',
      'Top Ten Rogueists:',
      '   Score Name',
      ' 1   164 Thumbs: killed on level 3 by a kestrel.',
      '[Press return to continue]',
    ];
    expect(scoreList(printed)).toBe(
      'Top Ten Rogueists:\n   Score Name\n 1   164 Thumbs: killed on level 3 by a kestrel.',
    );
    // Nothing scored yet: no list.
    expect(scoreList(['Top Ten Rogueists:', '   Score Name'])).toBe('');
    expect(scoreList([])).toBe('');
  });
});
