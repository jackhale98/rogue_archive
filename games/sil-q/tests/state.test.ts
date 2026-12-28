import { describe, expect, it } from 'vitest';
import type { Grid } from '@rogue-archive/term-view';
import type { TouchAction } from '@rogue-archive/game-api';
import {
  CHOOSE,
  OIL,
  controlsFor,
  isMapCommand,
  keyToSil,
  LOAD,
  mapLead,
  SIL_COMMANDS,
  stepsTo,
  type DockState,
} from '../adapter/input.ts';
import {
  aimPrompt,
  birthStep,
  currentColumn,
  detectContext,
  isDeathMenu,
  tombstoneName,
  isLoadPrompt,
  itemPrompt,
  mapOverlay,
  parseState,
  playerCell,
  screenChoices,
  songPrompt,
  statusTags,
  type BirthStep,
} from '../adapter/state.ts';

const actions = (layout: { actions: (string | TouchAction)[] }): TouchAction[] =>
  layout.actions.map((action) => (typeof action === 'string' ? { command: action } : action));

function grid(lines: string[], cursor?: Grid['cursor']): Grid {
  const cols = 80;
  const rows = 24;
  const cells = new Uint8Array(cols * rows * 2);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      cells[(y * cols + x) * 2] = (lines[y]?.[x] ?? ' ').charCodeAt(0);
      cells[(y * cols + x) * 2 + 1] = 1;
    }
  return { cols, rows, cells, cursor };
}

const state = (fields: Partial<Record<number, number>>) => {
  // Defaults as the port sends them for an ordinary character: no song, fed, light that does not burn out.
  const raw = new Int32Array(50);
  raw[14] = raw[15] = 100;
  raw[16] = 3000;
  raw[24] = 2;
  raw[25] = -1;
  raw[30] = -1;
  for (const [i, v] of Object.entries(fields)) raw[Number(i)] = v!;
  return parseState(raw);
};
const DUNGEON = { 0: 1, 1: 20, 2: 28, 5: 1, 6: 40, 7: 10, 8: 0, 9: 0, 11: 1 };
/** Waiting for a map command (ST_COMMAND). */
const inDungeon = state({ ...DUNGEON, 43: 1 });
/** Waiting for something else: a prompt, a menu, a page. */
const asking = state(DUNGEON);

// Screens as the game draws them (from the conformance harness's output).
const TITLE = grid([
  '',
  ...Array(18).fill(''),
  '                    a) Tutorial',
  '                    b) New character',
  '                    c) Open saved character',
  '                    d) Quit',
]);
const MAP = [
  '',
  'nameless',
  '',
  'Str        0',
  "Dex        2                                   #+#%%%'#",
  'Con        2                                   #......#',
  'Gra        2                                   #..@...#',
];

describe('Sil-Q state', () => {
  it('parses the snapshot and finds the player on screen', () => {
    expect(inDungeon).toMatchObject({ inDungeon: true, hp: 20, maxHp: 28, depth: 1, waiting: true });
    expect(playerCell(inDungeon)).toEqual({ x: 53, y: 11 });
    expect(playerCell(state({}))).toBeNull();
  });

  it('parses the read-only context fields', () => {
    const fields = state({
      12: 2,
      13: 1,
      14: 5,
      26: 1,
      27: 2,
      28: 1,
      29: 2000,
      30: 500,
      31: 3,
      32: 1,
      33: 1,
      34: 24,
    });
    expect(fields).toMatchObject({
      keyset: 2,
      stealthMode: true,
      song1: 5,
      song2: 100,
      underFeature: 'down',
      underObject: 'crown',
      onTheRun: true,
      newExp: 2000,
      abilityCost: 500,
      monstersInView: 3,
      monstersAdjacent: 1,
      bow: true,
      quiver1: 24,
    });
  });

  it('shows the sidebar status in tags', () => {
    expect(statusTags(inDungeon)).toEqual([]);
    const texts = (fields: Partial<Record<number, number>>) =>
      statusTags(state(fields)).map((tag) => tag.text);
    expect(texts({ 13: 1, 14: 0, 15: 7 })).toEqual(['Stealth', '♪ Elbereth + the Trees']);
    expect(texts({ 16: 1500 })).toEqual(['Hungry']);
    expect(texts({ 16: 500 })).toEqual(['Weak']);
    expect(texts({ 16: 0 })).toEqual(['Starving']);
    expect(texts({ 16: 6000 })).toEqual(['Full']);
    expect(texts({ 17: 3, 18: 2, 19: 4, 20: 12, 21: 30, 22: 60, 23: 1 })).toEqual([
      'Entranced',
      'Blind',
      'Confused',
      'Afraid',
      'Poisoned 12',
      'Bleeding 30',
      'Heavy stun',
    ]);
    expect(texts({ 24: 1, 25: 80 })).toEqual(['Slow', 'Light 80']);
    expect(texts({ 25: 1500 })).toEqual([]);
  });

  it('reads song and aim prompts', () => {
    expect(songPrompt('(Songs: s,f,h, * to see) Sing which song: ')).toEqual({
      songs: ['f', 'h'],
      exchange: false,
    });
    expect(songPrompt('(Songs: s,a,c,x) Sing which song: ')).toEqual({ songs: ['a', 'c'], exchange: true });
    expect(songPrompt('Drop which item?')).toBeNull();
    expect(aimPrompt("Direction ('f' for closest, '*' to choose a target, ESC to cancel)? ")).toBe('closest');
    expect(aimPrompt("Direction ('f' for target, '*' to re-target, ESC to cancel)? ")).toBe('target');
    expect(aimPrompt('Direction (Escape to cancel)? ')).toBeNull();
  });

  it('reads lettered choices', () => {
    expect(screenChoices(TITLE).map(({ key, label }) => ({ key, label }))).toEqual([
      { key: 'a', label: 'Tutorial' },
      { key: 'b', label: 'New character' },
      { key: 'c', label: 'Open saved character' },
      { key: 'd', label: 'Quit' },
    ]);
  });

  it('follows character creation step by step', () => {
    const help = (first: string, second: string) => [...Array<string>(20).fill(''), first, second];
    const houses = grid([
      '  Character Creation:',
      '',
      '  a) Noldor      a) House of Feanor        Str +0',
      '  b) Sindar      b) House of Fingolfin     Dex +2',
      '  c) Naugrim     c) House of Finarfin      Con +2',
      '  d) Edain                                 Gra +2',
      ...Array<string>(14).fill(''),
      '  Arrow keys navigate the menu    Enter select the current menu item',
      '           * random menu item       ESC restart the character',
    ]);
    expect(birthStep(houses)).toBe('menu');
    expect(currentColumn(screenChoices(houses, undefined, true)).map((choice) => choice.label)).toEqual([
      'House of Feanor',
      'House of Fingolfin',
      'House of Finarfin',
    ]);
    const steps: [string, string, string][] = [
      ['  Arrow keys allocate points to stats     ESC restart the character', '', 'stats'],
      ['  Arrow keys allocate points to skills    ESC restart the character', '', 'skills'],
      ['  Enter accept history                    ESC restart the character', '', 'history'],
      ['  Enter accept age/height/weight          ESC restart the character', '', 'body'],
      ['  Enter accept name                       ESC restart the character', '', 'name'],
    ];
    for (const [first, second, step] of steps) expect(birthStep(grid(help(first, second)))).toBe(step);
    expect(birthStep(TITLE)).toBeNull();

    // The dock reads top to bottom, OK (Accept) last, nearest the thumb.
    const dock = (birth: BirthStep, choices: { key: string; label: string }[] = []) =>
      controlsFor('title', { hp: 0, maxHp: 0, run: false, birth }, choices);
    const menu = dock('menu', [
      { key: 'a', label: 'House of Feanor' },
      { key: 'b', label: 'House of Fingolfin' },
    ]);
    expect(menu.reading).toBe(true);
    expect(actions(menu).map((action) => action.command)).toEqual([
      `${CHOOSE}a`,
      `${CHOOSE}b`,
      'random-choice',
      'cancel',
      'confirm',
    ]);
    expect(actions(dock('stats')).map((action) => action.command)).toEqual([
      'move-n',
      'move-s',
      'move-w',
      'move-e',
      'cancel',
      'confirm',
    ]);
    expect(actions(dock('history')).map((action) => action.command)).toContain('reroll');
    expect(actions(dock('name')).map((action) => action.command)).toContain('random-name');
  });

  it('reads item prompts', () => {
    expect(itemPrompt('(Inven: a-b, * to see, / for Equip, ESC) Drop which item?')).toEqual({
      letters: ['a', 'b'],
      canShow: true,
      switchTo: 'Equip',
      floor: false,
    });
    expect(itemPrompt('You see nothing.')).toBeNull();
  });

  it('tells what the game is waiting for', () => {
    const waitingTitle = state({ 11: 1 });
    expect(detectContext(TITLE, state({}))).toBe('busy');
    expect(detectContext(TITLE, waitingTitle)).toBe('title');
    expect(detectContext(grid(MAP), inDungeon)).toBe('map');
    const top = (text: string, cursor?: Grid['cursor']) =>
      detectContext(grid([text, ...MAP.slice(1)], cursor), asking);
    expect(top('The Orc skirmisher hits you. -more-')).toBe('more');
    expect(top('Are you sure you want to step on the trap? [y/n]')).toBe('yesno');
    expect(top("Direction ('f' for closest, '*' to choose a target, ESC to cancel)? ")).toBe('aim');
    expect(top('Direction (Escape to cancel)? ')).toBe('direction');
    expect(top('(Songs: s,f,h, * to see) Sing which song: ')).toBe('song');
    expect(top('You are on an open floor  [(t)arget, (m)anual, <dir>]')).toBe('targeting');
    // A look prompt with more to show is still look mode (Space shows the rest).
    expect(top('You see an Orc archer -more- [(r)ecall, (t)arget, (m)anual, <dir>]')).toBe('targeting');
    expect(top('(Inven: a-a, * to see, ESC) Eat which item?')).toBe('item');
    expect(top('Inscription: ', { x: 13, y: 0, visible: true })).toBe('text');
    const list = grid([
      '(Inven: a-b, * to see, ESC) Eat which item?',
      'nameless                       a) 3 Fragments of Lembas',
      '                               b) 2 Wooden Torches (2000 turns)',
    ]);
    // The list, its "a) " labels included, without the blanks it cleared beside it.
    const open = state({ ...DUNGEON, 44: 1, 45: 29, 46: 1, 47: 51, 48: 3 });
    expect(mapOverlay(list, open)).toEqual({ x: 31, y: 1, width: 32, height: 2 });
    expect(mapOverlay(list, inDungeon)).toBeNull();
  });

  it('takes a pack of monster letters for the map: the game says it waits for a command', () => {
    const packs = [
      ...MAP.slice(0, 4),
      '                          ###########',
      '                          #.CCCC....#',
      '                          #.@CCC.ooo#',
    ];
    expect(detectContext(grid(packs), inDungeon)).toBe('map');
    // The same screen while a page or prompt is open is not the map, whatever is drawn.
    expect(detectContext(grid(packs), asking)).toBe('menu');
  });

  it('knows pages with little or no text (the skills list, an empty file)', () => {
    const page = { 44: 1, 45: 0, 46: 1, 47: 80, 48: 23, 49: 1 };
    const skills = grid(['', ' Skills', '', ' a) Melee', ' b) Archery']);
    const abilities = state({ ...DUNGEON, ...page });
    expect(abilities).toMatchObject({ page: true, screens: 1 });
    expect(detectContext(skills, abilities)).toBe('menu');
    expect(detectContext(grid([...Array(22).fill(''), ' (press ESC to exit)']), abilities)).toBe('menu');
  });
});

describe('Sil-Q keys and docks', () => {
  const none = { shift: false, ctrl: false, alt: false, meta: false };
  it('maps keys to what Sil reads', () => {
    expect(keyToSil({ type: 'key', key: 'ArrowUp', code: 'ArrowUp', modifiers: none })).toEqual([56]);
    expect(
      keyToSil({ type: 'key', key: 'ArrowUp', code: 'ArrowUp', modifiers: { ...none, shift: true } }),
    ).toEqual([46, 56]);
    expect(keyToSil({ type: 'key', key: '4', code: 'Numpad4', modifiers: none })).toEqual([52]);
    expect(keyToSil({ type: 'key', key: 'Escape', code: 'Escape', modifiers: none })).toEqual([27]);
    expect(keyToSil({ type: 'key', key: 's', code: 'KeyS', modifiers: { ...none, ctrl: true } })).toEqual([
      19,
    ]);
    expect(keyToSil({ type: 'key', key: 'Shift', code: 'ShiftLeft', modifiers: none })).toBeNull();
  });

  it('has unique command ids, and every dock action is a command or a choice', () => {
    const ids = new Set(SIL_COMMANDS.map((command) => command.id));
    expect(ids.size).toBe(SIL_COMMANDS.length);
    const choices = [{ key: 'a', label: 'Tutorial' }];
    for (const context of [
      'title',
      'load',
      'map',
      'more',
      'yesno',
      'direction',
      'aim',
      'song',
      'targeting',
      'item',
      'menu',
      'text',
      'busy',
    ] as const) {
      const layout = controlsFor(
        context,
        { hp: 10, maxHp: 28, run: false },
        choices,
        {
          canShow: true,
          switchTo: 'Equip',
          floor: true,
        },
        ['Thorin'],
      );
      for (const action of actions(layout)) {
        const known =
          ids.has(action.command) ||
          action.command.startsWith(CHOOSE) ||
          action.command.startsWith(LOAD) ||
          action.command.startsWith(OIL) ||
          action.command.startsWith('shell:');
        expect(known, `${context}: ${action.command}`).toBe(true);
        for (const alternate of action.alternates ?? []) expect(ids.has(alternate), alternate).toBe(true);
      }
    }
  });

  it('offers item letters before the list is shown, and names once it is', () => {
    const before = controlsFor('item', { hp: 1, maxHp: 1, run: false }, [{ key: 'a', label: '' }], {
      canShow: true,
      switchTo: null,
      floor: false,
    });
    expect(actions(before).map((action) => action.label ?? action.command)).toEqual([
      'a',
      'Show items',
      'Cancel',
    ]);
    const after = controlsFor(
      'item',
      { hp: 1, maxHp: 1, run: false },
      [{ key: 'a', label: '3 Fragments of Lembas' }],
      {
        canShow: true,
        switchTo: null,
        floor: false,
      },
    );
    expect(actions(after).map((action) => action.label ?? action.command)).toEqual([
      'a) 3 Fragments of Lembas',
      'Cancel',
    ]);
  });

  it('offers saved characters at the title menu and at the name prompt', () => {
    const menu = [{ key: 'c', label: 'Open saved character' }];
    const title = controlsFor('title', { hp: 0, maxHp: 0, run: false }, menu, null, ['Thorin']);
    expect(actions(title)[0]).toMatchObject({ command: `${LOAD}Thorin`, label: 'Continue Thorin' });
    // Not during character creation, whose choices are races and houses.
    const creation = controlsFor(
      'title',
      { hp: 0, maxHp: 0, run: false },
      [{ key: 'a', label: 'Noldor' }],
      null,
      ['Thorin'],
    );
    expect(actions(creation).some((action) => action.command.startsWith(LOAD))).toBe(false);
    const prompt = grid([...Array(21).fill(''), '                    c) Open saved character       <name>'], {
      x: 50,
      y: 21,
      visible: true,
    });
    expect(isLoadPrompt(prompt)).toBe(true);
    expect(detectContext(prompt, state({ 11: 1 }))).toBe('load');
  });
});

describe('Sil-Q situational docks', () => {
  const base: DockState = { hp: 28, maxHp: 28, run: false };
  const labels = (layout: { actions: (string | TouchAction)[] }) =>
    actions(layout).map((action) => action.label ?? action.command);
  const commands = (layout: { actions: (string | TouchAction)[] }) =>
    actions(layout).map((action) => action.command);

  it('offers a target only at aim prompts', () => {
    expect(commands(controlsFor('direction', base))).toEqual(['cancel']);
    const aim = controlsFor('aim', {
      ...base,
      prompt: "Direction ('f' for closest, '*' to choose a target)? ",
    });
    expect(labels(aim)).toEqual(['Nearest', 'Choose target', 'Cancel']);
    expect(commands(aim)).toEqual(['aim-nearest', 'choose-target', 'cancel']);
    const targeted = controlsFor('aim', {
      ...base,
      prompt: "Direction ('f' for target, '*' to re-target)? ",
    });
    expect(labels(targeted)).toEqual(['Target', 'Re-target', 'Cancel']);
  });

  it('offers what the look prompt takes', () => {
    const monster = controlsFor('targeting', {
      ...base,
      prompt: 'You see an Orc archer (unhurt) [(r)ecall, (t)arget, (m)anual, <dir>]',
    });
    expect(commands(monster)).toEqual(['select-target', 'next-target', 'recall', 'cancel']);
    const manual = controlsFor('targeting', { ...base, prompt: 'You see a wall  [(a)uto, <dir>]' });
    expect(commands(manual)).toEqual(['cancel']);
  });

  it('names songs at the song prompt and marks the one being sung', () => {
    const layout = controlsFor('song', { ...base, song1: 7 }, [
      { key: 'f', label: 'Staunching' },
      { key: 'h', label: 'the Trees' },
      { key: 's', label: 'Stop singing' },
    ]);
    expect(actions(layout)).toEqual([
      { command: `${CHOOSE}f`, label: 'Staunching' },
      { command: `${CHOOSE}h`, label: 'the Trees', active: true },
      { command: `${CHOOSE}s`, label: 'Stop singing' },
      { command: 'cancel', label: 'Cancel' },
    ]);
  });

  it('leads with what is underfoot', () => {
    expect(mapLead(base)).toBeNull();
    expect(mapLead({ ...base, underFeature: 'down' })?.command).toBe('downstairs');
    expect(mapLead({ ...base, underFeature: 'up' })?.command).toBe('upstairs');
    expect(mapLead({ ...base, underFeature: 'forge' })).toMatchObject({
      command: 'smithing',
      label: 'Smith',
    });
    expect(mapLead({ ...base, underObject: 'object' })?.command).toBe('pickup');
    expect(mapLead({ ...base, underObject: 'crown' })?.command).toBe('prise');
    // Escaping with a Silmaril: Up, even on a down staircase.
    expect(mapLead({ ...base, onTheRun: true, underFeature: 'down' })?.command).toBe('upstairs');
    expect(mapLead({ ...base, newExp: 400, abilityCost: 500 })).toBeNull();
    expect(mapLead({ ...base, newExp: 600, abilityCost: 500 })?.command).toBe('abilities');
  });

  it('changes the map dock with the situation', () => {
    const exploring = controlsFor('map', { ...base, underObject: 'object', stealthMode: true });
    expect(commands(exploring)).toEqual(['pickup', 'stealth', 'rest', 'inventory', 'look', 'shell:palette']);
    expect(actions(exploring)[1]).toMatchObject({ active: true });
    expect(commands(controlsFor('map', { ...base, doorsAdjacent: 1 }))[1]).toBe('alternate');
    const inView = controlsFor('map', { ...base, monstersInView: 2, song1: 0 });
    expect(labels(inView).slice(0, 3)).toEqual(['throw', 'Sing: Elbereth', 'stealth']);
    const archer = controlsFor('map', { ...base, monstersInView: 1, bow: true, quiver1: 20 });
    expect(commands(archer)[0]).toBe('fire');
    const melee = controlsFor('map', { ...base, monstersInView: 1, monstersAdjacent: 1 });
    expect(commands(melee).slice(0, 4)).toEqual(['hold', 'sing', 'throw', 'exchange']);
    const hurt = controlsFor('map', { ...base, hp: 5, monstersInView: 1, monstersAdjacent: 1 });
    expect(commands(hurt).slice(0, 2)).toEqual(['quaff', 'eat']);
    const escape = controlsFor('map', { ...base, hp: 5, monstersInView: 1, underFeature: 'up' });
    expect(commands(escape).slice(0, 2)).toEqual(['upstairs', 'quaff']);
    // Wounded with no one about: rest.
    expect(actions(controlsFor('map', { ...base, hp: 5 }))[1]).toMatchObject({
      command: 'rest',
      emphasis: 'primary',
    });
    // A flask of oil: Oil throws it (Look gives way in view; it replaces Throw in melee).
    const oily = controlsFor('map', { ...base, monstersInView: 1, flask: 'c' });
    expect(commands(oily)).toEqual(['throw', `${OIL}c`, 'sing', 'stealth', 'inventory', 'shell:palette']);
    expect(actions(oily)[1]).toMatchObject({ label: 'Oil', alternates: ['throw', 'throw-nearest'] });
    expect(
      commands(controlsFor('map', { ...base, monstersInView: 1, monstersAdjacent: 1, flask: 'a' }))[2],
    ).toBe(`${OIL}a`);
    expect(state({ 37: 3 }).flask).toBe('c');
    expect(state({}).flask).toBe('');
    // A latched Run is shown in every situation.
    expect(commands(controlsFor('map', { ...base, run: true, monstersInView: 1 }))).toContain('run');
  });

  it('walks the look cursor to a cell', () => {
    const keys = (dx: number, dy: number) => String.fromCharCode(...stepsTo(dx, dy));
    expect(keys(3, -2)).toBe('996');
    expect(keys(-1, 4)).toBe('1222');
    expect(keys(-2, 0)).toBe('44');
    expect(keys(0, 0)).toBe('');
  });

  it('marks the commands a keyset remaps', () => {
    const map = SIL_COMMANDS.filter(isMapCommand).map((command) => command.id);
    expect(map).toContain('rest');
    expect(map).toContain('look');
    expect(map).not.toContain('move-n');
    expect(map).not.toContain('yes');
    expect(map).not.toContain('run');
  });
});

describe('the start and end of a game by touch', () => {
  const notInDungeon = state({ 11: 1 });
  // files.c print_tomb() and final_menu(), as drawn after "Q" (killing the character).
  const DEATH = grid([
    '',
    '',
    '               You have been slain',
    "        50 ft  Thumbs of Feanor's House",
    '               Slain by their own hand',
    '               after 0 turns.  (14 Nov 2026)',
    '',
    '',
    '',
    '',
    '   ____________________________________________________',
    '',
    '     #.....#   a) View scores',
    '      .....    b) View inventory and equipment',
    '       ...     c) View dungeon',
    '       #@#     d) View final messages',
    '       ...     e) View character sheet',
    '      .....    f) Add comment to notes',
    '     #.....#   g) Save character sheet',
    '               h) Exit',
  ]);

  it('reads the death menu and the name on the tombstone', () => {
    expect(isDeathMenu(DEATH)).toBe(true);
    expect(detectContext(DEATH, notInDungeon)).toBe('death');
    expect(tombstoneName(DEATH)).toBe('Thumbs');
    expect(isDeathMenu(TITLE)).toBe(false);
  });

  it('leads the death menu with the way back to the title, the rest as plain buttons', () => {
    const layout = actions(controlsFor('death', { hp: 0, maxHp: 0, run: false }, screenChoices(DEATH)));
    expect(layout.at(-1)).toMatchObject({
      command: `${CHOOSE}h`,
      label: 'Back to title',
      emphasis: 'primary',
    });
    expect(layout.map((action) => action.label)).toEqual([
      'Scores',
      'Inventory',
      'Dungeon',
      'Messages',
      'Character',
      'Add a note',
      'Save character sheet',
      'Back to title',
    ]);
    expect(layout.filter((action) => action.emphasis === 'primary')).toHaveLength(1);
  });

  it("answers the '@' verification of killing the character with a button", () => {
    const top = "Please verify ABORTING by typing the '@' sign: ";
    const screen = grid([top, ...Array(23).fill('')], { x: top.length, y: 0, visible: true });
    expect(detectContext(screen, asking)).toBe('verify');
    const layout = actions(controlsFor('verify', { hp: 1, maxHp: 1, run: false }));
    expect(layout.map((action) => action.command)).toEqual([`${CHOOSE}@`, 'cancel']);
    expect(SIL_COMMANDS.find((command) => command.id === 'suicide')?.keys).toEqual(['Q'.charCodeAt(0)]);
  });

  it("names a dead character's savefile for what it does", () => {
    const choices = [
      { key: 'a', label: 'Tutorial' },
      { key: 'b', label: 'New character' },
      { key: 'c', label: 'Open saved character' },
    ];
    const labels = actions(
      controlsFor(
        'title',
        { hp: 0, maxHp: 0, run: false },
        choices,
        null,
        ['Beren', 'Thumbs'],
        new Set(['Thumbs']),
      ),
    ).map((action) => action.label);
    expect(labels).toContain('Continue Beren');
    expect(labels).toContain('New from Thumbs (dead)');
  });
});
