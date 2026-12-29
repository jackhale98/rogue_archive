// SPDX-License-Identifier: GPL-3.0-or-later
/** The dialogs: what they show of what the engine tells, and what their answers do. */
import { describe, expect, it } from 'vitest';
import type { Action, Ask, Item, Question } from '../adapter/ask.ts';
import { promptOf, troubles } from '../adapter/band.ts';
import { ESCAPE, press, RETURN } from '../adapter/input.ts';
import { EVENT } from '../adapter/protocol.ts';
import { characterSheet, pageView, replyTo, viewOf, type Page, type View } from '../adapter/sheets.ts';
import { act, choose } from '../adapter/things.ts';
import { ARMOUR, ask, DAGGER, HEAL, item, mark, spell, STATUS } from './asks.ts';

type More = Parameters<typeof ask>[1];
const view = (question: Question, more: More = {}): View => viewOf(ask(question, more))!;
const page = (open: Page, of: Ask): View => pageView(open, of)!;
const rows = ({ sheet }: View) =>
  (sheet.items ?? []).map(({ label, detail }) => (detail ? `${label}: ${detail}` : label));
const chosen = (from: View, id: string) => replyTo(from, { type: 'item', id });
const left = (from: View) => replyTo(from, { type: 'cancel' });

const action = (key: string, text: string, ...on: number[]): Action => ({ key, text, for: on });

describe('a new character', () => {
  const build: Question = {
    kind: 'menu',
    about: 'build',
    text: 'By custom, a character has...',
    at: 0,
    options: [
      { key: 'a', text: 'a) Strong character', about: 'Strength: 20\nDexterity: 15\n' },
      { key: 'b', text: 'b) Agile character' },
    ],
  };
  it('has to be somebody', () => {
    const { sheet } = view(build);
    expect(sheet).toMatchObject({ title: 'What kind of character?', cancel: null });
    expect(rows(view(build))).toEqual(['Strong character: Strength: 20 · Dexterity: 15', 'Agile character']);
    expect(chosen(view(build), '1')).toEqual({ events: [choose(1)] });
  });
  it('is a woman or a man, and neither is no', () => {
    const which = view({
      kind: 'yesno',
      text: 'Are you male or female?',
      at: 0,
      options: [
        { key: 'f', text: 'Female' },
        { key: 'm', text: 'Male' },
      ],
    });
    expect(rows(which)).toEqual(['Female', 'Male']);
    expect(which.sheet.cancel).toBeNull();
    expect(chosen(which, 'no')).toEqual({ events: [choose(1)] });
  });
});

describe('the pack', () => {
  const pack = ask({
    kind: 'list',
    title: 'Inventory',
    items: [{ ...ARMOUR, about: 'Armour class: 3\nWeight:   4.00 kg\nMaterial: leather' }, HEAL],
    actions: [
      action('d', '(d)rop', 1),
      action('u', '(u)nequip', 0),
      action('u', '(u)se', 1),
      action('n', '(n)ote', 0, 1),
    ],
    carries: '4.6kg',
    canCarry: '52kg',
  });
  it('says what is worn, and what matters of each thing', () => {
    const list = viewOf(pack)!;
    expect(list.sheet).toMatchObject({ title: 'Inventory', subtitle: '4.6kg of 52kg', cancel: 'Close' });
    expect(rows(list)).toEqual([
      'An uncursed leather armour +1: worn · Armour class: 3 · 4.00 kg',
      'An uncursed potion of healing',
    ]);
    expect(list.sheet.items!.map(({ group }) => group)).toEqual(['Armour', 'Potions']);
    expect(chosen(list, '1')).toEqual({ page: { kind: 'item', index: 1 } });
  });
  it('offers what a thing is for, with its key', () => {
    const potion = page({ kind: 'item', index: 1 }, pack);
    expect(potion.sheet.items!.map(({ key, label }) => `${key} ${label}`)).toEqual([
      'u Drink',
      'd Drop',
      'n Note',
      't Throw',
    ]);
    // A command of its own: the pack is closed first.
    expect(chosen(potion, 'throw')).toMatchObject({ plan: { events: [press(ESCAPE)] } });
    expect(chosen(potion, 'act:d')).toEqual({ events: [act(1, 'd')] });
    expect(left(potion)).toEqual({ page: null });
    expect(pageView({ kind: 'item', index: 9 }, pack)).toBeNull();
    expect(pageView({ kind: 'item', index: 0 }, ask({ kind: 'command' }))).toBeNull();
  });
  it('is only a list where one thing is chosen', () => {
    const drink = view({ kind: 'list', title: 'Choose a potion to drink', items: [HEAL] });
    expect(chosen(drink, '0')).toEqual({ events: [choose(0)] });
    expect(left(drink)).toEqual({ events: [press(ESCAPE)] });
  });
});

describe('a shop', () => {
  const spear: Item = item('an uncursed spear +0', 'WT_SPEAR', { price: 20 });
  const arrows = item('50 uncursed arrows +0', 'AMT_ARROW', { sort: 'IT_AMMO', price: 5, count: 50 });
  const store = ask({
    kind: 'list',
    about: 'store',
    title: 'DND store',
    items: [arrows, spear],
    actions: [action('b', '(b)uy', 0, 1)],
    account: 2000,
  });
  it('has the prices, and what there is to pay them', () => {
    const list = viewOf(store)!;
    expect(list.sheet.subtitle).toBe('2000 gold in the bank · 250 gold in your purse');
    expect(rows(list)).toEqual(['50 uncursed arrows +0: 5 gold each', 'An uncursed spear +0: 20 gold']);
  });
  it('sells with one button, and says nothing of drinking', () => {
    const only = page({ kind: 'item', index: 1 }, store);
    expect(only.sheet.actions).toEqual([{ id: 'act:b', label: 'Buy', key: 'b', primary: true }]);
    expect(only.sheet.items).toBeUndefined();
  });
  it('takes everything at once where the game does', () => {
    const chest = view({
      kind: 'list',
      title: 'On the floor',
      items: [HEAL, DAGGER],
      actions: [action('g', '(g)et', 0, 1), action('a', 'get (a)ll', 0, 1)],
    });
    expect(chest.sheet.actions).toEqual([{ id: 'act:a', label: 'Get all', key: 'a' }]);
    expect(replyTo(chest, { type: 'action', id: 'act:a' })).toEqual({ events: [act(0, 'a')] });
  });
});

describe('questions', () => {
  const options = [
    { key: 'Y', text: 'Yes' },
    { key: 'N', text: 'No' },
  ];
  const yesno = (text: string) => view({ kind: 'yesno', text, at: 0, options });
  it('have one yes and one no', () => {
    const buy = yesno('Do you want to buy the dagger for 10 gold?');
    expect(buy.sheet.actions).toMatchObject([{ id: 'yes', primary: true, destructive: false }]);
    expect(buy.sheet.cancel).toBe('No');
    expect(replyTo(buy, { type: 'action', id: 'yes' })).toEqual({ events: [choose(0)] });
    expect(left(buy)).toEqual({ events: [press(ESCAPE)] });
    expect(yesno('Are you sure you want to quit?').sheet.actions).toMatchObject([
      { primary: false, destructive: true },
    ]);
  });
  it('have a short title, and the rest as text', () => {
    const long =
      'You can learn this spell. It takes a long time, and it costs more than you will like, or so they say here.';
    expect(yesno(long).sheet).toMatchObject({
      title: 'You can learn this spell.',
      text: ['It takes a long time, and it costs more than you will like, or so they say here.'],
    });
  });
  it('take a number, and no word for it', () => {
    const many = view({ kind: 'count', text: 'How much do you want to deposit?', value: 250 });
    expect(many.sheet.input).toMatchObject({ value: '250', numeric: true, suggestions: ['1', '125', '250'] });
    expect(replyTo(many, { type: 'text', text: ' 40 ' })).toEqual({ events: [[EVENT.count, 40]] });
    expect(replyTo(many, { type: 'text', text: 'all' })).toBeNull();
  });
  it('take words, or a monster by its symbol', () => {
    const name = view({ kind: 'text', text: 'Your name:', value: '', max: 40 });
    expect(name.sheet.input).toMatchObject({ label: 'Your name', maxLength: 40 });
    expect(replyTo(name, { type: 'text', text: 'Ann' })).toEqual({ events: [[EVENT.text, 'Ann']] });
    const monsters = [
      { name: 'giant bat', key: 'b' },
      { name: 'gnome', key: 'g' },
      { name: 'gnome king', key: 'g' },
    ];
    const symbol = view({ kind: 'text', text: 'Which one?', value: '', max: 1, monsters });
    expect(rows(symbol)).toEqual(['Giant bat', 'Gnome, gnome king']);
    expect(chosen(symbol, '1')).toEqual({ events: [[EVENT.text, 'g']] });
  });
  it('of what is picked up are marks', () => {
    const sorts = [
      { text: 'amulets', key: '"', on: true as const },
      { text: 'coins', key: '$' },
    ];
    const pickup = view({ kind: 'pickup', sorts });
    expect(pickup.sheet.items!.map(({ label, selected }) => [label, selected])).toEqual([
      ['Amulets', true],
      ['Coins', false],
    ]);
    expect(chosen(pickup, '1')).toEqual({ events: [choose(2)] });
    expect([pickup.sheet.cancel, pickup.sheet.actions]).toEqual(['Done', undefined]);
  });
  it('of the map stay on the map', () => {
    expect(viewOf(ask({ kind: 'command' }))).toBeNull();
    const open: Question = { kind: 'direction', text: 'Open which door?', directions: [4, 6] };
    expect(viewOf(ask(open))).toBeNull();
    expect(promptOf(ask(open), false)).toBe('Open which door: which direction?');
    expect(promptOf(ask({ kind: 'command' }), true)).toBe('Run: which direction?');
    expect(promptOf(ask({ kind: 'command' }), false)).toBeNull();
  });
});

describe('spells', () => {
  it('say what stands in the way of casting them', () => {
    const spells = [spell('mle', 'magic missile'), spell('fgr', 'finger of death', 7, 1)];
    const list = view({ kind: 'spells', spells }, { status: { mp: 5 } });
    expect(list.sheet.subtitle).toBe('5 of 20 MP');
    expect(rows(list)).toEqual([
      'Magic missile: 1 MP · knowledge 3',
      'Finger of death: 7 MP · knowledge 1 · more MP than you have · too difficult: intelligence 21 needed',
    ]);
  });
});

describe('texts', () => {
  it('go on with Return, as Escape would skip what follows', () => {
    const store = view({
      kind: 'message',
      about: 'store',
      title: 'DND store',
      text: 'Good day!\n\nLook around.',
    });
    expect(store.sheet).toMatchObject({ text: ['Good day!', 'Look around.'], cancel: 'Continue' });
    expect(left(store)).toEqual({ events: [press(RETURN)] });
    const note: Question = { kind: 'message', text: 'It is late.' };
    expect(view(note).sheet).toMatchObject({ title: 'NLarn', cancel: 'Close' });
    expect(view(note, { dead: true }).sheet.cancel).toBe('Continue');
  });
  it('keep their columns', () => {
    const table = view({ kind: 'message', title: 'Scores', text: '\n  1  Ann   20\n  2  Ben    3\n' });
    expect(table.sheet).toMatchObject({ preformatted: true, text: ['  1  Ann   20', '  2  Ben    3'] });
  });
  it('leave out the drawing of a level, which no phone has room for', () => {
    const rule = (title: string) => `-- ${title} ${'-'.repeat(24)}`;
    const { text } = view(
      {
        kind: 'message',
        title: 'R. I. P.',
        text: `Ann, killed.\n\n${rule('The current level')}\n\n#####\n#@..#\n#####\n\n\n${rule('Attributes')}\n\nStrength:   20\nWisdom:     12`,
      },
      { dead: true },
    ).sheet;
    expect(text).toEqual([
      'Ann, killed.',
      '',
      rule('The current level'),
      '',
      'It is drawn in the memorial file.',
      '',
      rule('Attributes'),
      '',
      'Strength:   20',
      'Wisdom:     12',
    ]);
  });
});

describe('the character', () => {
  const facts = (status = {}) =>
    characterSheet({ ...STATUS, ...status }).facts!.flatMap((group) => group.facts);
  it('has numbers, a quest and a state', () => {
    expect(facts()).toContainEqual({ label: 'Time left', value: '299 mobuls' });
    expect(facts()).toContainEqual({ label: 'Place', value: 'Caverns 3' });
    expect(facts().some(({ label }) => label === 'State' || label === 'Taxes to pay')).toBe(false);
    const weak = facts({ strength: [14, 20], taxes: 90, effects: [{ what: 'ET_POISON', text: 'poisoned' }] });
    expect(weak).toContainEqual({ label: 'Strength', value: '14 (20 of your own)' });
    expect(weak).toContainEqual({ label: 'State', value: 'poisoned' });
    expect(weak).toContainEqual({ label: 'Taxes to pay', value: '90' });
  });
  it('has troubles, told in the band', () => {
    const effects = [
      { what: 'ET_SPEED', text: 'fast', fading: true as const },
      { what: 'ET_PROTECTION', text: 'protected' },
    ];
    expect(troubles({ ...STATUS, effects, taxes: 90 })).toEqual([
      { text: 'Fast', bad: true },
      { text: 'Protected', bad: false },
      { text: 'Taxes to pay: 90', bad: true },
    ]);
  });
  it('knows places, the nearest first', () => {
    const landmarks = [
      mark(20, 8, 'LS_ALTAR', 'an altar'),
      mark(10, 5, 'LS_STAIRSUP', 'stairs'),
      mark(10, 8, 'LS_THRONE', 'x'),
    ];
    const places = page({ kind: 'places' }, ask({ kind: 'command' }, { scene: { landmarks } }));
    expect(rows(places)).toEqual(['Stairs: 3 steps ↑', 'An altar: 10 steps →']);
    expect(chosen(places, '1')).toMatchObject({ plan: { to: [20, 8] } });
    expect(rows(page({ kind: 'places' }, ask({ kind: 'command' })))).toEqual([]);
  });
});
