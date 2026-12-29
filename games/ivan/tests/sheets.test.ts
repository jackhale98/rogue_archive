// SPDX-License-Identifier: GPL-2.0-or-later
import type { GameSheet, GameSheetItem } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import type { Ask, Question } from '../adapter/ask.ts';
import { EVENT, KEY, keyEvent } from '../adapter/input.ts';
import { characterSheet, eventsFor, sheetFor } from '../adapter/sheets.ts';
import { ask, list, SCENE, STATUS } from './asks.ts';

const NONE = { games: 0, kept: '' };
const open = (what: Ask, saved = NONE): GameSheet => {
  const sheet = sheetFor(what, saved);
  if (!sheet) throw new Error('No dialog');
  return sheet;
};
const plain = (text: GameSheetItem['label'] | GameSheetItem['detail']): string =>
  typeof text === 'string' ? text : (text ?? []).map((part) => part.text).join('');
const rows = ({ items = [] }: GameSheet) =>
  items.map(({ id, group, key, label, detail }) =>
    [id, group, key, plain(label), plain(detail)].filter(Boolean).join(' | '),
  );
const yesno = (topic: string): Question => ({ kind: 'yesno', topic, keys: [121, 110], otherwise: 110 });
const buttons = ({ actions = [] }: GameSheet) =>
  actions.map(({ id, label, primary, destructive }) =>
    [id, label, primary ? 'leads' : '', destructive ? 'harms' : ''].filter(Boolean).join(' '),
  );

describe('questions', () => {
  it('on the map have no dialog', () => {
    expect(sheetFor(ask({ kind: 'command' }), NONE)).toBeNull();
    expect(
      sheetFor(ask({ kind: 'direction', topic: 'Which way?', required: false, self: true }), NONE),
    ).toBeNull();
    expect(sheetFor(ask({ kind: 'any', topic: 'You sense danger! [press any key]' }), NONE)).toBeNull();
  });

  it('lead with yes, except where the game warns', () => {
    const plainly = open(ask(yesno('Do you want to leave New Attnam? [y/N]')));
    expect(plainly.title).toBe('Do you want to leave New Attnam?');
    expect(buttons(plainly)).toEqual(['key:121 Yes leads', 'key:110 No']);
    for (const topic of [
      'This might cause a hostile reaction. Are you sure? [y/N]',
      'Do you really want to give up? [y/N]',
    ])
      expect(buttons(open(ask(yesno(topic))))).toEqual(['key:121 Yes harms', 'key:110 No leads']);
  });

  it('with keys of their own name the answers', () => {
    const sheet = open(
      ask({
        kind: 'keys',
        topic: 'Do you want to use the (r)ight or (l)eft arm?',
        keys: [114, 108],
        otherwise: 27,
      }),
    );
    expect(sheet.title).toBe('Do you want to use the right or left arm?');
    expect(buttons(sheet)).toEqual(['key:114 Right', 'key:108 Left arm']);
    // Words the page does not understand still have their keys.
    expect(buttons(open(ask({ kind: 'keys', topic: 'Hm?', keys: [97, 98], otherwise: 27 })))).toEqual([
      'key:97 a',
      'key:98 b',
    ]);
  });

  it('for a text say how long it may be and what stands there', () => {
    const name = ask({
      kind: 'text',
      topic: 'What is your name? (1-20 letters)',
      value: 'Oldtas',
      min: 1,
      max: 20,
      cancel: true,
    });
    const sheet = open(name);
    expect(sheet.title).toBe('What is your name?');
    expect(sheet.input).toMatchObject({ label: '1 to 20 letters', value: 'Oldtas', maxLength: 20 });
    expect(eventsFor(name, { type: 'text', text: '  ' })).toBeNull();
    const events = eventsFor(name, { type: 'text', text: 'Ada' })!;
    expect(events).toHaveLength(4);
    expect(events.at(-1)).toEqual([EVENT.submit, 12, 0]);
  });

  it('for a number stay between the least and the most', () => {
    const range = ask({ kind: 'range', topic: 'How many?', value: 1, step: 1, min: 0, max: 7 });
    expect(buttons(open(range))).toEqual(['text:7 The most (7)']);
    const seven = eventsFor(range, { type: 'item', id: 'text:7' });
    expect(eventsFor(range, { type: 'text', text: '70' })).toEqual(seven);
    expect(eventsFor(range, { type: 'text', text: 'all' })).toBeNull();
  });

  it('about a backup lead with No', () => {
    const sheet = open(ask({ kind: 'alert', text: 'restore it anyway?', confirm: true, lines: [] }));
    expect(sheet.title).toBe('Restore it anyway?');
    expect(buttons(sheet)).toEqual(['key:121 Yes', `key:${KEY.escape} No leads`]);
  });
});

describe('the main menu', () => {
  const menu = ask({
    kind: 'menu',
    topic: [],
    items: ['Start Game', 'Continue Game', 'Configuration', 'Highscores', 'Quit'],
  });
  it('leads with the saved game, if there is one', () => {
    expect(buttons(open(menu))).toEqual([
      'pick:0 New game leads',
      'pick:3 High scores',
      'pick:2 Options',
      'pick:4 Quit',
    ]);
    expect(buttons(open(menu, { games: 1, kept: 'x' }))[0]).toBe('pick:1 Continue game leads');
    expect(eventsFor(menu, { type: 'action', id: 'pick:3' })).toEqual([[EVENT.pick, 12, 3]]);
  });
});

describe('lists', () => {
  it('keep the kinds of things, and tell their weight apart', () => {
    const bag = list(
      ['Your inventory (total weight: 850g)'],
      [
        'Weapons',
        ['a balsa spear [650g]'],
        'Scrolls',
        ['an encrypted scroll [200g]', 'an encrypted scroll …'],
      ],
    );
    const sheet = open(bag);
    expect(sheet.title).toBe('Your inventory');
    expect(sheet.subtitle).toBe('Total weight: 850g');
    expect(rows(sheet)).toEqual([
      'pick:0 | Weapons | a balsa spear | 650g',
      'pick:1 | Scrolls | an encrypted scroll | 200g',
    ]);
    expect(sheet.cancel).toBe('Close');
    expect(eventsFor(bag, { type: 'item', id: 'pick:1' })).toEqual([[EVENT.pick, 12, 1]]);
    expect(eventsFor(bag, { type: 'cancel' })).toEqual([keyEvent(KEY.escape)]);
  });

  it('say so when they are empty', () => {
    expect(open(list(['What do you want to eat?'], [])).text).toEqual(['Nothing.']);
  });

  it('of the equipment name every place, also the longest', () => {
    const sheet = open(
      list(
        ['Equipment menu [ESC exits]', '', 'Total weight: 0g'],
        [['helmet:             -'], ['right hand wielded: a fir club [1kg]']],
      ),
    );
    expect(sheet.title).toBe('Equipment menu');
    expect(sheet.subtitle).toBe('Total weight: 0g');
    expect(rows(sheet)).toEqual([
      'pick:0 | Helmet | nothing',
      'pick:1 | Right hand wielded | a fir club (1kg)',
    ]);
  });

  it('of gods name them and what they are of', () => {
    const sheet = open(
      list(
        ['To Whom you want to address your prayers?'],
        [
          ['L+ Legifer', 'Legifer, the god of law'],
          ['C= Scabies', 'Scabies, the goddess of sickness'],
        ],
      ),
    );
    expect(rows(sheet)).toEqual([
      'pick:0 | Legifer | the god of law · L+',
      'pick:1 | Scabies | the goddess of sickness · C=',
    ]);
  });

  it('for an item have what it is above what can be done with it', () => {
    const sheet = open(list(['a holy banana'], ['It is yellow.', '', ['e: eat it'], ['d: drop item']]));
    expect(sheet.text).toEqual(['It is yellow.']);
    expect(rows(sheet)).toEqual(['pick:0 | e | Eat it', 'pick:1 | d | Drop item']);
  });

  it('of keys have the lines about walking above the commands', () => {
    const sheet = open(
      list(
        ['Keyboard Layout', '', 'Key       Description'],
        [
          '789       movement (normal)',
          '4 6        or use arrow keys',
          '123        or both',
          ['.         wait a turn'],
        ],
      ),
    );
    expect(sheet.text).toEqual(['789 movement (normal)', '4 6 or use arrow keys', '123 or both']);
    expect(rows(sheet)).toEqual(['pick:0 | . | Wait a turn']);
  });

  it('of what became of the body are answers', () => {
    const sheet = open(
      list(['Do you want to see your:'], [['i = inventory'], ['n = nothing (end the game)']]),
    );
    expect(buttons(sheet)).toEqual(['pick:0 Inventory', 'pick:1 End the game leads']);
    expect(sheet.cancel).toBeNull();
  });

  it('of settings leave out what does nothing here', () => {
    const sheet = open(
      list(
        ['Which setting do you wish to configure? (* requires restart)', '', 'Setting      Value'],
        [
          'General Setup',
          ['Autosave interval      100 turns', 'Autosave interval\n\nHow often\nthe game is kept.'],
          ["Player's default name      -             "],
          ['Use sound effects      no'],
          ['* Window width in pixels      800'],
        ],
      ),
    );
    expect(rows(sheet)).toEqual([
      'pick:0 | General Setup | Autosave interval | 100 turns · How often the game is kept.',
      "pick:1 | General Setup | Player's default name | none",
    ]);
  });

  it('of messages start with the newest, whole', () => {
    const sheet = open(
      list(['Message history'], [['12:00 You wake'], ['      up early.'], ['12:01 A lion roars.']], false),
    );
    expect(sheet.text).toEqual(['12:01 A lion roars.', '12:00 You wake up early.']);
  });

  it('of saved games tell when, in words', () => {
    const sheet = open(
      list(
        ['Choose a file and be sorry:'],
        [
          ['2026/12/29-06:26:22 Ada_Marsh_20240301_120000  has backup(s)!'],
          ['2026/01/02-16:00:09 Bo_20240301_120000 (AutoSave)'],
        ],
      ),
    );
    expect(rows(sheet)).toEqual([
      'pick:0 | Ada Marsh | 29 Dec 2026, 06:26, with a backup',
      'pick:1 | Bo | 2 Jan 2026, 16:00, in the middle of the game',
    ]);
  });

  it('that only tell something go on with a button', () => {
    const sheet = open(
      list(["Adventurers' Hall of Fame"], [['1    3120    Ada, killed by a goblin']], false),
    );
    expect(sheet.select).toBe('none');
    expect(sheet.cancel).toBeNull();
    expect(rows(sheet)).toEqual(['row:0 | Ada, killed by a goblin | Number 1, 3120 points']);
    expect(buttons(sheet)).toEqual([`key:${KEY.escape} Continue leads`]);
  });
});

describe('the character', () => {
  it('has what is lost, hurt and changed, and the gods', () => {
    const sheet = characterSheet(
      {
        ...STATUS,
        body: [
          { name: 'torso', hp: 3, maxHp: 20, usable: true, vital: true },
          { name: 'left arm', vital: false },
        ],
        notes: [{ text: 'Hungry!', color: '#ff0000' }],
      },
      { ...SCENE, gods: [{ name: 'Seges', prayed: 190, mood: 1 }, { name: 'Legifer' }] },
    );
    const facts = sheet.facts!.flatMap(({ facts: some }) =>
      some.map(({ label, value }) => `${label}: ${plain(value)}`),
    );
    expect(facts).toEqual(
      expect.arrayContaining([
        'State: Hungry',
        'Torso: 3/20',
        'Left arm: missing',
        'Dexterity: 8 (normally 10)',
        'Seges: prayed 3 hours ago, was pleased',
        'Legifer: not prayed to',
      ]),
    );
  });
});
