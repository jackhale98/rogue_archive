// SPDX-License-Identifier: CC-BY-SA-3.0
import { describe, expect, it } from 'vitest';
import {
  buttonsFor,
  commandsSheet,
  engineAnswer,
  padKind,
  parseUi,
  reportSheet,
  runsOf,
  sheetFor,
  shortName,
  statusSheet,
  stripTags,
  type CddaUi,
} from '../adapter/ui.ts';
import {
  aimingText,
  besideTheMap,
  canvasSize,
  describedText,
  directionPrompt,
  legendText,
  mapCanvasSize,
  mapScale,
  place,
  shownFor,
  unwrap,
} from '../adapter/view.ts';

describe('Cataclysm: DDA text', () => {
  it('turns colour tags into runs, nested ones too', () => {
    expect(runsOf('a <color_light_red>hurt <color_c_yellow>very</color> bad</color> day')).toEqual([
      { text: 'a ' },
      { text: 'hurt ', color: '#ff9696' },
      { text: 'very', color: '#ffff00' },
      { text: ' bad', color: '#ff9696' },
      { text: ' day' },
    ]);
  });
  it('leaves ordinary text to the page, and reads highlights by their first colour', () => {
    expect(runsOf('<color_light_gray>plain</color>')).toEqual([{ text: 'plain' }]);
    expect(runsOf('<color_light_green_red>x</color>')).toEqual([{ text: 'x', color: '#00ff00' }]);
    expect(runsOf('<good>+1</good>')).toEqual([{ text: '+1', color: '#006e00' }]);
  });
  it('keeps other angle brackets', () => {
    expect(stripTags('< Back <color_red>[E]</color> a<b')).toBe('< Back [E] a<b');
  });
  it('shortens action names to a button', () => {
    expect(shortName({ id: 'x', name: 'Toggle safe mode' })).toBe('Safe mode');
    expect(shortName({ id: 'x', name: 'Mark with count' })).toBe('Mark');
    expect(shortName({ id: 'x', name: 'examine' })).toBe('Examine');
    expect(shortName({ id: 'SOMETHING' })).toBe('SOMETHING');
  });
});

const menu: CddaUi = {
  context: 'UILIST',
  actions: [{ id: 'UILIST.UP' }, { id: 'UILIST.DOWN' }, { id: 'CONFIRM' }, { id: 'UILIST.QUIT' }],
  screen: {
    id: 7,
    kind: 'list',
    text: 'Execute which action?\nChoose well.',
    items: [
      { i: 0, label: 'Open a door', key: 'o', current: true },
      { i: 3, label: '<color_red>Burn</color>', off: true },
    ],
  },
};

describe('Cataclysm: DDA sheets', () => {
  it('shows a menu with its question as the title', () => {
    expect(sheetFor(menu)).toMatchObject({
      id: 'cdda:7',
      title: 'Execute which action?',
      text: ['Choose well.'],
      items: [
        { id: '0', key: 'o', label: 'Open a door', current: true },
        { id: '3', label: [{ text: 'Burn', color: '#ff0000' }], disabled: 'Not possible now' },
      ],
      select: 'one',
      cancel: 'Back',
    });
  });
  it('answers it by the entry, and leaves by the way out the menu has', () => {
    expect(engineAnswer(menu, { type: 'item', id: '3' })).toEqual({ call: 'choice', screen: 7, index: 3 });
    expect(engineAnswer(menu, { type: 'cancel' })).toEqual({ call: 'action', action: 'UILIST.QUIT' });
  });
  it('has no way out of a menu the game insists on', () => {
    expect(sheetFor({ ...menu, screen: { ...menu.screen!, insists: true } })?.cancel).toBeNull();
  });
  it('leaves a menu with something drawn beside it to the game', () => {
    expect(sheetFor({ ...menu, screen: { ...menu.screen!, beside: true } })).toBeNull();
  });

  const question: CddaUi = {
    context: 'YESNO',
    actions: [{ id: 'YES' }, { id: 'NO' }],
    screen: {
      id: 9,
      kind: 'question',
      text: 'Really step into the <color_red>fire</color>?',
      insists: true,
      items: [
        { i: 0, id: 'YES', label: 'Yes', key: 'Y' },
        { i: 1, id: 'NO', label: 'No', key: 'N', current: true },
      ],
    },
  };
  it('asks a question with the game’s own answers', () => {
    const sheet = sheetFor(question)!;
    expect(sheet).toMatchObject({ title: 'Really step into the fire?', cancel: null, size: 'question' });
    expect(sheet.actions).toEqual([
      { id: 'choose:0', label: 'Yes', key: 'Y' },
      { id: 'choose:1', label: 'No', key: 'N' },
    ]);
    expect(engineAnswer(question, { type: 'action', id: 'choose:1' })).toEqual({
      call: 'choice',
      screen: 9,
      index: 1,
    });
  });
  it('leaves out the note on the keys, also inside a colour', () => {
    const text = '<color_light_red>Open the diary? (Case Sensitive)</color>';
    expect(sheetFor({ ...question, screen: { ...question.screen!, text } })).toMatchObject({
      title: 'Open the diary?',
      text: [],
    });
  });
  it('reads a menu drawn as a table', () => {
    const hand: CddaUi = {
      context: 'UILIST',
      actions: [{ id: 'UILIST.QUIT' }],
      screen: {
        id: 4,
        kind: 'list',
        text: '  Stop wielding jackhammer?    | Moves  ',
        items: [
          { i: 0, label: 'Store in inventory           |', key: '1', off: true },
          { i: 1, label: 'Drop item                    | 0      ', key: '2' },
        ],
      },
    };
    expect(sheetFor(hand)).toMatchObject({
      title: 'Stop wielding jackhammer?',
      items: [
        { label: 'Store in inventory', disabled: 'Not possible now' },
        { label: 'Drop item', detail: 'Moves: 0' },
      ],
    });
    // A bar in one entry only is part of its name.
    const other = {
      ...hand,
      screen: {
        ...hand.screen!,
        items: [
          { i: 0, label: 'a | b' },
          { i: 1, label: 'c' },
        ],
      },
    };
    expect(sheetFor(other)!.items!.map((item) => item.label)).toEqual(['a | b', 'c']);
  });
  it('lists a command that is an entry of the menu once', () => {
    const vehicle: CddaUi = {
      context: 'UILIST',
      actions: [{ id: 'UILIST.QUIT' }],
      screen: {
        id: 3,
        kind: 'list',
        title: 'Select an action',
        items: [{ i: 0, label: 'Examine vehicle', key: 'e' }],
        actions: [
          { id: 'EXAMINE', name: 'Examine', key: 'e' },
          { id: 'HELP', name: 'Help', key: '?' },
        ],
      },
    };
    expect(sheetFor(vehicle)!.actions?.map((action) => action.id)).toEqual(['do:HELP']);
  });
  it('closes a message with any key', () => {
    const message: CddaUi = {
      context: 'POPUP_WAIT',
      actions: [{ id: 'ANY_INPUT' }],
      screen: { id: 2, kind: 'question', text: 'You hear a scream.', anykey: true },
    };
    expect(sheetFor(message)).toMatchObject({ title: 'You hear a scream.', cancel: 'Continue' });
    const report = reportSheet('invalid item id "x"\nsrc/item.cpp:12', 7);
    expect(report).toMatchObject({ id: 'cdda:report:7', cancel: 'Continue', actions: [{ key: 'i' }] });
    expect(report.text!.slice(1)).toEqual(['invalid item id "x"', 'src/item.cpp:12']);
    expect(engineAnswer(message, { type: 'cancel' })).toEqual({ call: 'action', action: 'ANY_INPUT' });
  });
  it('asks for text and numbers', () => {
    const text: CddaUi = {
      context: 'STRING_INPUT',
      actions: [{ id: 'TEXT.QUIT' }, { id: 'TEXT.CONFIRM' }],
      screen: { id: 4, kind: 'text', title: 'How many?', value: '3', numeric: true, max: 4 },
    };
    expect(sheetFor(text)).toMatchObject({
      title: 'How many?',
      input: { value: '3', numeric: true, maxLength: 4 },
    });
    expect(engineAnswer(text, { type: 'text', text: '12' })).toEqual({ call: 'text', screen: 4, text: '12' });
    expect(engineAnswer(text, { type: 'cancel' })).toEqual({ call: 'action', action: 'TEXT.QUIT' });
  });
  it('marks items by count and confirms them', () => {
    const drop: CddaUi = {
      context: 'INVENTORY',
      actions: [
        { id: 'DOWN' },
        { id: 'TOGGLE_ENTRY', name: 'Mark' },
        { id: 'CONFIRM', name: 'Confirm your choice', key: 'Enter' },
        { id: 'INVENTORY_FILTER', name: 'Set item filter', key: '/' },
        { id: 'QUIT' },
      ],
      screen: {
        id: 5,
        kind: 'items',
        many: true,
        title: 'Multidrop',
        stats: ['Weight  3.2/ 40.0'],
        items: [
          { i: 0, label: '10 nails', group: 'TOOLS', count: 4, max: 10 },
          { i: 1, label: 'rag', depth: 1, max: 1 },
        ],
      },
    };
    const sheet = sheetFor(drop)!;
    expect(sheet).toMatchObject({ select: 'many', subtitle: 'Weight 3.2/40.0' });
    expect(sheet.items).toMatchObject([
      { selected: true, count: 4, max: 10 },
      { selected: false, count: 0 },
    ]);
    expect(sheet.actions?.map((action) => action.label)).toEqual(['Done (1 marked)', 'Filter']);
    expect(engineAnswer(drop, { type: 'item', id: '0', count: 6 })).toEqual({
      call: 'count',
      screen: 5,
      index: 0,
      count: 6,
    });
  });
  it('reads nothing from an empty or broken report', () => {
    expect(parseUi('')).toBeNull();
    expect(parseUi('{')).toBeNull();
    expect(sheetFor(null)).toBeNull();
    expect(sheetFor({ context: 'CRAFTING' })).toBeNull();
  });
});

describe('Cataclysm: DDA buttons for its own screens', () => {
  const crafting: CddaUi = {
    context: 'CRAFTING',
    actions: [
      { id: 'UP' },
      { id: 'DOWN' },
      { id: 'QUIT' },
      { id: 'CONFIRM' },
      { id: 'NEXT_TAB' },
      { id: 'PREV_TAB' },
      ...['FILTER', 'CYCLE_BATCH', 'HELP_RECIPE', 'TOGGLE_FAVORITE', 'RELATED_RECIPES'].map((id) => ({ id })),
    ],
  };
  it('offers the tabs, the first commands, the rest in a list, Back and OK', () => {
    const buttons = buttonsFor(crafting);
    expect(buttons.map((button) => button.label)).toEqual([
      '← Tab',
      'Tab →',
      'Filter',
      'Batch',
      'Favorite',
      'All…',
      'Back',
      'OK',
    ]);
    expect(buttons.at(-1)).toMatchObject({ command: 'do:CONFIRM', emphasis: 'primary' });
    // Without the ones that always have a button.
    expect(commandsSheet(crafting, 'x').items).toHaveLength(5);
  });
  it('gives the sidebar as facts by panel, without its padding and colons', () => {
    const json = JSON.stringify([
      [
        'Stats',
        [
          ['Str:', '8 '],
          ['<color_yellow>Heat</color>:', ' <color_green>Comfortable</color> '],
        ],
      ],
      ['Weapon', [['Wield', 'fists']]],
      ['Overmap', [['', '<color_green>FF</color>.\n #.']]],
    ]);
    const sheet = statusSheet(json, 'Wynell Luke', 'own')!;
    expect(sheet).toMatchObject({ id: 'own', title: 'Wynell Luke', cancel: 'Close' });
    expect(sheet.facts!.map(({ heading }) => heading)).toEqual(['Stats', undefined, undefined]);
    const plain = (text: unknown) => (text as { text: string }[]).map((run) => run.text).join('');
    expect(
      sheet.facts!.flatMap(({ facts }) =>
        facts.map(({ label, value }) => [label ? plain(label) : null, plain(value)]),
      ),
    ).toEqual([
      ['Str', '8'],
      ['Heat', 'Comfortable'],
      ['Wield', 'fists'],
      [null, 'FF.\n #.'],
    ]);
    expect(sheet.actions).toEqual([{ id: 'player_data', label: 'Skills and traits', key: '@' }]);
    // Before a game is running, and if the engine says nothing.
    expect(statusSheet('', '', 'own')).toBeNull();
    expect(statusSheet('[', '', 'own')).toBeNull();
  });
  it('has a way back out of a list the game draws itself, and OK for typed words', () => {
    const list: CddaUi = { context: 'UILIST', actions: [{ id: 'UILIST.UP' }, { id: 'UILIST.QUIT' }] };
    expect(buttonsFor(list).at(-1)).toMatchObject({ command: 'do:UILIST.QUIT', label: 'Back' });
    // "The End", where the last words are typed.
    expect(buttonsFor({ context: 'default', actions: [{ id: 'TEXT.CONFIRM' }] })).toEqual([
      { command: 'do:TEXT.CONFIRM', label: 'OK', emphasis: 'primary' },
    ]);
  });
  it('gives a pad where the screen moves', () => {
    expect(padKind(crafting)).toBe('menu');
    expect(padKind({ context: 'X', actions: [{ id: 'LEFTUP' }] })).toBe('eight');
    expect(padKind({ context: 'X', actions: [{ id: 'QUIT' }] })).toBeNull();
  });
});

describe('Cataclysm: DDA on a phone', () => {
  const phone = { x: 0, y: 0, width: 393, height: 560 };
  const sidebar = { left: 0, right: 44, cell: 8 };
  it('takes the smallest screen the game has, as tall as fits', () => {
    expect(canvasSize(phone)).toEqual({ width: 640, height: 896 });
    // A row of buttons more or less does not resize it.
    expect(canvasSize({ ...phone, height: 500 }, { width: 640, height: 896 })).toEqual({
      width: 640,
      height: 896,
    });
    expect(canvasSize({ ...phone, height: 300 }, { width: 640, height: 896 }).height).toBe(480);
    expect(canvasSize({ x: 0, y: 0, width: 1200, height: 800 })).toEqual({ width: 1200, height: 800 });
  });
  it('fills the width with the map, the player in the middle', () => {
    const size = canvasSize(phone);
    const at = place(phone, size, 'map', sidebar);
    expect(at.scale).toBeCloseTo(393 / 288);
    expect(Math.abs(at.x)).toBe(0);
    expect(Math.abs(at.y + (size.height / 2) * at.scale - 280)).toBeLessThanOrEqual(0.5);
    // It goes on under the controls.
    expect(at.cut).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
  it('shows the sidebar from its top, and whole screens whole', () => {
    const size = canvasSize(phone);
    const status = place(phone, size, 'status', sidebar, { dpr: 3 });
    // A whole number of dots to a pixel, in the middle of the page, without the map beside it.
    expect(status.scale).toBe(1);
    expect(status.x + 288 + 176).toBeCloseTo(196.5, 0);
    expect(status.y).toBe(0);
    expect(status.cut).toEqual({ top: 0, right: 0, bottom: 896 - 560, left: 288 });
    const all = place(phone, size, 'all', sidebar);
    expect(all.scale * 640).toBeLessThanOrEqual(393);
    expect(all.scale * size.height).toBeLessThanOrEqual(560.001);
  });
  it('enlarges a whole screen by whole dots, and stops at the controls', () => {
    const size = canvasSize(phone);
    const { fit } = place(phone, size, 'all', sidebar, { dpr: 3 });
    const at = place(phone, size, 'all', sidebar, {
      zoom: 1 / fit,
      pan: { x: Infinity, y: Infinity },
      dpr: 3,
    });
    expect(at.scale).toBe(1);
    expect([at.x, at.y]).toEqual([0, 0]);
    expect(at.cut.bottom).toBe(896 - 560);
    // Moved to its end, the last line is above them.
    const end = place(phone, size, 'all', sidebar, { zoom: 1 / fit, pan: { x: 0, y: -Infinity }, dpr: 3 });
    expect(end.y + 896).toBe(560);
    expect(end.cut.bottom).toBe(0);
  });
  it('drags no further than the edge of the screen', () => {
    const at = place(phone, canvasSize(phone), 'map', sidebar, { pan: { x: 5000, y: -5000 }, dpr: 3 });
    expect(at.x).toBe(0);
    expect(Math.abs(at.y + 896 * at.scale - 560)).toBeLessThan(0.34);
  });
  it('gives the map in tiles a larger canvas, at whole dots to a pixel', () => {
    expect(mapScale(3)).toBeCloseTo(2 / 3);
    expect(mapScale(2)).toBe(1);
    expect(mapScale(1)).toBe(1);
    const free = { x: 0, y: 0, width: 393, height: 480 };
    const size = mapCanvasSize(free, 660, sidebar, 3);
    // 18 tiles of 32 px across, where the smallest canvas has nine.
    expect(size.width).toBe(352 + 592);
    const at = place(free, size, 'map', sidebar, { dpr: 3, tiles: true });
    expect(at.scale).toBeCloseTo(2 / 3);
    // Over the whole page, also under the controls.
    expect(at.x).toBeLessThanOrEqual(0);
    expect(at.y).toBeLessThanOrEqual(0);
    expect(at.y + size.height * at.scale).toBeGreaterThanOrEqual(660);
    // A row of buttons more or less does not redraw everything.
    expect(mapCanvasSize({ ...free, height: 520 }, 660, sidebar, 3, size)).toBe(size);
    // Held sideways it is another one.
    expect(mapCanvasSize({ x: 140, y: 0, width: 540, height: 330 }, 330, sidebar, 3, size)).toEqual({
      width: 352 + 816,
      height: 496,
    });
  });
  it('knows the map from the game’s own screens', () => {
    expect(shownFor(true, 'DEFAULTMODE')).toBe('map');
    expect(shownFor(true, 'OVERMAP')).toBe('map');
    expect(shownFor(true, 'CRAFTING')).toBe('all');
    expect(shownFor(false, 'DEFAULTMODE')).toBe('all');
  });
});

describe('what the game writes beside the map and over it', () => {
  it('is in the sidebar’s columns, wherever it is', () => {
    expect(besideTheMap(['map  side', '...  text'], 0, 4)).toEqual(['side', 'text']);
    expect(besideTheMap(['side  map', 'text  ...'], 4, 0)).toEqual(['side', 'text']);
  });
  it('asks for a direction in the middle of the first rows', () => {
    const middle = (text: string) => `${' '.repeat((80 - text.length) / 2)}${text}`.padEnd(80);
    expect(directionPrompt([middle('Smash where? (Direction button or mouse)')])).toEqual([
      'Smash where?',
      'Use the pad, or tap the place.',
    ]);
    // Without what is on the map before it.
    const row = middle('Open where? (Direction button)');
    expect(directionPrompt(['', `..#.^^..${row.slice(8)}`])).toEqual(['Open where?', 'Use the pad.']);
    expect(directionPrompt(['A direction button', ''])).toBeNull();
  });
});

describe('what the game says while the player aims', () => {
  const panel = (lines: string[]) => [
    '┌─< Firing .357 revolver >─────────────────┐',
    ...lines.map((line) => `│${line.padEnd(42)}│`),
    '└─────────────────< [?] show all controls >┘',
  ];
  const bar = (chances: string) => `[${chances.padEnd(40)}]`;

  it('is all of the panel but its keys, each way to aim with its bar', () => {
    const rows = panel([
      'Range: 8/16 Elevation: 0 Targets: 1',
      '',
      'Ammo: .357 Magnum JHP (6/6)',
      'Recoil: High',
      "||||| Lida 'Buster' Young",
      '',
      `Steadiness [${'*'.repeat(10).padEnd(29)}]`,
      'Symbols: * = Great + = Normal | = Graze',
      '[f] Current Aim | Moves to fire:  30',
      bar('++++||||'),
      '[a] Regular Aim | Moves to fire: 240',
      bar('*'.repeat(40)),
      // As many keys as there is room for, without a line between.
      'Mouse: LMB: Target, Wheel: Cycle, RMB: Fire'.slice(0, 42),
      '[TAB] Cycle targets; [f] to fire.',
      '[.] to steady your aim.  (10 moves)',
    ]);
    const text = aimingText(rows);
    expect(text).toEqual([
      'Range: 8/16 Elevation: 0 Targets: 1',
      'Ammo: .357 Magnum JHP (6/6)',
      'Recoil: High',
      "||||| Lida 'Buster' Young",
      `Steadiness [${'*'.repeat(7).padEnd(20)}]`,
      'Symbols: * = Great + = Normal | = Graze',
      `Current Aim  30 moves [${'++|'.padEnd(13)}]`,
      `Regular Aim 240 moves [${'*'.repeat(13)}]`,
    ]);
    // The last key can run over the panel’s lower edge.
    expect(aimingText(rows.with(-1, 'r quitting.───────< [?] show all controls >┘'))).toEqual(text);
    // A line of a phone 360 px wide.
    for (const line of text) expect(line.length).toBeLessThanOrEqual(42);
  });

  it('keeps chances given as numbers', () => {
    const rows = panel([
      '[f] Current Aim | Moves to fire:  59',
      'Great:   2%, Normal:  10%, Graze:  20%',
      '',
      'Move cursor with directional keys',
    ]);
    expect(aimingText(rows)).toEqual([
      '[f] Current Aim | Moves to fire:  59',
      'Great:   2%, Normal:  10%, Graze:  20%',
    ]);
    // Nothing but keys: better those than nothing.
    expect(aimingText(panel(['Move cursor with directional keys']))).toHaveLength(1);
  });
});

describe('what the game says of the place under the cursor', () => {
  it('is the panel over the sidebar, not the sidebar below it', () => {
    const rows = ['┌─ Look ───┐', '│Floor     │', '│          │', '│A bench.  │', '└──────────┘', 'Sidebar'];
    expect(describedText(rows)).toEqual(['Floor', 'A bench.']);
  });

  it('leaves out the mod a thing is from', () => {
    expect(describedText(["Origin: 'Dark Days Ahead'", 'Floor'])).toEqual(['Floor']);
  });

  it('leaves out the keys of commands that are buttons', () => {
    const rows = [
      '┌───┐',
      '│Floor │',
      '│e - Show extended description │',
      '│f - Toggle fast scroll │',
      '└───┘',
    ];
    expect(describedText(rows, ['Show extended description', 'Toggle fast scroll'])).toEqual(['Floor']);
  });

  it('is the top of the overmap’s legend, and its last line', () => {
    const rows = [
      '│+ evac shelter A-23',
      '│from Appleton',
      ...Array<string>(12).fill('│'),
      '│m - Keys',
      "│LEVEL 0, 0'40 - Togg",
    ].map((row) => row.padEnd(28));
    expect(legendText(rows)).toEqual(['+ evac shelter A-23', 'from Appleton', "LEVEL 0, 0'40"]);
    expect(legendText(['│', '│'])).toEqual([]);
  });

  it('joins the lines the game broke for its own width', () => {
    const lines = [
      'Floor',
      'Interlocking wooden tiles that are more',
      'than likely treated against fire, with',
      'wooden posts and beams that can support a',
      'roof.',
      'Smashable. Flat. Flammable.',
      'You',
    ];
    expect(unwrap(lines, 42)).toEqual([
      'Floor',
      'Interlocking wooden tiles that are more than likely treated against fire, with wooden posts and beams that can support a roof.',
      'Smashable. Flat. Flammable.',
      'You',
    ]);
  });

  it('is everything there when there is no panel', () => {
    expect(describedText(['  one '.padEnd(20), '', ' two'])).toEqual(['one', 'two']);
  });
});
