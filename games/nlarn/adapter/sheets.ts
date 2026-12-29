// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The game's lists, questions, texts and buildings as native dialogs, and a
 * few pages of the adapter's own (one thing of a list, the character, the
 * places on the map). What is asked comes as data (ask.ts); each dialog here
 * says what its answers do.
 */
import type { GameSheet, GameSheetAnswer, GameSheetFacts, GameSheetItem } from '@rogue-archive/game-api';
import type { Action, Ask, Asking, Item, Question, Scene, Spell, Status } from './ask.ts';
import { placeOf } from './files.ts';
import { ARROWS, ESCAPE, press, RETURN, towards, type Plan } from './input.ts';
import { EVENT, type Event } from './protocol.ts';
import { capital, count, isTable, mobuls, paragraphs, plain, withoutLevel } from './text.ts';
import { act, choose, distance, doWith, needed, SORTS, travelTo } from './things.ts';

/** A page of the adapter's own. */
export type Page =
  /** One thing of the list that is open. */
  { kind: 'item'; index: number } | { kind: 'character' } | { kind: 'places' };

/** What an answer does. */
export type Reply =
  /** The answer to this question. */
  | { events: readonly Event[] }
  /** A command, and answers to what it asks. */
  | { plan: Plan }
  | { page: Page | null };

export interface View {
  /** The same as long as the dialog stays open while the game goes on. */
  id: string;
  sheet: Omit<GameSheet, 'id'>;
  /** What each of the rows and buttons does, by its id. */
  replies: Record<string, Reply>;
  text?(text: string): Reply | null;
  cancel: Reply | null;
}

const BACK: Reply = { events: [press(ESCAPE)] };
const describe = (parts: readonly (string | false | undefined)[]): string =>
  parts.filter(Boolean).join(' · ');
const gold = (pieces: number): string => `${pieces} gold`;

const TITLES: Partial<Record<NonNullable<Asking<'menu'>['about']>, string>> = {
  build: 'What kind of character?',
  settings: 'Settings',
  square: 'What to do here',
};

/** Its title, or a short question itself; then the rest of the text. */
function heading(ask: { title?: string; about?: string; text?: string }): {
  title: string;
  text: string[];
} {
  const lines = paragraphs(ask.text ?? '');
  if (ask.title) return { title: ask.title, text: lines };
  const known = TITLES[ask.about as keyof typeof TITLES];
  if (known) return { title: known, text: ask.about === 'build' ? [] : lines };
  const [first = '', ...rest] = lines;
  if (first.length <= 80) return { title: capital(first), text: rest };
  const sentence = /^(.{1,80}?[.!?])\s+(.*)$/.exec(first);
  return sentence
    ? { title: sentence[1]!, text: [sentence[2]!, ...rest] }
    : { title: 'A question', text: lines };
}

const withText = (text: readonly string[]): Pick<GameSheet, 'text'> => (text.length > 0 ? { text } : {});

// ---------------------------------------------------------------------------
// Menus and questions

function menuView(ask: Asking<'menu' | 'yesno'>): View {
  const { title, text } = heading(ask);
  // A new character has to be somebody, and Escape would only ask again.
  const insists = ask.about === 'build';
  const items = ask.options.map((option, i): GameSheetItem => {
    const about = option.about?.split('\n').filter(Boolean).join(' · ');
    return {
      id: String(i),
      ...(option.key ? { key: option.key } : {}),
      label: plain(option.text),
      ...(about ? { detail: about } : {}),
      ...(option.off ? { disabled: 'Not to be had now' } : {}),
      ...(i === ask.at && ask.about !== 'square' ? { current: true } : {}),
    };
  });
  return {
    id: `menu:${ask.about ?? ''}:${title}`,
    sheet: {
      title,
      ...withText(text),
      items,
      cancel: insists ? null : ask.about === 'settings' ? 'Done' : 'Close',
      size: items.length > 6 || text.join(' ').length > 300 ? 'list' : 'question',
    },
    replies: Object.fromEntries(items.map(({ id }, i) => [id, { events: [choose(i)] }])),
    cancel: insists ? null : BACK,
  };
}

/** Questions where Yes cannot be taken back. */
const GRAVE = /are you sure|really|desecrate/i;

function yesNoView(ask: Asking<'menu' | 'yesno'>): View {
  const { title, text } = heading(ask);
  const [yes, no] = ask.options as [{ text: string; key: string }, { text: string; key: string }];
  const replies: Record<string, Reply> = { yes: { events: [choose(0)] }, no: { events: [choose(1)] } };
  // "Female" or "Male" is no yes or no: both are answers, and one of them has to be given.
  if (yes.text !== 'Yes')
    return {
      id: 'choice',
      sheet: {
        title,
        ...withText(text),
        items: [
          { id: 'yes', label: yes.text, key: yes.key },
          { id: 'no', label: no.text, key: no.key },
        ],
        cancel: null,
        size: 'question',
      },
      replies,
      cancel: null,
    };
  const grave = GRAVE.test(ask.text);
  return {
    id: 'yesno',
    sheet: {
      title,
      ...withText(text),
      actions: [{ id: 'yes', label: yes.text, key: yes.key, primary: !grave, destructive: grave }],
      cancel: no.text,
      size: 'question',
    },
    replies,
    cancel: BACK,
  };
}

// ---------------------------------------------------------------------------
// Lists of things

/** "Damage: +3 · Accuracy: +5 · 0.60 kg", out of the game's description. */
const inShort = (about: string | undefined): string[] =>
  (about ?? '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').replace(/^Weight: /, ''))
    .filter((line) => line !== '' && !/^(Material|Price):/.test(line));

const itemDetail = ({ worn, sort, price, count: many, about }: Item): string =>
  describe([
    worn && (sort === 'IT_WEAPON' ? 'wielded' : sort === 'IT_AMMO' ? 'ready' : 'worn'),
    price !== undefined && `${gold(price)}${(many ?? 1) > 1 ? ' each' : ''}`,
    ...inShort(about),
  ]);

/** "Take all" is not about the one thing that is selected. */
const isForAll = ({ text }: Action): boolean => /\ball\b|\(a\)ll/.test(text);
const actionId = (action: Action): string => `act:${action.key}`;

/** The pack, and not a list like it in a building or on the floor. */
export const isPack = (ask: Question): boolean =>
  ask.kind === 'list' && ask.about === undefined && ask.carries !== undefined && ask.actions !== undefined
    ? ask.actions.some(({ key }) => key === 'd')
    : false;

function listView(ask: Asking<'list'>, status: Status | null): View {
  const title = ask.title ?? 'Things';
  const items = ask.items.map((item, i): GameSheetItem => ({
    id: String(i),
    label: capital(item.text),
    detail: itemDetail(item),
    group: SORTS[item.sort] ?? 'Other things',
  }));
  const all = (ask.actions ?? []).filter((action) => isForAll(action) && action.for.length > 0);
  const replies: Record<string, Reply> = Object.fromEntries(
    items.map(({ id }, i) => [
      id,
      ask.actions ? { page: { kind: 'item', index: i } } : { events: [choose(i)] },
    ]),
  );
  for (const action of all) replies[actionId(action)] = { events: [act(action.for[0]!, action.key)] };
  const subtitle = describe([
    ask.account !== undefined && `${gold(ask.account)} in the bank`,
    ask.account !== undefined && status !== null && status.gold > 0 && `${gold(status.gold)} in your purse`,
    ask.carries !== undefined && `${ask.carries} of ${ask.canCarry}`,
  ]);
  return {
    id: `list:${ask.about ?? ''}:${title}`,
    sheet: {
      title,
      ...(subtitle ? { subtitle } : {}),
      ...(items.length > 0 ? { items } : { text: ['There is nothing.'] }),
      ...(all.length > 0
        ? {
            actions: all.map((action) => ({
              id: actionId(action),
              label: plain(action.text),
              key: action.key,
            })),
          }
        : {}),
      cancel: 'Close',
      size: 'list',
    },
    replies,
    cancel: BACK,
  };
}

/** What "use" does with things of this sort. */
const USED: Record<string, string> = { IT_POTION: 'Drink', IT_SCROLL: 'Read', IT_BOOK: 'Read' };
/** Has a command of its own in the game, and is no action of the pack. */
const THROWABLE = /^IT_(POTION|WEAPON)$/;

/** One thing of the list, and what can be done with it. */
function itemView(ask: Asking<'list'>, index: number): View | null {
  const item = ask.items[index];
  if (!item || !ask.actions) return null;
  const replies: Record<string, Reply> = {};
  const rows: GameSheetItem[] = [];
  for (const action of ask.actions) {
    if (isForAll(action) || !action.for.includes(index)) continue;
    const id = actionId(action);
    const label = plain(action.text);
    rows.push({ id, key: action.key, label: (label === 'Use' && USED[item.sort]) || label });
    replies[id] = { events: [act(index, action.key)] };
  }
  if (isPack(ask) && THROWABLE.test(item.sort)) {
    rows.push({ id: 'throw', key: 't', label: 'Throw' });
    replies.throw = { plan: doWith('throw', item, { list: true }) };
  }
  // What it is for comes first.
  rows.sort((a, b) => Number(b.key === 'u') - Number(a.key === 'u'));
  const about = (item.about ?? '').split('\n').filter(Boolean);
  // One thing to do is a button; more are a list.
  const [only] = rows;
  const single = rows.length === 1 && only !== undefined;
  return {
    id: 'item',
    sheet: {
      title: capital(item.text),
      text: rows.length > 0 ? about : [...about, 'Nothing can be done with it here.'],
      ...(single
        ? { actions: [{ id: only.id, label: String(only.label), key: only.key!, primary: true }] }
        : rows.length > 0
          ? { items: rows }
          : {}),
      cancel: 'Back',
      size: 'question',
    },
    replies,
    cancel: { page: null },
  };
}

function spellsView(ask: Asking<'spells'>, status: Status | null): View {
  const row = (spell: Spell, i: number): GameSheetItem => ({
    id: String(i),
    key: spell.code,
    label: capital(spell.name),
    detail: describe([
      `${spell.level} MP`,
      `knowledge ${spell.knowledge}`,
      status !== null && spell.level > status.mp && 'more MP than you have',
      status !== null &&
        needed(spell) > status.intelligence[0] &&
        `too difficult: intelligence ${needed(spell)} needed`,
      spell.about,
    ]),
  });
  return {
    id: 'spells',
    sheet: {
      title: ask.title ?? 'Spells',
      ...(status ? { subtitle: `${status.mp} of ${status.maxMp} MP` } : {}),
      items: ask.spells.map(row),
      cancel: 'Close',
      size: 'list',
    },
    replies: Object.fromEntries(ask.spells.map((_, i) => [String(i), { events: [choose(i)] }])),
    cancel: BACK,
  };
}

const pickupView = (ask: Asking<'pickup'>): View => ({
  id: 'pickup',
  sheet: {
    title: 'What you pick up as you walk',
    items: ask.sorts.map(({ text, key, on }, i) => ({
      id: String(i),
      key,
      label: capital(text),
      selected: on === true,
    })),
    select: 'many',
    cancel: 'Done',
    size: 'list',
  },
  // (The game's numbers for the sorts begin at 1.)
  replies: Object.fromEntries(ask.sorts.map((_, i) => [String(i), { events: [choose(i + 1)] }])),
  cancel: BACK,
});

const monstersView = (ask: Asking<'monsters'>): View => ({
  id: 'monsters',
  sheet: {
    title: ask.title ?? 'Which monster?',
    items: ask.names.map((name, i) => ({ id: String(i), label: capital(name) })),
    cancel: 'Close',
    size: 'list',
  },
  replies: Object.fromEntries(ask.names.map((_, i) => [String(i), { events: [choose(i)] }])),
  cancel: BACK,
});

// ---------------------------------------------------------------------------
// Numbers and words

function countView(ask: Asking<'count'>): View {
  const { title, text } = heading(ask);
  const some = [1, Math.round(ask.value / 2), ask.value].filter((n) => n > 0).map(String);
  return {
    id: 'count',
    sheet: {
      title,
      ...withText(text),
      input: {
        label: 'How many',
        value: String(ask.value),
        numeric: true,
        maxLength: 8,
        suggestions: [...new Set(some)],
      },
      cancel: 'Cancel',
      size: 'question',
    },
    replies: {},
    text: (value) => (/^\d{1,8}$/.test(value.trim()) ? { events: [[EVENT.count, Number(value)]] } : null),
    cancel: BACK,
  };
}

function textView(ask: Asking<'text'>): View {
  const { title, text } = heading(ask);
  if (ask.monsters) {
    // One symbol stands for all monsters that have it.
    const symbols = [...new Set(ask.monsters.map(({ key }) => key))];
    return {
      id: 'symbol',
      sheet: {
        title,
        ...withText(text),
        items: symbols.map((symbol, i) => ({
          id: String(i),
          key: symbol,
          label: capital(
            ask
              .monsters!.filter(({ key }) => key === symbol)
              .map(({ name }) => name)
              .join(', '),
          ),
        })),
        cancel: 'Cancel',
        size: 'list',
      },
      replies: Object.fromEntries(
        symbols.map((symbol, i) => [String(i), { events: [[EVENT.text, symbol]] }]),
      ),
      cancel: BACK,
    };
  }
  return {
    id: 'text',
    sheet: {
      title,
      ...withText(text),
      input: { label: title.replace(/[:?]\s*$/, ''), value: ask.value, maxLength: ask.max },
      cancel: 'Cancel',
      size: 'question',
    },
    replies: {},
    text: (value) => ({ events: [[EVENT.text, value]] }),
    cancel: BACK,
  };
}

// ---------------------------------------------------------------------------
// Texts

/** Return, and not Escape, which the game would take for "no more of this" at some of them. */
const GO_ON: Reply = { events: [press(RETURN)] };

/** Where something else comes after the text. */
const GREETS = new Set<string>(['welcome', 'store', 'tradepost']);

function messageView(ask: Asking<'message'>, dead: boolean): View {
  const table = isTable(ask.text);
  const text = table ? withoutLevel(ask.text.replace(/^\n+|\s+$/g, '').split('\n')) : paragraphs(ask.text);
  const long = text.length > 8 || ask.text.length > 500;
  return {
    id: `message:${ask.title ?? ''}`,
    sheet: {
      title: ask.title ?? 'NLarn',
      text,
      ...(table ? { preformatted: true } : {}),
      cancel: dead || (ask.about && GREETS.has(ask.about)) ? 'Continue' : 'Close',
      size: long ? 'full' : 'question',
    },
    replies: {},
    cancel: GO_ON,
  };
}

function historyView(ask: Asking<'history'>): View {
  return {
    id: 'history',
    sheet: {
      title: ask.title ?? 'Messages',
      subtitle: 'The last ones first',
      text: ask.lines.map(({ turn, text }) => `${turn}: ${text}`),
      cancel: 'Close',
      size: 'full',
    },
    replies: {},
    cancel: BACK,
  };
}

const windowView = (ask: Asking<'window'>): View => ({
  id: 'window',
  sheet: {
    title: 'NLarn',
    text: ask.lines,
    preformatted: true,
    cancel: 'Continue',
    size: 'list',
  },
  replies: {},
  cancel: GO_ON,
});

// ---------------------------------------------------------------------------
// The adapter's own pages

const ATTRIBUTES = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom'] as const;

/** What is left until it is too late. */
export const timeLeft = ({ left, mobul }: Status): string => count(mobuls(left, mobul), 'mobul');

export function characterSheet(status: Status): Omit<GameSheet, 'id'> {
  const facts = (
    heading: string,
    pairs: readonly [string, string | number | undefined][],
  ): GameSheetFacts => ({
    heading,
    facts: pairs.flatMap(([label, value]) => (value === undefined ? [] : [{ label, value: String(value) }])),
  });
  return {
    title: status.name,
    subtitle: `Level ${status.level}, ${status.title}`,
    facts: [
      facts('Now', [
        ['Hit points', `${status.hp} of ${status.maxHp}`],
        ['Mana', `${status.mp} of ${status.maxMp}`],
        ['Armour class', status.ac],
        ['Experience', status.experience],
        ['State', status.effects.map(({ text }) => text).join(', ') || undefined],
      ]),
      facts(
        'Attributes',
        ATTRIBUTES.map((name) => {
          const [now, own] = status[name];
          return [capital(name), now === own ? now : `${now} (${own} of your own)`];
        }),
      ),
      facts('The quest', [
        ['Time left', timeLeft(status)],
        ['Turn', status.turn],
        ['Place', capital(placeOf(status.map))],
        ['Difficulty', status.difficulty],
      ]),
      facts('What you have', [
        ['Gold', status.gold],
        ['In the bank', status.account],
        ['Taxes to pay', status.taxes],
        ['Carries', `${status.carries} of ${status.canCarry}`],
      ]),
    ],
    cancel: 'Close',
    size: 'full',
  };
}

function placesView(scene: Scene): View {
  const marks = scene.landmarks
    .filter((mark) => distance(scene.at, mark) > 0)
    .sort((a, b) => distance(scene.at, a) - distance(scene.at, b));
  return {
    id: 'places',
    sheet: {
      title: 'Travel to',
      ...(marks.length > 0
        ? {
            items: marks.map((mark, i) => ({
              id: String(i),
              label: capital(mark.text),
              detail: `${count(distance(scene.at, mark), 'step')} ${ARROWS[towards(scene.at, [mark.x, mark.y]) - 1]!}`,
            })),
          }
        : { text: ['You have found nothing on this level yet.'] }),
      cancel: 'Close',
      size: 'list',
    },
    replies: Object.fromEntries(marks.map((mark, i) => [String(i), { plan: travelTo(mark) }])),
    cancel: { page: null },
  };
}

/** A page of the adapter's own; null if there is no reason for it any more. */
export function pageView(page: Page, { ask, status, scene }: Ask): View | null {
  switch (page.kind) {
    case 'item':
      return ask.kind === 'list' ? itemView(ask, page.index) : null;
    case 'character':
      return ask.kind === 'command' && status
        ? { id: 'character', sheet: characterSheet(status), replies: {}, cancel: { page: null } }
        : null;
    case 'places':
      return ask.kind === 'command' && scene ? placesView(scene) : null;
  }
}

/** What the game asks as a dialog; null for what is done on the map. */
export function viewOf({ ask, status, dead }: Ask): View | null {
  switch (ask.kind) {
    case 'menu':
      return menuView(ask);
    case 'yesno':
      return yesNoView(ask);
    case 'list':
      return listView(ask, status);
    case 'spells':
      return spellsView(ask, status);
    case 'monsters':
      return monstersView(ask);
    case 'pickup':
      return pickupView(ask);
    case 'count':
      return countView(ask);
    case 'text':
      return textView(ask);
    case 'message':
      return messageView(ask, dead === true);
    case 'history':
      return historyView(ask);
    case 'window':
      return windowView(ask);
    case 'command':
    case 'run':
    case 'direction':
    case 'position':
      return null;
  }
}

export function replyTo(view: View, answer: GameSheetAnswer): Reply | null {
  switch (answer.type) {
    case 'item':
    case 'action':
      return view.replies[answer.id] ?? null;
    case 'text':
      return view.text?.(answer.text) ?? null;
    case 'cancel':
      return view.cancel;
  }
}
