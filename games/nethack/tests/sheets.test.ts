import { describe, expect, it } from 'vitest';
import {
  answerFor,
  choicesFor,
  confirmLabel,
  labelled,
  sheetFor,
  textBody,
  type SheetSource,
} from '../adapter/sheets.ts';
import type { MenuItemView } from '../adapter/windowport.ts';

const source = (extra: Partial<SheetSource>): SheetSource => ({
  context: 'map',
  dialog: 4,
  ask: null,
  line: null,
  list: null,
  text: null,
  commands: null,
  messages: [],
  prompt: '',
  ...extra,
});
const ask = (query: string, choices: string, def = '') =>
  source({ context: 'yn', ask: { query, choices, default: def } });
const item = (index: number, text: string, extra: Partial<MenuItemView> = {}): MenuItemView => ({
  index,
  key: 97 + index,
  text,
  selected: false,
  heading: false,
  title: false,
  count: -1,
  max: 1,
  tile: -1,
  ...extra,
});
const heading = (index: number, text: string) => item(index, text, { key: 0, heading: true, title: true });
const labels = (query: string, choices: string, def = '') =>
  choicesFor({ query, choices, default: def }).map((choice) => choice.label);

describe('NetHack questions as dialogs', () => {
  it('names the answers a question names itself, and the usual ones', () => {
    expect(labels('Hide [h] or spin a web [s]?', 'hsq', 'q')).toEqual(['Hide', 'Spin a web', 'Cancel']);
    expect(labels('Old game in progress. Destroy [y], Recover [r], or Cancel [n]?', 'ynr', 'n')).toEqual([
      'Destroy',
      'Cancel',
      'Recover',
    ]);
    expect(labels('Which ring-finger, Right or Left?', 'rl')).toEqual(['Right', 'Left']);
    expect(labels('Itemized billing?', 'ynq m', 'q')).toEqual([
      'One by one',
      'Pay it all',
      'Cancel',
      'Choose from a menu',
    ]);
    expect(labels('Pick up 3 arrows?', 'yn#aq', 'y')).toEqual(['Yes', 'No', 'Yes to all', 'Stop']);
    expect(labels('Really attack the shopkeeper?', 'yn', 'n')).toEqual(['Yes', 'No']);
    expect(labels('There is a jackal corpse here; eat it?', 'ynq', 'n')).toEqual(['Yes', 'No', 'Cancel']);
  });

  it('asks in a card: what Escape gives is its way out, a drastic yes is not highlighted', () => {
    const attack = sheetFor(ask('Really attack the watchman?', 'yn', 'n'))!;
    expect(attack).toMatchObject({
      id: 'question-4',
      title: 'Really attack the watchman?',
      cancel: 'No',
      size: 'question',
    });
    expect(attack.actions).toEqual([{ id: 'y', label: 'Yes', key: 'y', destructive: true }]);
    const eat = sheetFor({ ...ask('Eat it?', 'ynq', 'n'), messages: ['You see here a corpse.'] })!;
    expect(eat).toMatchObject({ cancel: 'Cancel', text: ['You see here a corpse.'] });
    expect(eat.actions?.map((action) => action.label)).toEqual(['Yes', 'No']);
    const ring = sheetFor(ask('Which ring-finger, Right or Left?', 'rl'))!;
    expect(ring.actions?.map((action) => action.label)).toEqual(['Right', 'Left']);
    expect(ring.cancel).toBe('Cancel');
    expect(answerFor(ask('Eat it?', 'ynq', 'n'), { type: 'action', id: 'y' })).toEqual({
      dialog: 4,
      key: 121,
    });
    expect(answerFor(ask('Eat it?', 'ynq', 'n'), { type: 'cancel' })).toEqual({ dialog: 4, key: 27 });
  });

  it('lists a whole menu under its headings, with keys, and answers with its lines', () => {
    const list = {
      how: 1,
      title: 'What do you want to wield? [- ab or ?*]',
      items: [heading(0, 'Weapons'), item(1, 'a +1 long sword (weapon in hand)'), item(2, 'a +0 dagger')],
    };
    const menu = source({ context: 'menu', list });
    const sheet = sheetFor(menu)!;
    expect(sheet).toMatchObject({ select: 'one', cancel: 'Cancel' });
    expect(sheet.items).toMatchObject([
      { id: '1', key: 'b', label: 'a +1 long sword (weapon in hand)', group: 'Weapons' },
      { id: '2', key: 'c', group: 'Weapons' },
    ]);
    expect(answerFor(menu, { type: 'item', id: '2' })).toEqual({ dialog: 4, item: 2 });
    expect(answerFor(menu, { type: 'item', id: '0' })).toBeNull();
  });

  it('says what is chosen so far above the choices, not as a choice', () => {
    const list = {
      how: 1,
      title: 'Pick a role or profession',
      items: [
        item(0, '<role> <race> <gender> <alignment>', { key: 0, heading: true }),
        item(1, '', { key: 0, heading: true }),
        item(2, 'an Archeologist'),
        item(3, 'Random', { key: 42, selected: true }),
      ],
    };
    const sheet = sheetFor(source({ context: 'menu', list }))!;
    // (It opens at the first role, though NetHack's default is Random.)
    expect(sheet.items?.some((line) => line.current)).toBe(false);
    expect(sheet.text).toEqual(['<role> <race> <gender> <alignment>']);
    expect(sheet.items?.map((line) => line.label)).toEqual(['an Archeologist', 'Random']);
  });

  it('marks several, counts stacks, and confirms with the menu’s own verb', () => {
    const list = {
      how: 2,
      title: 'Pick up what?',
      items: [
        heading(0, 'Weapons'),
        item(1, '12 arrows', { max: 12, selected: true, count: 5 }),
        item(2, 'a bow'),
      ],
    };
    const menu = source({ context: 'menu', list });
    const sheet = sheetFor(menu)!;
    expect(sheet.select).toBe('many');
    expect(sheet.items).toMatchObject([{ selected: true, count: 5, max: 12 }, { selected: false }]);
    expect(sheet.actions?.map((action) => action.label)).toEqual(['All', 'None', 'Pick up']);
    expect(answerFor(menu, { type: 'item', id: '1', count: 3 })).toEqual({ dialog: 4, item: 1, count: 3 });
    expect(answerFor(menu, { type: 'action', id: 'all' })).toEqual({ dialog: 4, mark: 'all' });
    expect(answerFor(menu, { type: 'action', id: 'accept' })).toEqual({ dialog: 4, key: 13 });
    expect(confirmLabel('What do you want to drop?')).toBe('Drop');
    expect(confirmLabel('Drop what type of items?')).toBe('Drop');
    expect(confirmLabel('Take out what?')).toBe('Take out');
    expect(confirmLabel('Autopickup what?')).toBe('Autopickup');
    expect(confirmLabel('Set which options?')).toBe('Set');
  });

  it('names a table’s columns from its heading', () => {
    expect(
      labelled('force bolt  1     attack  0%  100%', ['Name', 'Level', 'Category', 'Fail', 'Retention']),
    ).toEqual({ label: 'force bolt', detail: 'Level 1 · Category attack · Fail 0% · Retention 100%' });
    expect(labelled('dagger          [Basic]')).toEqual({ label: 'dagger', detail: '[Basic]' });
    expect(labelled('an uncursed food ration')).toEqual({ label: 'an uncursed food ration' });
  });

  it('flows prose to the screen and keeps tables as they are', () => {
    expect(
      textBody([
        'You are now in a "farlook" mode - the movement keys move the cursor,',
        'not your character.  Game time does not advance.',
        '',
        'When in this mode, you can press ESC.',
      ]),
    ).toEqual({
      text: [
        'You are now in a "farlook" mode - the movement keys move the cursor, not your character.  Game time does not advance.',
        'When in this mode, you can press ESC.',
      ],
    });
    expect(textBody(['  a    foo', '  bb   bar']).text).toEqual(['a    foo', 'bb   bar']);
    // The introduction (quest.lua "legacy"): one paragraph set in.
    const legacy = [
      '    After the Creation, the cruel god Moloch rebelled',
      '    against the authority of Marduk the Creator.',
      '    Moloch stole from Marduk the most powerful of all',
      '    the artifacts of the gods, the Amulet of Yendor,',
      '    and he hid it in the dark cavities of Gehennom, the',
      '    Under World, where he now lurks, and bides his time.',
      '',
      'Your goddess Amaterasu Omikami seeks to possess the Amulet, and with it',
      'to gain deserved ascendance over the other gods.',
    ];
    expect(textBody(legacy)).toMatchObject({
      text: [
        /^After the Creation, .*Creator\. Moloch stole .* time\.$/,
        /the Amulet, and with it to gain/,
      ].map((pattern) => expect.stringMatching(pattern) as string),
    });
    expect(textBody(legacy).preformatted).toBeUndefined();
    // Verse keeps its lines.
    expect(
      textBody(['Double, double toil and trouble;', 'Fire burn, and cauldron bubble.']).preformatted,
    ).toBe(true);
    const here = sheetFor(
      source({
        context: 'text',
        text: { title: '', lines: ['Things that are here:', 'a dagger', 'a corpse'] },
      }),
    )!;
    expect(here).toMatchObject({
      title: 'Things that are here',
      text: ['a dagger', 'a corpse'],
      cancel: 'Close',
    });
  });

  it('takes typed answers, with the words the question wants', () => {
    const line = (query: string, shortcuts = false) =>
      sheetFor(source({ context: 'getlin', line: { query, text: '' } }), { shortcuts })!;
    expect(line('Really pray? [yes|no]').input?.suggestions).toEqual(['yes', 'no']);
    expect(line('What tune are you playing? [5 notes, A-G]').input?.maxLength).toBe(5);
    expect(line('What do you want to write in the dust here?').input?.suggestions).toBeUndefined();
    expect(line('What do you want to write in the dust here?', true).input?.suggestions).toEqual([
      'Elbereth',
    ]);
    const wish = source({ context: 'getlin', line: { query: 'For what do you wish?', text: '' } });
    expect(answerFor(wish, { type: 'text', text: 'blessed +2 dagger' })).toEqual({
      dialog: 4,
      line: 'blessed +2 dagger',
    });
  });

  it('lists the extended commands that begin with what was typed', () => {
    const commands = [
      { name: 'pray', description: 'pray to the gods for help', key: '#pray' },
      { name: 'kick', description: 'kick something', key: '^D' },
    ];
    const all = source({ context: 'extcmd', commands, line: { query: '#', text: '' } });
    expect(sheetFor(all)?.items).toMatchObject([
      { label: '#pray', key: undefined },
      { label: '#kick', key: '^D' },
    ]);
    expect(sheetFor({ ...all, line: { query: '#', text: 'k' } })?.items).toHaveLength(1);
    expect(answerFor(all, { type: 'item', id: 'kick' })).toEqual({ dialog: 4, line: 'kick' });
  });

  it('leaves the map, directions, places and --More-- on the map', () => {
    for (const context of ['map', 'direction', 'position', 'more'] as const)
      expect(sheetFor(source({ context }))).toBeNull();
  });
});
