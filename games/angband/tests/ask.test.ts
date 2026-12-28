// SPDX-License-Identifier: GPL-2.0-only
import { describe, expect, it } from 'vitest';
import {
  amounts,
  answerEvents,
  askChoices,
  askSheet,
  birthDetail,
  leaveEvent,
  menuTitle,
  moreSheet,
  parseAsk,
  type Ask,
  type AskScreen,
} from '../adapter/ask.ts';
import { KC, clickEvent, keyEvent, pickEvent, promptKeys, spokenChoices } from '../adapter/input.ts';

/** The screen a question is drawn on; the colours are named after their index. */
const screen = (rows: Record<number, string> = {}, extra: Partial<AskScreen> = {}): AskScreen => ({
  row: (y) => rows[y] ?? '',
  runs: (y, from, to) => (rows[y] ? [{ text: rows[y].slice(from, to) }] : []),
  color: (index) => `colour-${index}`,
  gold: 140,
  covered: false,
  ...extra,
});

// Descriptions as the conformance harness prints them (port/ask.c ask_json).
const RACES: Ask = {
  kind: 'menu',
  id: 2,
  depth: 1,
  scope: 'birth',
  keys: '?=*@ ',
  cursor: 0,
  x: 2,
  y: 9,
  rows: [
    {
      i: 0,
      key: 'a',
      cols: [[5, 1, 'Human']],
      about:
        'Str:  +0  Dex:  +0\nInt:  +0  Con:  +0\nWis:  +0\nHit/Shoot/Throw: +0/+0/+0\nHit die: 10   XP mod: 100%\nDisarm:  +0/ +0   Devices:  +0\nSave:    +0   Stealth:  +0\nInfravision:  0 ft\nDigging:      +0\nSearch:       +0',
    },
    {
      i: 3,
      key: 'd',
      cols: [[5, 1, 'Hobbit']],
      about:
        'Str:  -2  Dex:  +3\nInt:  +2  Con:  +2\nWis:  +1\nHit/Shoot/Throw: -10/+20/+20\nHit die:  7   XP mod: 120%\nDisarm: +15/+15   Devices: +18\nSave:   +18   Stealth:  +4\nInfravision:  40 ft\nDigging:      +0\nSearch:       +6\nMushroom Lore\nHold Life',
    },
  ],
};
const STORE: Ask = {
  kind: 'menu',
  id: 10,
  depth: 1,
  scope: 'store',
  keys: '  ?={|}~CEIbdegiklpstwx',
  cursor: 1,
  x: 1,
  y: 4,
  store: 'General Store',
  owner: 'Bilbo the Friendly (Hobbit)',
  purse: 5000,
  rows: [
    {
      i: 0,
      key: 'a',
      cols: [
        [4, 15, 'a Mushroom of Stoneskin {unseen}'],
        [58, 1, '0.1 lb'],
        [73, 1, '160'],
      ],
    },
    {
      i: 1,
      key: 'c',
      cols: [
        [4, 15, '40 Rations of Food'],
        [58, 1, '0.8 lb'],
        [74, 1, '3'],
      ],
    },
  ],
};
const SPELLS: Ask = {
  kind: 'menu',
  id: 9,
  depth: 1,
  header: 'Name                             Lv Mana Fail Info',
  keys: '?',
  cursor: 0,
  x: 15,
  y: 2,
  rows: [
    {
      i: 0,
      key: 'a',
      cols: [
        [18, 14, 'Magic Missile'],
        [49, 14, '1'],
        [54, 14, '1'],
        [57, 14, '14% dam 3d4'],
      ],
      about: 'Fires a magic missile that always hits its target and does\nunresistable damage.',
    },
    {
      i: 1,
      off: 1,
      key: 'b',
      cols: [
        [18, 14, 'Find Traps, Doors and Stairs'],
        [48, 14, '10'],
        [54, 14, '2'],
        [57, 14, '18% unknown'],
      ],
      about: 'Detects traps.',
    },
  ],
};
const DROP: Ask = {
  kind: 'menu',
  id: 6,
  depth: 1,
  scope: 'item',
  prompt: 'Drop which item? ',
  cursor: 0,
  x: 14,
  y: 1,
  rows: [
    {
      i: 0,
      key: 'a',
      cols: [
        [17, 15, '3 Rations of Food'],
        [51, 1, '2.4 lb'],
      ],
    },
    {
      i: 1,
      key: 'b',
      cols: [
        [17, 14, 'a Potion of Berserk Strength'],
        [51, 1, '0.4 lb'],
      ],
    },
  ],
};
const WORN: Ask = {
  kind: 'menu',
  id: 8,
  depth: 1,
  scope: 'item',
  prompt: 'Select Item:',
  cursor: 0,
  x: 13,
  y: 1,
  rows: [
    {
      i: 0,
      key: 'a',
      cols: [
        [16, 1, 'Wielding'],
        [30, 1, 'a Dagger (1d4) (+0,+0)'],
        [63, 1, '1.2 lb'],
      ],
    },
    {
      i: 1,
      key: ' ',
      off: 1,
      cols: [
        [16, 1, 'Shooting'],
        [30, 2, '(nothing)'],
      ],
    },
    {
      i: 6,
      key: 'g',
      cols: [
        [16, 1, 'On body'],
        [30, 2, 'Soft Leather Armour [8,+0]'],
        [63, 1, '8.0 lb'],
      ],
    },
  ],
};

describe('what Angband asks, as sheets', () => {
  it('reads the description, and nothing from an empty one', () => {
    expect(parseAsk('')).toBeNull();
    expect(parseAsk('{"kind":"check","id":3,"depth":1,"prompt":"Really?"}')).toMatchObject({ kind: 'check' });
  });

  it('races with what makes them different, random and birth options', () => {
    const sheet = askSheet(RACES, screen({ 7: 'Race affects stats and skills' }, { covered: true }))!;
    expect(sheet.title).toBe('Choose a race');
    expect(sheet.items).toEqual([
      { id: '0', key: 'a', current: true, label: 'Human', detail: 'no change to stats · hit die 10' },
      {
        id: '3',
        key: 'd',
        label: 'Hobbit',
        detail:
          'Str -2, Dex +3, Int +2, Con +2, Wis +1 · hit die 7 · needs 120% experience · infravision 40 ft\nMushroom Lore, Hold Life',
      },
    ]);
    expect(sheet.actions?.map((action) => action.label)).toEqual([
      'Random',
      'Random for the rest',
      'Birth options',
    ]);
    expect(sheet.cancel).toBe('Back');
    expect(birthDetail('Str:  +0  Dex:  +0')).toBe('no change to stats');
  });

  it('a shop: wares with their prices, the shopkeeper, selling', () => {
    const sheet = askSheet(STORE, screen({ 0: '"Hello."' }, { covered: true }))!;
    expect(sheet).toMatchObject({
      title: 'General Store',
      subtitle: 'Bilbo the Friendly (Hobbit) · pays up to 5000 · you have 140 gold',
      text: ['"Hello."'],
      cancel: 'Leave',
      size: 'full',
    });
    expect(sheet.items?.map((item) => item.detail)).toEqual([
      '160 gold · 0.1 lb · more than you have',
      '3 gold · 0.8 lb',
    ]);
    expect(sheet.actions?.map((action) => action.label)).toContain('Sell');
    // The home has no keeper: things are left there, not sold.
    const { owner: _owner, purse: _purse, ...home } = STORE;
    const left = askSheet({ ...home, store: 'Home', rows: [] }, screen())!;
    expect(left.text).toEqual(['Nothing is stored here.']);
    expect(left.actions?.[0]?.label).toBe('Store something');
    // "Purchase which item?" within it.
    const purchase = askSheet(
      { ...STORE, depth: 2 },
      screen({ 0: 'Purchase which item? (ESC to cancel, Enter to select)' }),
    )!;
    expect(purchase).toMatchObject({ title: 'Purchase which item?', cancel: 'Cancel', actions: [] });
  });

  it('spells: level, mana, failure, effect and description, by row', () => {
    const top = "(Enter to select, ESC) Cast which spell? ('?' to toggle description)";
    const sheet = askSheet(SPELLS, screen({ 0: top }))!;
    expect(sheet.title).toBe('Cast which spell?');
    expect(sheet.items?.[0]).toMatchObject({
      id: '0',
      label: [{ text: 'Magic Missile', color: 'colour-14' }],
      detail:
        'level 1 · 1 mana · 14% fail · dam 3d4\nFires a magic missile that always hits its target and does unresistable damage.',
    });
    expect(sheet.items?.[1]).toMatchObject({
      label: [{ text: 'Find Traps, Doors and Stairs', color: 'colour-14' }],
      disabled: 'Not learned',
    });
    expect(sheet.items?.[1]?.detail).toContain('level 10 · 2 mana · 18% fail · unknown');
  });

  it('item prompts and listings, with the other lists they can switch to', () => {
    const sheet = askSheet(
      DROP,
      screen({ 0: 'Drop which item? (Inven: a-b, / for Equip, | for Quiver, - for floor, ESC)' }),
    )!;
    expect(sheet).toMatchObject({ title: 'Drop which item?', subtitle: 'Pack', cancel: 'Cancel' });
    expect(sheet.items?.[0]).toMatchObject({ key: 'a', detail: '2.4 lb' });
    expect(sheet.actions?.map(({ key, label }) => [key, label])).toEqual([
      ['/', 'Worn'],
      ['|', 'Quiver'],
      ['-', 'Floor'],
    ]);
    // The equipment: empty slots are left out, the slot follows the name.
    const worn = askSheet(WORN, screen({ 0: 'Select Item: (Equip: a-l, / for Inven, ESC)' }))!;
    expect(worn.title).toBe('Worn and wielded');
    expect(worn.items?.map((item) => [item.id, item.detail])).toEqual([
      ['0', 'Wielding · 1.2 lb'],
      ['6', 'On body · 8.0 lb'],
    ]);
    expect(askChoices(WORN, screen()).map((choice) => choice.key)).toEqual(['a', 'g']);
  });

  it("the game's menus for an item or a square, by what they are about", () => {
    expect(menuTitle('(Enter to select, ESC) Command for a Dagger (1d4) (+0,+0):')).toBe(
      'A Dagger (1d4) (+0,+0)',
    );
    expect(menuTitle('(Enter to select, ESC) Command:')).toBe('What to do');
    const popup: Ask = {
      kind: 'menu',
      id: 14,
      depth: 2,
      cursor: 0,
      rows: [
        { i: 0, key: 'l', cols: [[5, 1, 'Examine']] },
        { i: 1, key: 'p', cols: [[5, 1, 'Buy']] },
      ],
    };
    expect(
      askSheet(popup, screen({ 0: '(Enter to select, ESC) Command for 40 Rations of Food:' })),
    ).toMatchObject({ title: '40 Rations of Food', size: 'question', cancel: 'Cancel' });
  });

  it('options: each with its value; help that says the same everywhere is left out', () => {
    const options: Ask = {
      kind: 'menu',
      id: 20,
      depth: 2,
      title: 'User Interface Options',
      rows: [
        {
          i: 0,
          cols: [
            [0, 1, 'Use sound                                    : no'],
            [51, 1, '(use_sound)'],
          ],
          about: 'Same',
        },
        { i: 1, cols: [[0, 1, 'Always pickup items matching inventory']], about: 'Same' },
      ],
    };
    const sheet = askSheet(options, screen())!;
    expect(sheet.title).toBe('User Interface Options');
    expect(sheet.items?.[1]?.detail).toBeUndefined();
  });

  it('texts, in their colours, with a heading or their first line as the title', () => {
    const described: Ask = {
      kind: 'text',
      id: 15,
      depth: 2,
      prompt: '40 Rations of Food',
      text: [
        [1, 'When eaten, it feeds you for '],
        [13, '3000'],
        [1, ' turns.\n\nWeighs little.'],
      ],
    };
    expect(askSheet(described, screen())).toMatchObject({
      title: '40 Rations of Food',
      select: 'none',
      cancel: 'Close',
      text: [
        [
          { text: 'When eaten, it feeds you for ' },
          { text: '3000', color: 'colour-13' },
          { text: ' turns.' },
        ],
        [],
        [{ text: 'Weighs little.' }],
      ],
    });
    const monsters: Ask = {
      kind: 'text',
      id: 23,
      depth: 1,
      prompt: "Press 'x' to turn ON 'sort by exp'",
      text: [[1, 'You can see 1 monster:\nJ   1 large white snake']],
    };
    expect(askSheet(monsters, screen())).toMatchObject({
      title: 'You can see 1 monster',
      actions: [{ key: 'x', label: 'Turn ON sort by exp' }],
    });
  });

  it('numbers with one, half and all to tap; names with a random one', () => {
    const quantity: Ask = {
      kind: 'quantity',
      id: 12,
      depth: 2,
      scope: 'store',
      prompt: 'Buy how many (you have 3)? (max 40) ',
      value: '1',
      max: 40,
    };
    expect(askSheet(quantity, screen())).toMatchObject({
      title: 'Buy how many (you have 3)?',
      input: { numeric: true, value: '1', suggestions: ['1', '20', '40'] },
    });
    expect(amounts(1)).toEqual(['1']);
    expect(amounts(2)).toEqual(['1', '2']);
    const name: Ask = {
      kind: 'name',
      id: 5,
      depth: 1,
      scope: 'birth',
      prompt: 'Enter a name',
      value: 'T',
      max: 31,
    };
    expect(askSheet(name, screen())?.actions).toEqual([{ id: 'key:42', key: '*', label: 'Random name' }]);
  });

  it('questions stay with the map unless something covers it', () => {
    const sure: Ask = { kind: 'check', id: 3, depth: 1, prompt: 'Really leave? ' };
    expect(askSheet(sure, screen())).toBeNull();
    expect(askSheet(sure, screen({}, { covered: true }))).toMatchObject({
      title: 'Really leave?',
      size: 'question',
    });
    const shape: Ask = {
      kind: 'char',
      id: 4,
      depth: 1,
      prompt: 'Change back and cast a spell (y/n) or (r)eturn to normal? ',
      options: 'yrn',
    };
    expect(askSheet(shape, screen({}, { covered: true }))?.actions?.map((action) => action.label)).toEqual([
      'Yes',
      'Return to normal',
      'No',
    ]);
    const buy: Ask = {
      kind: 'accept',
      id: 13,
      depth: 2,
      scope: 'store',
      prompt: 'Buy a Ration of Food? [ESC, any other key to accept]',
    };
    expect(askSheet(buy, screen({ 1: 'Price: 3' }))).toMatchObject({
      title: 'Buy a Ration of Food?',
      text: ['Price: 3 gold'],
      actions: [{ label: 'Buy', primary: true }],
    });
    for (const kind of ['direction', 'aim', 'look', 'key', 'any', 'other'] as const)
      expect(askSheet({ kind, id: 1, depth: 1 }, screen()), kind).toBeNull();
    expect(moreSheet(7, STORE, screen({ 0: 'You have no room. -more-' }))).toMatchObject({
      id: 'more-7',
      text: ['You have no room.'],
    });
    // The tombstone's menu is drawn with the tombstone.
    expect(askSheet({ ...RACES, scope: 'death' }, screen())).toBeNull();
  });
});

describe('answers to a sheet', () => {
  it('a row by its place in the menu, for the menu it was in', () => {
    expect(answerEvents(DROP, { type: 'item', id: '1' })).toEqual([pickEvent(6, 1)]);
    // The serial keeps 14 bits; the row is below it, and bit 30 marks it as a choice.
    expect(pickEvent(0x4006, 1)).toBe(pickEvent(6, 1));
    expect(-pickEvent(6, 1) - 1).toBe(2 ** 30 + 6 * 65536 + 1);
    expect(answerEvents(DROP, { type: 'cancel' })).toEqual([keyEvent(KC.ESCAPE)]);
    expect(answerEvents(DROP, { type: 'action', id: 'key:47' })).toEqual(['/'.charCodeAt(0)]);
  });

  it('typed text replaces what is there', () => {
    const ask: Ask = { kind: 'quantity', id: 1, depth: 1, value: '1', max: 40 };
    expect(answerEvents(ask, { type: 'text', text: '1' })).toEqual([KC.ENTER]);
    expect(answerEvents(ask, { type: 'text', text: '20' })).toEqual([
      KC.ARROW_RIGHT,
      KC.BACKSPACE,
      50,
      48,
      KC.ENTER,
    ]);
  });

  it('resting: as needed, until something is full, or a number of turns', () => {
    const ask: Ask = {
      kind: 'string',
      id: 22,
      depth: 1,
      prompt: "Rest (0-9999, '!' for HP or SP, '*' for HP and SP, '&' as needed): ",
      value: '& ',
      max: 4,
    };
    const sheet = askSheet(ask, screen())!;
    expect(sheet).toMatchObject({ title: 'Rest how long?', input: { value: '', maxLength: 4 } });
    const asNeeded = sheet.actions?.find((action) => action.primary);
    expect(answerEvents(ask, { type: 'action', id: asNeeded!.id }).slice(-2)).toEqual([38, KC.ENTER]);
  });

  it('keys a prompt names, in the styles Angband uses', () => {
    expect(
      promptKeys("['Y': use as is; 'N': redo; 'C': change name/history; '=': set birth options]"),
    ).toEqual([
      { key: 'Y', label: 'Use as is' },
      { key: 'N', label: 'Redo' },
      { key: 'C', label: 'Change name/history' },
      { key: '=', label: 'Set birth options' },
    ]);
    expect(promptKeys("['r' to reroll, 'p' for previous roll or 'Enter' to accept]")).toEqual([
      { key: 'r', label: 'Reroll' },
      { key: 'p', label: 'Previous roll' },
    ]);
    expect(promptKeys("<dir>, 'r' to recall, 'v' for visuals, ESC")).toEqual([{ key: 'r', label: 'Recall' }]);
    expect(spokenChoices('Dump as (H)TML or (F)orum text? ', 'hf').map((choice) => choice.label)).toEqual([
      'HTML',
      'Forum text',
    ]);
  });

  it("leaves a ware's menu with a right-click: 4.2.6 takes Escape there for its switch key", () => {
    const ware: Ask = { kind: 'menu', id: 9, depth: 2, scope: 'store', switch: 'g', rows: [] };
    expect(answerEvents(ware, { type: 'cancel' })).toEqual([clickEvent(0, 0, 2)]);
    expect(leaveEvent(null)).toBe(keyEvent(KC.ESCAPE));
    expect(leaveEvent({ ...ware, scope: 'item', switch: '/|-' })).toBe(keyEvent(KC.ESCAPE));
  });

  it('asks how many, not "Quantity"', () => {
    const ask: Ask = { kind: 'quantity', id: 3, depth: 1, prompt: 'Quantity (0-2, *=all): ', max: 2 };
    expect(askSheet(ask, screen())!.title).toBe('How many?');
  });
});
