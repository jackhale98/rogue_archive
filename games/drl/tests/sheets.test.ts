// SPDX-License-Identifier: GPL-2.0-only
import { describe, expect, it } from 'vitest';
import type { GameSheet } from '@rogue-archive/game-api';
import {
  leavePrompt,
  parseTags,
  plainText,
  reflow,
  textLines,
  type EngineLayer,
  type EnginePlayer,
  type EngineState,
} from '../adapter/engine.ts';
import { DrlSheets, EVENT, GAME_MENU } from '../adapter/sheets.ts';

const PLAYER: EnginePlayer = {
  name: 'Tester',
  hp: 50,
  hpMax: 50,
  level: 3,
  foes: 0,
  status: [],
  quick: [{ slot: 2, name: 'shotgun', count: 1 }],
  medkits: [],
};
const state = (top: object | null, player: Partial<EnginePlayer> = {}): EngineState => ({
  session: 'playing',
  ...(top ? {} : { rest: true as const }),
  top: top && ({ id: 1, ...top } as unknown as EngineLayer),
  player: { ...PLAYER, ...player },
});
/** The sheets with this on top, and the sheet it gives. */
function open(top: object | null): { sheets: DrlSheets; sheet: GameSheet } {
  const sheets = new DrlSheets();
  return { sheets, sheet: sheets.update(state(top))! };
}
const item = (id: string) => ({ type: 'item' as const, id });
const action = (id: string) => ({ type: 'action' as const, id });

const INVENTORY = {
  kind: 'inventory',
  window: 'inventory',
  title: 'Inventory',
  action: 'wear/use',
  mode: 'all',
  items: [
    {
      name: 'shotgun (8d3) [1/1]',
      desc: 'Boom.',
      stats: 'Damage: 8d3',
      act: 'wear',
      color: 3,
      slot: 2,
      ranged: true,
    },
    { name: 'small med-pack', desc: 'Heals.', act: 'use', color: 12 },
  ],
};

describe('coloured text', () => {
  it('becomes runs, nested as Valkyrie nests it', () => {
    expect(parseTags('Press {!Enter} now')).toEqual([
      { text: 'Press ' },
      { text: 'Enter', color: '#ffffff' },
      { text: ' now' },
    ]);
    expect(plainText('{r{yA}b}c <{!{$input_ok}}>')).toBe('Abc <Enter>');
    expect(parseTags('{r{yA}b}').map((run) => run.color)).toEqual(['#ffff66', '#dd4444']);
  });

  it('keeps a colour across lines and drops the line that names the key', () => {
    const lines = textLines('\n{RTwo\nlines}\n\n   Press <{y{$input_ok}}> to continue...\n');
    expect(lines).toEqual([[{ text: 'Two', color: '#ff6f6f' }], [{ text: 'lines', color: '#ff6f6f' }]]);
  });

  it('joins paragraphs wrapped by hand, and keeps lists and drawings apart', () => {
    expect(
      reflow([
        '',
        '  Most keys can be redefined in the Settings menu. The following set describes',
        '  the standard layout.',
        '',
        '  {!g}         -- Pick up item from floor, or something else that is long enough to wrap',
        '  {!SHIFT-r}   -- Reload both',
        '  no key       -- A short line stays a line',
        '{d------------------------------------------------------------------}',
        ' #@...',
        ' #....',
      ]),
    ).toEqual([
      'Most keys can be redefined in the Settings menu. The following set describes the standard layout.',
      '',
      '{!g} -- Pick up item from floor, or something else that is long enough to wrap',
      '{!SHIFT-r} -- Reload both',
      'no key -- A short line stays a line',
      '',
      '#@...',
      '#....',
    ]);
  });
});

describe('leaving', () => {
  const labels = (state: EngineState | null, failed = false) =>
    leavePrompt(state, failed)?.options.map((option) => option.id) ?? null;

  it('asks nothing outside a game', () => {
    expect(labels(null)).toBeNull();
    expect(labels({ session: 'menu', top: null })).toBeNull();
    expect(labels({ session: 'finished', top: null, player: PLAYER })).toBeNull();
  });

  it('saves from the map and from any screen over it', () => {
    for (const top of [
      null,
      INVENTORY,
      { kind: 'help', items: [] },
      { kind: 'more' },
      { kind: 'target', text: '' },
    ])
      expect(labels(state(top))).toEqual(['save']);
    expect(leavePrompt(state(null), false)!.saved).toBe(true);
    expect(labels(state({ kind: 'nextlevel' }))).toEqual(['save']);
    // It did not work: the way out without it, too.
    expect(labels(state(null), true)).toEqual(['save', 'leave']);
  });

  it('says that a trait, or an answer, comes first', () => {
    expect(labels(state({ kind: 'traits', choose: true, items: [] }))).toEqual(['leave']);
    expect(leavePrompt(state({ kind: 'traits', choose: true, items: [] }), false)!.message).toContain(
      'trait',
    );
    expect(labels(state({ kind: 'traits', items: [] }))).toEqual(['save']);
    expect(labels(state({ kind: 'choice', items: [] }))).toEqual(['leave']);
    expect(labels(state({ kind: 'choice', items: [], escape: true }))).toEqual(['save']);
  });
});

describe('the engine’s screens as sheets', () => {
  it('has none for the map, targeting, directions and [more]', () => {
    for (const top of [null, { kind: 'target', text: '' }, { kind: 'direction', text: '' }, { kind: 'more' }])
      expect(new DrlSheets().update(state(top))).toBeNull();
  });

  it('answers a choice in its window, and has no way out when DRL has none', () => {
    const top = {
      kind: 'choice',
      window: 'choice_menu',
      title: 'Choose slot',
      header: 'Which {!mod}?',
      escape: true,
      items: [{ name: 'Power', desc: 'More.', on: true }, { name: 'Agility' }],
    };
    const { sheets, sheet } = open(top);
    expect(sheet).toMatchObject({ title: 'Choose slot', cancel: 'Cancel', select: 'one' });
    expect(sheet.items![1]).toMatchObject({ disabled: 'Not available' });
    expect(sheets.answer(sheet.id, item('0')).acts).toEqual([
      { type: 'act', window: 'choice_menu', index: 0, event: EVENT.CONFIRM },
    ]);
    expect(sheets.answer(sheet.id, { type: 'cancel' }).acts).toEqual([
      { type: 'act', window: '', index: -1, event: EVENT.CANCEL },
    ]);
    expect(open({ ...top, escape: undefined }).sheet.cancel).toBeNull();
  });

  it('holds an answer until the choice takes one', () => {
    const top = {
      kind: 'choice',
      window: 'choice_menu',
      title: 'x',
      header: '',
      items: [{ name: 'A', on: true }],
    };
    const { sheets, sheet } = open({ ...top, wait: true });
    expect(sheets.answer(sheet.id, item('0')).acts).toEqual([]);
    expect(sheets.takeHeld(state({ ...top, wait: true }))).toEqual([]);
    expect(sheets.takeHeld(state(top))).toHaveLength(1);
    expect(sheets.takeHeld(state(top))).toEqual([]);
  });

  it('opens an item’s card, with what DRL does with it', () => {
    const { sheets, sheet } = open(INVENTORY);
    expect(sheet.items!.map((row) => row.key)).toEqual(['2', undefined]);
    const card = sheets.answer(sheet.id, item('0'));
    expect(card.acts).toEqual([]);
    expect(card.sheet!.id).not.toBe(sheet.id);
    expect(card.sheet!.actions!.map((a) => a.label)).toEqual([
      'Wear',
      'Drop',
      'Unload and drop',
      'Quick slot 2…',
      'More',
    ]);
    // The engine's updates keep the card; an old answer is dropped.
    expect(sheets.update(state(INVENTORY))!.id).toBe(card.sheet!.id);
    expect(sheets.answer(sheet.id, item('1'))).toEqual({ acts: [] });
    expect(sheets.answer(card.sheet!.id, action('ok')).acts).toEqual([
      { type: 'act', window: 'inventory', index: 0, event: EVENT.CONFIRM },
    ]);
    // Back is the list again, still DRL's inventory.
    const back = sheets.answer(card.sheet!.id, { type: 'cancel' });
    expect(back).toMatchObject({ acts: [], sheet: { id: sheet.id } });
  });

  it('unloads, and sets a quick slot, with DRL’s own events', () => {
    const { sheets, sheet } = open(INVENTORY);
    const card = sheets.answer(sheet.id, item('0')).sheet!;
    const quick = sheets.answer(card.id, action('quick')).sheet!;
    expect(quick.items).toHaveLength(9);
    expect(quick.items![1]).toMatchObject({ label: 'shotgun', current: true });
    expect(sheets.answer(quick.id, item('5'))).toMatchObject({
      acts: [{ type: 'act', window: 'inventory', index: 0, event: EVENT.DIGIT + 4 }],
      sheet: { id: sheet.id },
    });
    const again = sheets.answer(sheet.id, item('0')).sheet!;
    expect(sheets.answer(again.id, action('unload')).acts).toEqual([
      { type: 'act', window: 'inventory', index: 0, event: EVENT.DROP, shift: true },
    ]);
  });

  it('acts at once where DRL asks for one item only', () => {
    const { sheets, sheet } = open({ ...INVENTORY, mode: 'unload', title: 'Unload' });
    expect(sheet).toMatchObject({ title: 'Unload' });
    expect(sheet.actions).toBeUndefined();
    expect(sheets.answer(sheet.id, item('0')).acts).toHaveLength(1);
  });

  it('switches between the player’s screens, and asks for an item for an empty slot', () => {
    const { sheets, sheet } = open({
      kind: 'equipment',
      window: 'equipment',
      resist: [{ name: 'fire', all: 0, torso: 30, feet: 0 }],
      items: [
        { color: 8, place: 'Armor' },
        { name: 'pistol', act: 'wear', color: 7, place: 'Weapon' },
      ],
    });
    expect(sheet.items![0]).toMatchObject({ label: '(empty)' });
    expect(sheet.actions!.map((a) => a.label)).toEqual(['Inventory', 'Character', 'Traits']);
    expect(sheets.answer(sheet.id, action(`panel:${EVENT.TRAITS}`)).acts).toEqual([
      { type: 'act', window: '', index: -1, event: EVENT.TRAITS },
    ]);
    expect(sheets.answer(sheet.id, item('0')).acts).toEqual([
      { type: 'act', window: 'equipment', index: 0, event: EVENT.CONFIRM },
    ]);
    expect(sheets.answer(sheet.id, item('1')).sheet).toMatchObject({ title: 'pistol' });
  });

  it('insists on the trait of a gained level, and explains it before it is taken', () => {
    const traits = {
      kind: 'traits',
      window: 'traits',
      choose: true,
      items: [
        { name: 'Ironman', quote: 'Tough.', desc: 'More health.', tags: '[{!health}]', level: 1, on: true },
        { name: 'Berserker', quote: '', desc: 'Rage.', requires: 'Brute (2)', level: 0, master: true },
      ],
    };
    const { sheets, sheet } = open(traits);
    expect(sheet).toMatchObject({ title: 'Choose a trait', subtitle: 'You are now level 3', cancel: null });
    expect(sheet.items![0]).toMatchObject({ label: 'Ironman (1)' });
    expect(sheet.items![1]).toMatchObject({ disabled: 'Requires Brute (2)', group: 'Master traits' });
    const card = sheets.answer(sheet.id, item('0')).sheet!;
    expect(card.subtitle).toBe('Level 1 [health]');
    expect(card.actions).toEqual([{ id: 'ok', label: 'Choose Ironman', key: 'Enter', primary: true }]);
    expect(sheets.answer(card.id, action('ok')).acts).toEqual([
      { type: 'act', window: 'traits', index: 0, event: EVENT.CONFIRM },
    ]);
    expect(open({ ...traits, first: true }).sheet.cancel).toBe('Back');
    // Looking at the traits chooses nothing.
    const view = open({ ...traits, choose: undefined });
    expect(view.sheets.answer(view.sheet.id, item('0')).sheet!.actions).toBeUndefined();
  });

  it('offers to delete a saved game of another version, or to keep it', () => {
    const { sheets, sheet } = open({ kind: 'main', window: 'Incompatible save file!', mode: 'savecompat' });
    expect(sheet.text!.join(' ')).toContain('another version of DRL');
    expect(sheet.actions).toEqual([{ id: '1', label: 'Delete it', destructive: true }]);
    expect(sheets.answer(sheet.id, action('1')).acts).toEqual([
      { type: 'act', window: 'Incompatible save file!', index: 1, event: EVENT.CONFIRM },
    ]);
    const again = open({ kind: 'main', window: 'Incompatible save file!', mode: 'savecompat' });
    expect(again.sheet.cancel).toBe('Keep it');
    expect(again.sheets.answer(again.sheet.id, { type: 'cancel' }).acts).toEqual([
      { type: 'act', window: '', index: -1, event: EVENT.CANCEL },
    ]);
  });

  it('has the game menu in DRL’s order', () => {
    const { sheets, sheet } = open({ kind: 'menu', window: 'ingame_menu' });
    expect(sheet.items!.map((row) => row.label)).toEqual(GAME_MENU.map((entry) => entry.label));
    expect(sheets.answer(sheet.id, item('6')).acts).toEqual([
      { type: 'act', window: 'ingame_menu', index: 6, event: EVENT.CONFIRM },
    ]);
  });

  it('starts a game: the main menu, the locked choices, the name', () => {
    const main = (rest: object) => open({ kind: 'main', window: 'w', ...rest });
    expect(main({ mode: 'menu', save: true }).sheet.items![0]).toMatchObject({ label: 'Continue game' });
    expect(main({ mode: 'menu', store: true }).sheet).toMatchObject({ cancel: null, items: { length: 6 } });
    const difficulty = main({
      mode: 'difficulty',
      items: [
        { name: 'Easy', desc: 'x', on: true },
        { name: 'Nightmare!', desc: 'y', extra: 'Beat it first.' },
      ],
    }).sheet;
    expect(difficulty.items![1]).toMatchObject({ disabled: 'Beat it first.' });
    const name = main({ mode: 'name', max: 26 });
    expect(name.sheet.input).toMatchObject({ maxLength: 26 });
    expect(name.sheets.answer(name.sheet.id, { type: 'text', text: 'Al é' }).acts).toEqual([
      { type: 'keys', keys: [65, 108, 32, 13] },
    ]);
  });

  it('turns pages, ends texts, and never repeats an id for another screen', () => {
    const sheets = new DrlSheets();
    const pages = {
      kind: 'pages',
      title: 'Scores',
      page: 0,
      pages: [
        { title: 'All', header: '', lines: ['{!1} x'] },
        { title: 'Angel', header: '', lines: [] },
      ],
    };
    const first = sheets.update(state(pages))!;
    expect(first).toMatchObject({ subtitle: 'All, page 1 of 2', preformatted: true });
    expect(sheets.answer(first.id, action('right')).acts).toEqual([
      { type: 'act', window: '', index: -1, event: EVENT.RIGHT },
    ]);
    // Another page is the same sheet, changed.
    expect(sheets.update(state({ ...pages, page: 1 }))!.id).toBe(first.id);
    const plot = sheets.update(
      state({
        kind: 'plot',
        text: 'Once upon a time, in a moonbase far away from everything, there\nwas a door.',
      }),
    )!;
    expect(plot.id).not.toBe(first.id);
    expect(plot.text).toEqual([
      [{ text: 'Once upon a time, in a moonbase far away from everything, there was a door.' }],
    ]);
    expect(sheets.answer(plot.id, { type: 'cancel' }).acts).toEqual([{ type: 'continue' }]);
    sheets.update(state(null));
    expect(sheets.update(state(pages))!.id).not.toBe(first.id);
  });

  it('sums up the assemblies that are not made yet', () => {
    const { sheet } = open({
      kind: 'assemblies',
      lines: [
        '{yBasic assemblies}',
        '',
        '  {dchainsword ({L-})}',
        '',
        '  {ytactical boots ({L2})} - {l2 agility mods on boots}\n   {!*} Fast.',
        '',
        '  {delephant gun ({L-})}',
        '',
        '',
        '{yMaster assemblies}',
        '',
        '  {d  -- ? -- ({L-})}',
        '',
        '  {d  -- ? -- ({L-})}',
      ],
    });
    const lines = sheet.text!.map((line) =>
      typeof line === 'string' ? line : line.map((r) => r.text).join(''),
    );
    expect(lines.map((line) => line.trim())).toEqual([
      'Basic assemblies',
      'tactical boots (2) - 2 agility mods on boots',
      '* Fast.',
      'Not made yet: chainsword, elephant gun.',
      '',
      'Master assemblies',
      '2 not discovered yet.',
    ]);
  });

  it('leaves the list up while a command from it runs', () => {
    const { sheets } = open(INVENTORY);
    expect(sheets.update(state({ kind: 'pending' }))).toBeUndefined();
  });

  it('opens the quick slots from the map, and uses one with its key', () => {
    const sheets = new DrlSheets();
    sheets.update(state(null));
    const quick = sheets.openQuickSlots()!;
    expect(quick.items).toEqual([{ id: '2', key: '2', label: 'shotgun' }]);
    expect(sheets.update(state(null))!.id).toBe(quick.id);
    expect(sheets.answer(quick.id, item('2'))).toEqual({
      acts: [{ type: 'keys', keys: [50] }],
      sheet: null,
    });
    expect(sheets.update(state(null))).toBeNull();
    sheets.update(state(null, { quick: [] }));
    expect(sheets.openQuickSlots()).toBeNull();
  });
});
