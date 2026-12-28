import type { GameSheetAnswer } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import {
  askSheet,
  isInProgress,
  parseAsk,
  stepEvents,
  type Ask,
  type AskItem,
  type Reaction,
  type Screen,
} from '../adapter/ask.ts';
import { EVENT, SDLK, cmdEvent, keyEvent, pickEvent } from '../adapter/input.ts';

const local = { page: null, reading: false, names: ['Ada Marsh', 'Silas Greer'] };
const grey = '#c0c0c0';
const line = (text: string) => [[text, grey]] as const;
const ESCAPE = keyEvent(SDLK.ESCAPE);

function open(
  ask: Partial<Ask>,
  extra: Partial<typeof local> | { page: { entry: number; screen: Screen } } = {},
) {
  const shown = askSheet({ playing: true, ...ask }, { ...local, ...extra });
  if (!shown) throw new Error('No dialog');
  // An answer has to fit the screen it answers, whatever the game asks there.
  return {
    ...shown,
    answer(answer: GameSheetAnswer): Reaction | null {
      const reaction = shown.answer(answer);
      const first = reaction && 'steps' in reaction ? reaction.steps[0] : null;
      if (first) expect(stepEvents(first, { playing: true, ...ask })).not.toBeNull();
      return reaction;
    },
  };
}
const steps = (reaction: Reaction | null) => (reaction && 'steps' in reaction ? reaction.steps : null);
const events = (reaction: Reaction | null) =>
  steps(reaction)?.flatMap((step) => ('events' in step ? step.events : []));
const item = (id: string): GameSheetAnswer => ({ type: 'item', id });
const action = (id: string): GameSheetAnswer => ({ type: 'action', id });
const cancel: GameSheetAnswer = { type: 'cancel' };

const DAGGER: AskItem = {
  id: 3,
  key: 'a',
  label: 'A Dagger',
  slot: 'Weapon',
  kind: 'weapon',
  throwable: true,
  weight: 5,
};
const READY: AskItem = { key: 'b', slot: 'Ready' };
const PISTOL: AskItem = {
  id: 7,
  key: 'e',
  label: 'A Pistol',
  kind: 'weapon',
  throwable: false,
  weight: 9,
  text: [line('Loud.')],
};
const POTION: AskItem = { id: 8, key: 'f', label: 'A Potion', kind: 'use', throwable: true, weight: 1 };
const inventory = {
  screen: 'inventory',
  kind: 'browse',
  title: 'Inventory',
  y: 0,
  items: [DAGGER, READY, PISTOL, POTION],
} as const;

describe('what the game asks', () => {
  it('is read from the JSON, and anything else is nothing', () => {
    expect(parseAsk('{"playing":false,"screen":"main"}')).toEqual({ playing: false, screen: 'main' });
    expect(parseAsk(null)).toBeNull();
    expect(parseAsk('{"playing":')).toBeNull();
  });

  it('knows when there is a character to keep', () => {
    expect(isInProgress({ playing: false, screen: 'main' }, true)).toBe(false);
    for (const screen of ['background', 'domain', 'trait', 'name'] as const)
      expect(isInProgress({ playing: false, screen }, false)).toBe(true);
    expect(isInProgress({ playing: true, screen: 'map' }, false)).toBe(true);
    // The summary after death, the options from the main menu: as it was.
    expect(isInProgress({ playing: false, screen: 'page', kind: 'summary' }, true)).toBe(true);
    expect(isInProgress({ playing: false, screen: 'options' }, false)).toBe(false);
  });

  it('leaves the map, the marker and the map of the level to the page', () => {
    for (const screen of ['map', 'marker', 'minimap'] as const)
      expect(askSheet({ playing: true, screen }, local)).toBeNull();
  });
});

describe('the main menu', () => {
  it('offers the saved game first, and only if there is one', () => {
    const labels = (saved: boolean) =>
      open({ playing: false, screen: 'main', saved }).sheet.items!.map((i) => i.label);
    expect(labels(true)[0]).toBe('Resurrect');
    expect(labels(false)[0]).toBe('New journey');
    expect(labels(false)).not.toContain('Resurrect');
  });

  it('has no way out but the site’s, and answers with the game’s keys', () => {
    const shown = open({ playing: false, screen: 'main' });
    expect(shown.sheet.cancel).toBeNull();
    expect(events(shown.answer(item('n')))).toEqual([keyEvent('n')]);
  });
});

describe('a new character', () => {
  const traits = {
    screen: 'trait',
    creation: true,
    available: true,
    others: 20,
    title: 'Which extra trait do you start with?',
    y: 1,
    items: [
      { key: 'a', label: 'Adept', text: [line('+10% hit chance')] },
      { key: 'b', label: 'Tough', text: [line('+6 hit points')] },
    ],
  } as const;

  it('shows a page for an entry before it is taken', () => {
    const list = open(traits);
    expect(list.sheet.items!.map(({ detail }) => detail)).toEqual(['+10% hit chance', '+6 hit points']);
    expect(list.sheet.items![1]!.current).toBe(true);
    expect(list.answer(item('1'))).toEqual({ page: { entry: 1, screen: 'trait' } });
    const page = open(traits, { page: { entry: 1, screen: 'trait' } });
    expect(page.sheet.title).toBe('Tough');
    expect(events(page.answer(action('take')))).toEqual([pickEvent(1)]);
    expect(page.answer(cancel)).toEqual({ page: null });
  });

  it('shows the traits that cannot be taken yet, with what they need, and does not take them', () => {
    expect(open(traits).sheet.actions!.map(({ label }) => label)).toEqual(['Not available yet (20)']);
    expect(events(open(traits).answer(action('others')))).toEqual([keyEvent(SDLK.TAB)]);
    const expert = { key: 'a', label: 'Expert', text: [], needs: [['Adept', '#ff0000']] } as const;
    const others = { ...traits, available: false, items: [expert] };
    const page = open(others, { page: { entry: 0, screen: 'trait' } });
    expect(page.sheet.actions).toEqual([]);
    expect(page.sheet.text).toEqual([[{ text: 'Needs: ' }, { text: 'Adept', color: '#ff0000' }]]);
  });

  it('replaces the name in the game’s field by the one typed, without what the game does not take', () => {
    const shown = open({ screen: 'name', title: 'What is your name?', value: 'Al', max: 14 });
    expect(shown.sheet.input).toMatchObject({ value: 'Al', maxLength: 14, suggestions: local.names });
    const typed = events(shown.answer({ type: 'text', text: 'Zoë 2!' }))!;
    expect(typed.slice(0, 2)).toEqual([keyEvent(SDLK.BACKSPACE), keyEvent(SDLK.BACKSPACE)]);
    expect(String.fromCharCode(...typed.slice(2, -1).map((event) => event[1]))).toBe('Zo 2');
    expect(typed.at(-1)).toEqual(keyEvent(SDLK.RETURN));
  });
});

describe('the inventory', () => {
  it('keeps the game’s order and letters, and says what is in use', () => {
    const { items } = open(inventory).sheet;
    expect(items!.map(({ key }) => key)).toEqual(['a', 'b', 'e', 'f']);
    expect(items!.map(({ group }) => group)).toEqual(['In use', 'In use', 'Carried', 'Carried']);
    expect(items![1]).toMatchObject({ label: 'Nothing', detail: 'Ready · choose something' });
  });

  it('opens an item to read; an empty slot asks the game what to put there', () => {
    const shown = open(inventory);
    expect(shown.answer(item('2'))).toEqual({ page: { entry: 7, screen: 'inventory' } });
    expect(events(shown.answer(item('1')))).toEqual([pickEvent(1)]);
  });

  it('offers what can be done with an item', () => {
    const page = (entry: number, ask: Partial<Ask> = {}) =>
      open({ ...inventory, ...ask }, { page: { entry, screen: 'inventory' } });
    const labels = (entry: number, ask?: Partial<Ask>) =>
      page(entry, ask).sheet.actions!.map(({ label }) => label);
    expect(labels(3)).toEqual(['Drop', 'Throw', 'Put away']);
    expect(labels(7)).toEqual(['Drop', 'Make ready', 'Wield']);
    expect(labels(8)).toEqual(['Drop', 'Throw', 'Use']);
    // Something is ready already: Wield is what is left.
    expect(labels(7, { items: [DAGGER, { ...READY, id: 9 }, PISTOL] })).toEqual(['Drop', 'Wield']);
    // The game only lets the player look.
    expect(labels(7, { allowed: false })).toEqual([]);
    expect(events(page(7).answer(action('wield')))).toEqual([pickEvent(2)]);
  });

  it('throws and drops through the game’s own lists', () => {
    const page = open(inventory, { page: { entry: 8, screen: 'inventory' } });
    expect(steps(page.answer(action('throw')))).toEqual([
      { events: [ESCAPE], on: 'inventory' },
      { events: [cmdEvent('throw_item')], on: 'map' },
      { item: 8, on: 'inventory', kind: 'throw' },
    ]);
  });

  it('asks for a number between the game’s limits', () => {
    const shown = open({
      screen: 'number',
      title: 'Drop how many?',
      min: 1,
      max: 12,
      default: 12,
      value: '',
    });
    expect(shown.sheet.input).toMatchObject({
      label: 'From 1 to 12',
      value: '12',
      numeric: true,
      maxLength: 2,
    });
    expect(events(shown.answer({ type: 'text', text: '3' }))).toEqual([keyEvent('3'), keyEvent(SDLK.RETURN)]);
    expect(events(shown.answer(cancel))).toEqual([ESCAPE]);
  });
});

describe('questions and texts', () => {
  it('asks a yes-or-no question in the game’s words, without its keys', () => {
    const shown = open({
      screen: 'map',
      query: 'yes-no',
      special: 'u',
      log: [line('There is a trap here.'), line('Pick up a Pistol? [y/n]')],
    });
    expect(shown.sheet.title).toBe('Pick up a Pistol?');
    expect(shown.sheet.text).toEqual(['There is a trap here.']);
    expect(shown.sheet.actions!.map(({ label }) => label)).toEqual(['Unload', 'Yes']);
    expect(shown.sheet.cancel).toBe('No');
    expect(events(shown.answer(action('u')))).toEqual([keyEvent('u')]);
    expect(events(shown.answer(action('y')))).toEqual([keyEvent('y')]);
    expect(events(shown.answer(cancel))).toEqual([keyEvent('n')]);
  });

  it('keeps sentences apart that stand one under another, and paragraphs together', () => {
    const shown = open({
      screen: 'page',
      kind: 'character',
      title: 'Character description',
      text: [
        line('  Current shock level (including temporary sources) is 0%'),
        line('  Total shock received is 0%, derived from (rounded values):'),
        line(''),
        line('  +6 hit points, +10% chance to resist burning, poisoning and paralysis, less'),
        line('  likely to sprain when kicking'),
      ],
    });
    const texts = shown.sheet.text!.map((text) =>
      typeof text === 'string' ? text : text.map((run) => run.text).join(''),
    );
    expect(texts[1]).toBe('');
    expect(texts).toHaveLength(6);
  });

  it('shows the message history with its texts whole', () => {
    const shown = open({
      screen: 'page',
      kind: 'messages',
      title: 'Message history',
      text: [
        line('I stand at the end of a cobbled forest path, before me lies a shunned and'),
        line('decrepit old church building.'),
        line('A Rat is in my view.'),
      ],
    });
    expect(shown.sheet.text).toHaveLength(2);
  });

  it('shows a text with one way on', () => {
    const shown = open({
      screen: 'note',
      title: 'Paranoia!',
      text: [line('Is there'), line(''), line('someone?')],
    });
    expect(shown.sheet.text).toHaveLength(2);
    expect(shown.sheet.actions ?? []).toEqual([]);
    expect(shown.sheet.cancel).toBe('Continue');
    expect(events(shown.answer(cancel))).toEqual([ESCAPE]);
  });

  it('keeps the columns of the character, the summary and the manual', () => {
    for (const kind of ['character', 'summary', 'score', 'manual'])
      expect(open({ screen: 'page', kind, text: [line('  a  b')] }).sheet.preformatted).toBe(true);
    expect(open({ screen: 'page', kind: 'creature', text: [line('A Rat')] }).sheet.preformatted).toBe(false);
  });

  it('chooses from the game’s menus, and leaves them only where the game lets the player', () => {
    const menu = {
      screen: 'menu',
      title: 'A staircase',
      items: [
        { key: 'd', label: '(D)escend' },
        { key: 's', label: '(S)ave' },
      ],
    } as const;
    const shown = open({ ...menu, cancel: true });
    expect(shown.sheet.items!.map(({ label }) => label)).toEqual(['Descend', 'Save']);
    expect(events(shown.answer(item('1')))).toEqual([pickEvent(1)]);
    expect(shown.sheet.cancel).toBe('Cancel');
    expect(open({ ...menu, cancel: false }).sheet.cancel).toBeNull();
  });
});

describe('spells', () => {
  const spells = {
    screen: 'spells',
    allowed: true,
    y: 0,
    items: [
      { key: 'a', label: 'Darkbolt', cost: '1-2', shock: '4%', affordable: true, text: [line('A bolt.')] },
    ],
  } as const;

  it('casts with a tap, or tells about the spell first', () => {
    expect(events(open(spells).answer(item('0')))).toEqual([pickEvent(0)]);
    expect(open(spells, { reading: true }).answer(item('0'))).toEqual({
      page: { entry: 0, screen: 'spells' },
    });
    const page = open(spells, { page: { entry: 0, screen: 'spells' } });
    expect(events(page.answer(action('cast')))).toEqual([pickEvent(0)]);
  });

  it('only tells when the game does not let the player cast', () => {
    const shown = open({ ...spells, allowed: false });
    expect(shown.answer(item('0'))).toEqual({ page: { entry: 0, screen: 'spells' } });
    expect(shown.sheet.actions).toEqual([]);
  });
});

describe('the options', () => {
  const options = {
    screen: 'options',
    title: 'Video',
    y: 0,
    items: [
      { label: 'Use tile set', value: 'No' },
      { label: 'Fullscreen', value: 'No' },
      { label: 'Brightness', value: '----|------ 100%', text: [line('Change brightness of colors.')] },
      { label: 'Text mode wall symbol', value: 'Hash sign' },
    ],
  } as const;

  it('leaves out what does nothing in a browser, and keeps the places of the rest', () => {
    const { items } = open(options).sheet;
    expect(items!.map(({ id, label }) => [id, label])).toEqual([
      ['2', 'Brightness'],
      ['3', 'Text mode wall symbol'],
    ]);
    expect(events(open(options).answer(item('3')))).toEqual([pickEvent(3)]);
  });

  it('changes the brightness both ways, on a page that stays', () => {
    expect(open(options).answer(item('2'))).toEqual({ page: { entry: 2, screen: 'options' } });
    const page = open(options, { page: { entry: 2, screen: 'options' } });
    expect(page.sheet.text!.at(-1)).toEqual([{ text: '100%' }]);
    const less = page.answer(action('less'));
    expect(less).toMatchObject({ stay: true });
    expect(events(less)).toEqual([keyEvent(SDLK.DOWN), keyEvent(SDLK.DOWN), keyEvent(SDLK.LEFT)]);
  });
});

describe('a plan of several steps', () => {
  it('goes on only where it belongs', () => {
    const step = { item: 8, on: 'inventory', kind: 'throw' } as const;
    const list: Ask = { playing: true, screen: 'inventory', kind: 'throw', items: [POTION, DAGGER] };
    expect(stepEvents(step, list)).toEqual([pickEvent(0)]);
    expect(stepEvents(step, { ...list, items: [DAGGER] })).toBeNull();
    expect(stepEvents(step, { ...list, kind: 'drop' })).toBeNull();
    expect(stepEvents(step, { ...list, screen: 'map' })).toBeNull();
    // A question came in between: the player answers it.
    expect(
      stepEvents(
        { events: [[EVENT.cmd, 1, 0]], on: 'map' },
        { playing: true, screen: 'map', query: 'yes-no' },
      ),
    ).toBeNull();
  });
});
