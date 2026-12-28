// SPDX-License-Identifier: GPL-2.0-only
import { describe, expect, it } from 'vitest';
import type { GameSheet, GameSheetAnswer } from '@rogue-archive/game-api';
import {
  answerAsk,
  askChoices,
  askSheet,
  FLOOR,
  helpPage,
  moreSheet,
  parseAsk,
  question,
  type Ask,
  type AskScreen,
} from '../adapter/ask.ts';
import { KEYMAP_BYPASS, itemPick, linePick, pointsPick } from '../adapter/input.ts';

/** The screen a question is drawn on; the colours are named after their index. */
const screen = (rows: Record<number, string> = {}, extra: Partial<AskScreen> = {}): AskScreen => ({
  row: (y) => rows[y] ?? '',
  runs: (y, from, to) => (rows[y] ? [{ text: rows[y].slice(from, to) }] : []),
  color: (index) => `colour-${index}`,
  covered: false,
  inDungeon: true,
  ...extra,
});

const codes = (text: string) => [...text].map((char) => char.charCodeAt(0));
const keysOf = (ask: Ask, answer: GameSheetAnswer, options?: Parameters<typeof answerAsk>[2]) => {
  const result = answerAsk(ask, answer, options);
  return 'keys' in result ? result.keys : result;
};

// Descriptions as the conformance harness prints them (port/ask.c ask_json).
const PACK: Ask = {
  kind: 'pack',
  id: 9,
  func: 'do_cmd_inven',
  weight: 103,
  limit: 1000,
  rows: [
    { slot: 0, name: '3 Fragments of Lembas', color: 15, key: 'a', lb: 3, acts: 'Extd{k' },
    {
      slot: 1,
      name: '2 Wooden Torches (2000 turns)',
      color: 11,
      key: 'b',
      lb: 40,
      fits: 29,
      acts: 'uwxtd{k',
    },
    {
      slot: 24,
      name: 'a Curved Sword (-1,2d5) [+1]',
      color: 1,
      use: 'Wielding',
      key: 'a',
      lb: 40,
      acts: 'rxtd{',
    },
    { slot: 36, name: '20 Arrows', color: 1, use: '1st quiver', key: 'm', lb: 20, acts: 'frxtd{' },
    { slot: FLOOR, name: 'a Note', color: 1, lb: 0, acts: 'ugx', read: 1 },
  ],
};
const DROP: Ask = {
  kind: 'item',
  id: 32,
  func: 'get_item',
  prompt: 'Drop which item? ',
  rows: [PACK.rows![0]!, PACK.rows![2]!],
};
const SKILLS_AT_BIRTH: Ask = {
  kind: 'points',
  id: 4,
  func: 'gain_skills',
  left: 4400,
  row: 0,
  rows: [
    { name: 'Melee', value: 3, added: 3, most: 9, next: 400 },
    { name: 'Archery', value: 0, added: 0, most: 8, next: 100 },
  ],
};
const MELEE: Ask = {
  kind: 'abilities',
  id: 24,
  func: 'abilities_menu2',
  title: 'Melee',
  exp: 900,
  cost: 1000,
  points: 6,
  rows: [
    { key: 'a', name: 'Power', about: 'Gives a bonus of +1 damage sides.', state: 'open', level: 1 },
    { key: 'b', name: 'Finesse', about: 'Lowers the base number needed.', state: 'on', level: 2 },
    { key: 'c', name: 'Charge', about: 'When you attack…', state: 'off', level: 5, lent: 1 },
    { key: 'g', name: 'Impale', about: 'Strike through.', state: 'closed', level: 7, needs: 'Power or Pole' },
    {
      key: 'h',
      name: 'Subtlety',
      about: 'One handed.',
      state: 'closed',
      level: 8,
      needs: 'Finesse',
      met: 1,
    },
  ],
};
const OPTIONS: Ask = {
  kind: 'options',
  id: 20,
  func: 'do_cmd_options_aux',
  title: 'Interface Options',
  rows: [
    { line: 3, name: 'Forgo bonus attacks on non-alert enemies', value: 'yes', current: 1 },
    { line: 4, name: 'Stop singing when you use the rest command', value: 'no' },
    { line: 11, name: 'Hitpoint warning threshold (0% to 90%)', value: '30%' },
  ],
};
const SMITH: Ask = {
  kind: 'menu',
  id: 6,
  func: 'smithing_menu_aux',
  item: 'Longsword (+0,2d5) [+1]',
  lb: 30,
  text: '',
  costs: [
    [2, 'Difficulty:'],
    [2, '2  (max 3)'],
    [2, 'Cost:'],
    [4, 'Weaponsmith'],
    [8, '1 Use  (of 0'],
    [2, '20 Turns'],
  ],
  rows: [
    { line: 3, key: 'a', name: 'Base Item', color: 4 },
    { line: 6, key: 'd', name: 'Numbers', color: 14, current: 1 },
    { line: 7, key: 'e', name: 'Melt', color: 8 },
  ],
};

describe('Sil-Q items as sheets', () => {
  it('lists what a prompt accepts, by place, and answers with the item itself', () => {
    const sheet = askSheet(DROP, screen())!;
    expect(sheet).toMatchObject({ id: 'ask-32', title: 'Drop which item?', cancel: 'Cancel' });
    expect(sheet.items).toEqual([
      {
        id: '0',
        label: [{ text: '3 Fragments of Lembas', color: 'colour-15' }],
        detail: '0.3 lb',
        group: 'Pack',
      },
      {
        id: '24',
        label: 'A Curved Sword (-1,2d5) [+1]',
        detail: 'Wielding · 4.0 lb',
        group: 'Worn and wielded',
      },
    ]);
    // All from one place: no headings.
    expect(askSheet({ ...DROP, rows: [DROP.rows![0]!] }, screen())!.items![0]).not.toHaveProperty('group');
    expect(keysOf(DROP, { type: 'item', id: '24' })).toEqual([itemPick(24)]);
    expect(keysOf(DROP, { type: 'cancel' })).toEqual([27]);
  });

  it('shows the pack, then what can be done with an item', () => {
    const sheet = askSheet(PACK, screen())!;
    expect(sheet).toMatchObject({ title: 'Pack', subtitle: '10.3 lb carried · slower above 100.0 lb' });
    expect(sheet.items!.map((item) => [item.id, item.group])).toEqual([
      ['0', 'Pack'],
      ['1', 'Pack'],
      ['64', 'On the floor'],
      ['24', 'Worn and wielded'],
      ['36', 'Worn and wielded'],
    ]);
    // The gear starts with what is worn.
    const gear = askSheet({ ...PACK, func: 'do_cmd_equip' }, screen())!;
    expect(gear.title).toBe('Gear');
    expect(gear.items![0]!.group).toBe('Worn and wielded');

    expect(answerAsk(PACK, { type: 'item', id: '1' })).toEqual({ chosen: 1 });
    const torches = askSheet(PACK, screen(), 1)!;
    expect(torches).toMatchObject({ title: '2 Wooden Torches (2000 turns)', cancel: 'Back' });
    expect(torches.id).not.toBe(sheet.id);
    expect(torches.items!.map((item) => item.label)).toEqual([
      'Refuel your light',
      'Use as your light',
      'Examine',
      'Throw',
      'Drop',
      'Inscribe',
      'Destroy',
    ]);
    expect(askSheet(PACK, screen(), FLOOR)!.items!.map((item) => item.label)).toEqual([
      'Read',
      'Pick up',
      'Examine',
    ]);
    // Back to the list, without a key for the game.
    expect(answerAsk(PACK, { type: 'cancel' }, { chosen: 1 })).toEqual({ chosen: null });
    expect(keysOf(PACK, { type: 'cancel' })).toEqual([27]);
  });

  it("sends the item's command, then the item, unless the command asks for none", () => {
    expect(keysOf(PACK, { type: 'item', id: 'act:E' }, { chosen: 0 })).toEqual([69, itemPick(0)]);
    // Another keyset than the original gives letters other meanings: past its keymap.
    expect(keysOf(PACK, { type: 'item', id: 'act:d' }, { chosen: 0, keyset: 2 })).toEqual([
      KEYMAP_BYPASS,
      100,
      itemPick(0),
    ]);
    // Firing takes the first quiver's arrows without asking.
    expect(keysOf(PACK, { type: 'item', id: 'act:f' }, { chosen: 36 })).toEqual([102]);
  });

  it('offers the same items as buttons for players who keep the game’s own menus', () => {
    expect(askChoices(DROP)).toEqual([
      { key: 'a', label: '3 Fragments of Lembas', slot: 0 },
      { key: 'a', label: 'a Curved Sword (-1,2d5) [+1]', slot: 24 },
    ]);
  });
});

describe('Sil-Q points and abilities as sheets', () => {
  it('shares out points with steppers and says what is left', () => {
    const sheet = askSheet(SKILLS_AT_BIRTH, screen({}, { inDungeon: false }))!;
    expect(sheet).toMatchObject({
      title: 'Skills',
      subtitle: '4,400 experience left',
      select: 'many',
      cancel: 'Start over',
      actions: [{ id: 'key:13', label: 'Accept (4,400 left)' }],
    });
    expect(sheet.actions![0]!.primary).toBeUndefined();
    expect(sheet.items![0]).toMatchObject({
      label: 'Melee',
      detail: '3 now · one more costs 400',
      count: 3,
      max: 9,
      current: true,
    });
    const spent = askSheet({ ...SKILLS_AT_BIRTH, left: 0 }, screen({}, { inDungeon: false }))!;
    expect(spent.actions).toEqual([{ id: 'key:13', label: 'Accept', primary: true }]);
    // During the game Accept stands out once something is added; Escape leaves things as they were.
    const later = askSheet(SKILLS_AT_BIRTH, screen())!;
    expect(later.actions![0]!.primary).toBe(true);
    expect(later.cancel).toBe('Cancel');
  });

  it('sets a line to what the stepper says; a tap on the line adds one', () => {
    expect(keysOf(SKILLS_AT_BIRTH, { type: 'item', id: '1', count: 5 })).toEqual([pointsPick(1, 5)]);
    expect(keysOf(SKILLS_AT_BIRTH, { type: 'item', id: '1', count: 99 })).toEqual([pointsPick(1, 8)]);
    expect(keysOf(SKILLS_AT_BIRTH, { type: 'item', id: '0' })).toEqual([pointsPick(0, 4)]);
    expect(keysOf(SKILLS_AT_BIRTH, { type: 'action', id: 'key:13' })).toEqual([13]);
  });

  it('sorts abilities by what the player can do with them, with the reasons', () => {
    const sheet = askSheet(MELEE, screen())!;
    expect(sheet).toMatchObject({
      title: 'Melee abilities',
      subtitle: 'Skill 6 · 900 experience to spend',
      cancel: 'Back',
    });
    expect(sheet.items!.map((item) => [item.id, item.group, item.disabled])).toEqual([
      ['b', 'Yours: a tap switches one on or off', undefined],
      ['c', 'Yours: a tap switches one on or off', undefined],
      ['a', 'Within reach', 'You have 900 experience to spend'],
      ['g', 'Not yet', 'Needs Melee 7 and Power or Pole'],
      ['h', 'Not yet', 'Needs Melee 8'],
    ]);
    expect(sheet.items![1]!.detail).toBe('From an item.\nSwitched off.\nWhen you attack…');
    // A letter only moves Sil's cursor; Enter takes the ability.
    expect(keysOf(MELEE, { type: 'item', id: 'a' })).toEqual([97, 13]);
  });

  it('says what the next ability of each skill costs', () => {
    const sheet = askSheet(
      {
        kind: 'skills',
        id: 17,
        exp: 4100,
        rows: [
          { key: 'a', name: 'Melee', points: 3, have: 1, total: 14, open: 3, cost: 1000 },
          { key: 'g', name: 'Smithing', points: 0, have: 0, total: 8, open: 0, cost: 0 },
        ],
      },
      screen(),
    )!;
    expect(sheet.items!.map((item) => item.detail)).toEqual([
      'Skill 3 · 1 of 14 abilities · the next costs 1,000 · 3 within reach',
      'Skill 0 · 0 of 8 abilities · the next is free',
    ]);
  });

  it('names the ability a question is about', () => {
    const check: Ask = { kind: 'check', id: 25, prompt: 'Are you sure you wish to gain this ability? ' };
    expect(askSheet(check, screen({}, { covered: true, picked: 'Finesse' }))).toMatchObject({
      title: 'Are you sure you wish to gain this ability?',
      text: ['Finesse'],
      actions: [{ id: 'key:121', label: 'Yes', primary: true }],
      cancel: 'No',
    });
    // Over the map the question stands in the band, with buttons.
    expect(askSheet(check, screen())).toBeNull();
  });

  it('gives reasons for oaths and banes that are out of reach', () => {
    const oath = askSheet(
      {
        kind: 'oath',
        id: 3,
        rows: [
          { key: 'A', name: 'Mercy', about: 'mercy', vow: 'attack Men or Elves', reward: '+1 Grace' },
          { key: 'B', name: 'Silence', about: 'silence', vow: 'sing', reward: '+1 Strength', broken: 1 },
        ],
      },
      screen(),
    )!;
    expect(oath.items![0]!.detail).toContain('never to attack Men or Elves');
    expect(oath.items![1]!.disabled).toBe('You have broken it already');
    const bane: Ask = {
      kind: 'bane',
      id: 4,
      rows: [
        { key: 'A', name: 'wolves', kills: 5, needs: 4 },
        { key: 'B', name: 'trolls', kills: 1, needs: 4 },
      ],
    };
    expect(askSheet(bane, screen())!.items!.map((item) => item.disabled)).toEqual([
      undefined,
      'Needs 4 slain',
    ]);
    expect(askChoices(bane)).toEqual([{ key: 'A', label: 'wolves' }]);
  });

  it('marks the song being sung, with a way to stop', () => {
    const song: Ask = {
      kind: 'song',
      id: 5,
      song1: 5,
      song2: 100,
      rows: [
        { key: 'f', name: 'Staunching', about: 'Slows bleeding.' },
        { key: 'h', name: 'the Trees', about: 'Gives light.' },
      ],
    };
    const sheet = askSheet(song, screen())!;
    expect(sheet.items!.map((item) => item.current)).toEqual([true, undefined]);
    expect(sheet.actions).toEqual([{ id: 'key:115', key: 's', label: 'Stop singing' }]);
    expect(keysOf(song, { type: 'item', id: 'h' })).toEqual([104]);
    expect(askSheet({ ...song, song1: 100 }, screen())!.actions).toEqual([]);
    expect(askSheet({ ...song, song2: 7 }, screen())!.actions).toHaveLength(2);
  });
});

describe('Sil-Q menus, options and texts as sheets', () => {
  it('turns options on and off and steps numbers', () => {
    const sheet = askSheet(OPTIONS, screen())!;
    expect(sheet).toMatchObject({ title: 'Interface Options', select: 'many', cancel: 'Done' });
    expect(sheet.items).toEqual([
      { id: '3', label: 'Forgo bonus attacks on non-alert enemies', selected: true },
      { id: '4', label: 'Stop singing when you use the rest command', selected: false },
      {
        id: '11',
        label: 'Hitpoint warning threshold (0% to 90%)',
        detail: '30% (each step is 10%)',
        count: 3,
        max: 9,
      },
    ]);
    expect(keysOf(OPTIONS, { type: 'item', id: '4' })).toEqual([linePick(4, 116)]);
    expect(keysOf(OPTIONS, { type: 'item', id: '11', count: 5 })).toEqual([linePick(11, 121), 121]);
    expect(keysOf(OPTIONS, { type: 'item', id: '11', count: 2 })).toEqual([linePick(11, 110)]);
    expect(keysOf(OPTIONS, { type: 'item', id: '11', count: 3 })).toEqual([]);
    // Challenge options after the first turn: to read only.
    const locked = askSheet({ ...OPTIONS, locked: 1 }, screen())!;
    expect(locked.select).toBe('none');
    expect(locked.items![0]).toEqual({ id: '3', label: OPTIONS.rows![0]!.name, detail: 'yes' });
  });

  it('chooses menu lines with the cursor and Enter, numbered ones by number', () => {
    const main: Ask = {
      kind: 'menu',
      id: 14,
      func: 'main_menu_aux',
      rows: [
        { line: 2, key: 'a', name: 'Return to game', color: 14, current: 1 },
        { line: 4, key: 'c', name: 'Options', color: 1 },
      ],
    };
    const sheet = askSheet(main, screen())!;
    expect(sheet).toMatchObject({ title: 'Main menu', cancel: 'Back to the game' });
    expect(sheet.items!.map((item) => item.label)).toEqual(['Options']);
    expect(keysOf(main, { type: 'item', id: '4' })).toEqual([linePick(4, 13)]);
    expect(askChoices(main)[1]).toEqual({ key: 'c', label: 'Options', line: 4 });
    const knowledge: Ask = {
      kind: 'menu',
      id: 37,
      func: 'do_cmd_knowledge',
      rows: [{ line: 4, key: '1', name: 'Display known artefacts', color: 1 }],
    };
    expect(keysOf(knowledge, { type: 'item', id: '4' })).toEqual([49]);
    expect(askChoices(knowledge)).toEqual([{ key: '1', label: 'Display known artefacts' }]);
  });

  it('makes smithing a page to read: the item, what it takes, and why not', () => {
    const sheet = askSheet(SMITH, screen({ 0: 'Exploration mode:  Smithing requires a forge.' }))!;
    expect(sheet).toMatchObject({ title: 'Smithing', size: 'full', cancel: 'Close' });
    const text = sheet.text!.map((line) =>
      typeof line === 'string' ? line : line.map((run) => run.text).join(''),
    );
    expect(text).toEqual([
      'Exploration mode:  Smithing requires a forge.',
      'Longsword (+0,2d5) [+1] · 3.0 lb',
      'Difficulty 2 (max 3)',
      'Takes Weaponsmith (not learned) · 1 Use (of 0) (not enough) · 20 Turns',
    ]);
    expect(sheet.items![0]!.detail).toMatch(/you can look, not make/);
    expect(sheet.items![1]!.disabled).toBeUndefined();
    expect(sheet.items![2]!.disabled).toBe('Not with the item as it is');
    expect(askSheet(SMITH, screen())!.cancel).toBe('Leave the forge');
    // The same note for every line is said once.
    const base = askSheet(
      {
        kind: 'menu',
        id: 4,
        func: 'create_tval_menu_aux',
        rows: [
          { line: 3, key: 'a', name: 'Sword', color: 4 },
          { line: 4, key: 'b', name: 'Bow', color: 4 },
        ],
      },
      screen(),
    )!;
    expect(base.text).toEqual(['You lack the ability for it: you can look, not make.']);
    expect(base.items).toEqual([
      { id: '3', key: 'a', label: 'Sword' },
      { id: '4', key: 'b', label: 'Bow' },
    ]);
  });

  it('shows whole texts, flowing or in columns, and says when there is nothing', () => {
    const read = askSheet(
      {
        kind: 'text',
        id: 13,
        func: 'object_info_screen',
        prompt: 'a Curved Sword (-1,2d5) [+1]',
        text: 'It is nice.               It cuts.\n',
      },
      screen(),
    )!;
    expect(read).toMatchObject({ title: 'A Curved Sword (-1,2d5) [+1]', text: ['It is nice.', 'It cuts.'] });
    expect(read.preformatted).toBeUndefined();
    const notes = askSheet(
      { kind: 'text', id: 27, func: 'show_file', prompt: 'Notes', text: '   Turn     Depth   Note\n\n' },
      screen(),
    )!;
    expect(notes).toMatchObject({ preformatted: true, size: 'full', text: ['   Turn     Depth   Note'] });
    expect(
      askSheet({ kind: 'text', id: 28, func: 'show_buffer', prompt: 'Kill counts', text: '' }, screen())!
        .text,
    ).toEqual(['Nothing yet.']);
    const log = askSheet(
      {
        kind: 'log',
        id: 31,
        log: [
          [1, 'You drop a Dagger.'],
          [4, 'The Orc hits you.'],
          [1, '===================='],
          [1, ' '],
        ],
      },
      screen(),
    )!;
    expect(log.text).toEqual(['You drop a Dagger.', [{ text: 'The Orc hits you.', color: 'colour-4' }]]);
  });

  it('leaves directions, targeting and pages of their own to buttons', () => {
    expect(askSheet({ kind: 'key', id: 1, func: 'get_aim_dir', prompt: 'Direction?' }, screen())).toBeNull();
    expect(askSheet({ kind: 'wait', id: 1, func: 'do_cmd_locate' }, screen())).toBeNull();
    expect(askSheet(null, screen())).toBeNull();
  });
});

describe('Sil-Q typed answers', () => {
  it('asks for amounts with half and all at hand', () => {
    const ask: Ask = { kind: 'quantity', id: 16, max: 20 };
    expect(askSheet(ask, screen())).toMatchObject({
      title: 'How many?',
      input: { numeric: true, value: '1', suggestions: ['1', '10', '20'] },
    });
    expect(keysOf(ask, { type: 'text', text: '10' })).toEqual([...codes('10'), 13]);
  });

  it('replaces what is in the field, and leaves it alone when unchanged', () => {
    const name: Ask = { kind: 'name', id: 7, prompt: ' Name', value: 'nameless', max: 13 };
    expect(askSheet(name, screen({}, { inDungeon: false }))).toMatchObject({
      title: 'Your name',
      input: { value: 'nameless', maxLength: 13 },
      actions: [{ id: 'key:9', label: 'Random name' }],
      cancel: 'Start over',
    });
    expect(keysOf(name, { type: 'text', text: 'nameless' })).toEqual([13]);
    expect(keysOf(name, { type: 'text', text: 'Bór' })).toEqual([
      ...Array<number>(8).fill(8),
      ...codes('Br'),
      13,
    ]);
  });

  it('offers the saved characters where the title screen asks for a name', () => {
    const ask: Ask = { kind: 'string', id: 2, prompt: 'c) Open saved character', value: '<name>', max: 13 };
    expect(askSheet(ask, screen({}, { inDungeon: false, saves: ['Beren', 'Luthien'] }))).toMatchObject({
      title: 'Open a saved character',
      input: { value: 'Beren', suggestions: ['Beren', 'Luthien'], submit: 'Open' },
    });
  });

  it('cleans prompts for titles', () => {
    expect(question('Drop which item? ')).toBe('Drop which item?');
    expect(question('Note: ')).toBe('Note');
    expect(question('Inscription (ESC to cancel): ')).toBe('Inscription');
  });

  it('shows a message to go past while a page is open', () => {
    expect(moreSheet(3, screen({ 0: 'You cannot do that. -more-' }))).toMatchObject({
      id: 'more-3',
      text: ['You cannot do that.'],
      cancel: 'Continue',
    });
  });

  it('takes nothing for no question or an unreadable one', () => {
    expect(parseAsk('')).toBeNull();
    expect(parseAsk('{"kind":')).toBeNull();
    expect(parseAsk('{"kind":"check","id":1,"prompt":"Sure? "}')).toEqual({
      kind: 'check',
      id: 1,
      prompt: 'Sure? ',
    });
  });
});

// Sil's own pages of help, as it draws them (show_help_screen).
const HELP_1 = [
  '',
  '  Movement etc                                      Miscellaneous',
  '',
  '   7 8 9   Use the numbers or arrow keys           f/F fire from quiver 1/2',
  '    \\|/    to move, attack, or open doors            s sing',
  '   4-5-6   (You may need numlock)                    S stealth mode',
  '    /|\\                                              n repeat last command',
  '   1 2 3   Use 5 or z to wait a turn (& search)      R repeat next command',
  '',
  '   Use shift or . to move continuously               l look (at things)',
  '     - direction 5 or z rests until healed           L look (around dungeon)',
  '                                                     M display map of level',
  '   Use control or / to interact with a square:',
  '     - tunnels through rubble/walls                  m main menu',
  '     - closes open doors                           Tab display ability screen',
  '     - bashes closed doors                           @ display character sheet',
  '     - disarms floor traps                           O set options',
  '     - disarms/opens chests and searches skeletons',
  '     - attacks monsters without moving              ^s save',
  '                                                    ^x save and quit',
  '   Interacting with your own square also:            Q abort current game',
  '     - picks up an item',
  '     - uses a staircase/forge',
  '     - can be done by pressing ,                     (press any key)',
];
const HELP_2 = [
  '',
  '  Terrain                 Items                    Item Commands',
  '',
  '   # wall                  | blades                 u use',
  '   % quartz vein           / axes & polearms        d drop',
  '   : rubble                \\ blunt weapons          x examine',
  '   + closed door           ( soft armour            t throw',
  "   ' open door             [ mail                  ^t throw (auto-target)",
  '   +++ warded doors        ) shields                k destroy',
  '   > staircase down        ] misc armour            { inscribe',
  '   < staircase up          = rings',
  '   0 forge                 " amulets',
  '   ^ trap                  ~ light sources',
  '   ; warding glyph         } bows',
  '   . empty floor           - arrows',
  '                           , food',
  '                           ! potions',
  '                           _ staves',
  '                           ? instruments',
  '                           ! flasks of oil',
  '',
  '',
  '',
  '                                                     (press any key)',
];
const page = (lines: string[]) => screen(Object.fromEntries(lines.map((line, y) => [y, line])));

describe('pages drawn for 80 columns', () => {
  const help: Ask = { kind: 'wait', id: 4, func: 'do_cmd_help' };
  const plain = (text: GameSheet['text']) =>
    (text ?? []).map((line) => (typeof line === 'string' ? line : line.map((run) => run.text).join('')));

  it('shows the columns of the help one under the other, none too wide for a phone', () => {
    const first = askSheet(help, page(HELP_1))!;
    const text = plain(first.text);
    expect(first).toMatchObject({
      title: 'Help',
      subtitle: 'Page 1 of 3',
      preformatted: true,
      cancel: 'Close',
    });
    expect(first.actions?.map((action) => action.label)).toEqual(['Next page']);
    expect(text[0]).toBe('Movement etc');
    expect(text).toContain('  - disarms/opens chests and searches skeletons');
    expect(text.slice(text.indexOf('Miscellaneous'))).toEqual([
      'Miscellaneous',
      'f/F fire from quiver 1/2',
      '  s sing',
      '  S stealth mode',
      '  n repeat last command',
      '  R repeat next command',
      '',
      '  l look (at things)',
      '  L look (around dungeon)',
      '  M display map of level',
      '',
      '  m main menu',
      'Tab display ability screen',
      '  @ display character sheet',
      '  O set options',
      '',
      ' ^s save',
      ' ^x save and quit',
      '  Q abort current game',
    ]);
    // Every word of the page is there.
    const words = (lines: string[]) => lines.join(' ').split(/\s+/).filter(Boolean).sort();
    expect(words(text)).toEqual(words(HELP_1.map((line) => line.replace('(press any key)', ''))));
    const second = askSheet(help, page(HELP_2))!;
    expect(plain(second.text).filter((line) => /^(Terrain|Items|Item Commands)$/.test(line))).toHaveLength(3);
    expect(second.actions?.map((action) => action.label)).toEqual(['Previous page', 'Next page']);
    expect(Math.max(...[...text, ...plain(second.text)].map((line) => line.length))).toBeLessThan(50);
  });

  it('turns the pages with the keys of the game, and closes from any of them', () => {
    const [previous, next] = askSheet(help, page(HELP_2))!.actions!;
    expect(keysOf(help, { type: 'action', id: previous!.id })).toEqual([45]);
    expect(keysOf(help, { type: 'action', id: next!.id })).toEqual([32]);
    // (Escape only turns the page there.)
    expect(helpPage(page(HELP_1))).toBe(0);
    expect(keysOf(help, { type: 'cancel' }, { page: 0 })).toEqual([27, 27, 27]);
    expect(keysOf(help, { type: 'cancel' }, { page: 2 })).toEqual([27]);
    expect(helpPage(screen({ 1: 'Something else' }))).toBe(-1);
    expect(askSheet(help, screen({ 1: 'Something else' }))).toBeNull();
  });

  it('shows the scores', () => {
    const scores: Ask = { kind: 'wait', id: 5, func: 'display_scores_aux' };
    const one = askSheet(
      scores,
      screen({
        1: '               Names of the Fallen',
        3: '  1.   250 ft  Thumbs the Noldo of the House of Feanor',
        4: '               Slain by a Wolf deep within',
        5: '               Angband after 812 turns.',
        23: '               (press any key)',
      }),
    )!;
    expect(one).toMatchObject({ title: 'Names of the Fallen', cancel: 'Continue' });
    expect(one.items).toEqual([
      {
        id: '1',
        key: '1',
        label: 'Thumbs the Noldo of the House of Feanor',
        detail: '250 ft · Slain by a Wolf deep within Angband after 812 turns.',
      },
    ]);
    expect(one.actions).toBeUndefined();
    expect(keysOf(scores, { type: 'cancel' })).toEqual([27]);
  });
});
