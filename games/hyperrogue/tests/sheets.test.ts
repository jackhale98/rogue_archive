// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
  KEY,
  answerTo,
  newUi,
  readMenu,
  sheetFor,
  sheetKey,
  type EngineScreen,
  type ScreenLine,
  type SheetState,
} from '../adapter/sheets.ts';

const PLAYING: SheetState = {
  canMove: true,
  casual: false,
  saves: 0,
  tour: false,
  tourSlide: 0,
  tourLast: false,
};

const title = (body: string): ScreenLine => ({ t: 'title', body });
const info = (body: string): ScreenLine => ({ t: 'info', body });
const pause: ScreenLine = { t: 'break' };
const item = (body: string, key: number, extra: Partial<ScreenLine> = {}): ScreenLine => ({
  t: 'item',
  body,
  key,
  ...(key < 128 && key > 32 ? { name: String.fromCharCode(key) } : {}),
  ...extra,
});
const code = (char: string) => char.charCodeAt(0);
const menu = (items: ScreenLine[], extra: Partial<EngineScreen> = {}): EngineScreen => ({
  kind: 'dialog',
  depth: 2,
  exit: 1,
  items,
  ...extra,
});
const sheet = (screen: EngineScreen, state: Partial<SheetState> = {}, ui = newUi(screen)) =>
  sheetFor(screen, { ...PLAYING, ...state }, ui)!;

const QUEST = menu(
  [
    title('Quest status'),
    info('Your score: 12'),
    info('Enemies killed: 3'),
    pause,
    item('continue', KEY.ESCAPE),
    item('world overview', code('o')),
    item('message log', code('l')),
    item('help', KEY.F1),
    item('restart', KEY.F5, { name: 'F5' }),
    item('quit', KEY.F10, { name: 'F10' }),
  ],
  { kind: 'quest' },
);

describe("HyperRogue's menus as sheets", () => {
  it('lists the choices, with what comes before them as text and the way back as the close button', () => {
    const quest = sheet(QUEST);
    expect(quest.title).toBe('Quest status');
    expect(quest.text).toEqual(['Your score: 12', 'Enemies killed: 3']);
    expect(quest.items?.map((row) => row.label)).toEqual([
      'World overview',
      'Message log',
      'Restart',
      'Quit',
    ]);
    expect(quest.items?.[0]).toMatchObject({ key: 'o' });
    expect(quest.cancel).toBe('Continue');
    expect(quest.actions?.map((action) => action.label)).toEqual(['Help']);
  });

  it('sends the line that was chosen, and Escape to go back', () => {
    const ui = newUi();
    const row = sheet(QUEST).items!.find((candidate) => candidate.label === 'Restart')!;
    expect(answerTo(QUEST, ui, { type: 'item', id: row.id })).toEqual([
      { type: 'choose', index: 8, key: KEY.F5 },
    ]);
    expect(answerTo(QUEST, ui, { type: 'cancel' })).toEqual([
      { type: 'key', sym: KEY.ESCAPE, uni: KEY.ESCAPE },
    ]);
    expect(answerTo(QUEST, ui, { type: 'item', id: 'nonsense' })).toEqual([]);
  });

  it('leads with going on once caught: the checkpoint in casual mode, else a new game', () => {
    const over = menu(
      [
        ...QUEST.items!.map((line) => (line.t === 'title' ? title('GAME OVER') : line)),
        item('load (40 turns passed)', KEY.F9),
      ],
      { kind: 'quest' },
    );
    const caught = sheet(over, { canMove: false });
    expect(caught.title).toBe('Game over');
    expect(caught.actions?.[0]).toMatchObject({ label: 'New game', primary: true });
    expect(caught.items?.map((row) => row.label)).not.toContain('Restart');
    expect(caught.cancel).toBe('Look at the map');
    const casual = sheet(over, { canMove: false, casual: true, saves: 1 });
    expect(casual.actions?.find((action) => action.primary)?.label).toBe('Load checkpoint');
    expect(casual.actions?.map((action) => action.label)).toContain('New game');
  });

  it('keeps headings with their choices, and describes a big choice with the lines under it', () => {
    const start = menu([
      info('Welcome to HyperRogue!'),
      pause,
      { t: 'big', body: 'HyperRogue classic', key: code('c') },
      info('explore the world, collect treasures'),
      info('do not get checkmated'),
      pause,
      { t: 'title', body: 'highlights' },
      item('Temple of Cthulhu', code('t')),
      pause,
      item('the rest', code('r'), { value: 'ON' }),
    ]);
    const { items, text } = sheet(start);
    // No title of its own: its first line serves.
    expect(sheet(start).title).toBe('Welcome to HyperRogue!');
    expect(text).toBeUndefined();
    expect(items?.[0]?.detail).toEqual([
      { text: 'explore the world, collect treasures' },
      { text: ' · do not get checkmated' },
    ]);
    expect(items?.[1]?.group).toBe('Highlights');
    expect(items?.[2]).toMatchObject({ label: 'The rest', detail: [{ text: 'On' }] });
    expect(items?.[2]?.group).toBeUndefined();
  });

  it('shows colours as swatches, and lines without a key as text', () => {
    const colours = menu([
      title('colors'),
      item('background', code('b'), { t: 'color', swatch: '#102030' }),
      { t: 'item', body: 'matching items', value: '3' },
    ]);
    const { items, text } = sheet(colours);
    expect(items?.[0]?.detail).toEqual([{ text: '■ ', color: '#102030' }, { text: '#102030' }]);
    expect(text).toEqual(['Matching items: 3']);
  });

  it('asks yes or no as a question, and warns when the game would end', () => {
    const ask = (text: string) =>
      menu([title('WARNING'), { t: 'help', body: text }, item('YES', code('y')), item('NO', code('n'))]);
    const step = sheet(ask('Are you sure you want to step there?'));
    expect(step).toMatchObject({ title: 'Warning', size: 'question', cancel: 'No' });
    expect(step.actions).toMatchObject([{ label: 'Yes', primary: true }]);
    const end = ask('This will end your current game and start a new one. Are you sure?');
    expect(sheet(end).actions).toMatchObject([{ label: 'Yes', destructive: true }]);
    expect(answerTo(end, newUi(), { type: 'cancel' })).toEqual([
      { type: 'choose', index: 3, key: code('n') },
    ]);
  });

  it('does not take a menu that has y and n among its keys for a question', () => {
    const modes = menu([
      title('special modes'),
      item('Yendor Challenge', code('y')),
      item('custom mode manager', code('n')),
      item('casual mode', code('C')),
      item('go back', KEY.ESCAPE),
    ]);
    expect(sheet(modes).items).toHaveLength(3);
    const off = menu([title('special modes'), item("shoot'em up mode", code('s'), { value: 'OFF', off: 1 })]);
    expect(sheet(off).items?.[0]?.disabled).toBe('Not in the web version');
    expect(answerTo(modes, newUi(), { type: 'cancel' })).toEqual([
      { type: 'key', sym: KEY.ESCAPE, uni: KEY.ESCAPE },
    ]);
  });

  it('offers no way out where the game insists', () => {
    expect(sheet(menu([title('choose'), item('this', code('a'))], { exit: 0 })).cancel).toBeNull();
  });

  it('changes a number step by step, and types it on a card of its own', () => {
    const number = menu(
      [
        title('animation speed'),
        info('0.5'),
        { t: 'other', key: 500 },
        { t: 'help', body: 'You can scroll with arrow keys -- Ctrl to fine-tune' },
        pause,
        item('go back', KEY.RETURN, { name: 'Enter' }),
        item('default value', KEY.HOME, { name: 'Home', value: '1' }),
        item('onscreen keyboard', code('O'), { value: 'OFF' }),
        item('help', KEY.F1),
        { t: 'help', body: 'How fast things move.' },
      ],
      { number: { whole: 0, now: '0.5', min: '0', max: '5', default: '1' } },
    );
    const ui = newUi(number);
    const steps = sheet(number);
    expect(steps).toMatchObject({
      title: 'Animation speed',
      subtitle: 'Now 0.5 · from 0 to 5',
      text: ['How fast things move.'],
      items: [],
      cancel: 'Done',
      size: 'question',
    });
    expect(steps.actions?.map((action) => action.label)).toEqual([
      'Less',
      'More',
      'Default (1)',
      'Type a value…',
      'Formulas',
    ]);
    expect(answerTo(number, ui, { type: 'action', id: 'more' })).toEqual([
      { type: 'key', sym: KEY.RIGHT, uni: 0 },
    ]);
    const [typing] = answerTo(number, ui, { type: 'action', id: 'type' });
    expect(typing).toEqual({ type: 'ui', ui: { typing: true } });
    const card = sheet(number, {}, { ...ui, typing: true });
    expect(card.input).toMatchObject({ value: '0.5', suggestions: ['0', '1', '5'], submit: 'Set' });
    expect(answerTo(number, { ...ui, typing: true }, { type: 'text', text: '2*2' })).toEqual([
      { type: 'text', text: '2*2' },
      { type: 'ui', ui: { typing: false } },
    ]);
    // Going back from the card shows the number again; the game sees nothing.
    expect(answerTo(number, { ...ui, typing: true }, { type: 'cancel' })).toEqual([
      { type: 'ui', ui: { typing: false } },
    ]);
    expect(sheetKey(number, ui, 'x')).not.toBe(sheetKey(number, { ...ui, typing: true }, 'x'));
  });

  it('types a text, and ends it with Enter', () => {
    const text = menu([title('player name'), info('Ann°'), item('go back', KEY.RETURN)], { text: 'Ann' });
    expect(sheet(text)).toMatchObject({ input: { value: 'Ann' }, text: [], items: [] });
    expect(answerTo(text, newUi(text), { type: 'text', text: 'Bob' })).toEqual([
      { type: 'text', text: 'Bob' },
      { type: 'key', sym: KEY.RETURN, uni: KEY.RETURN },
    ]);
  });

  it('searches the long lists, at once where searching is the point', () => {
    const list = menu([title('choose land'), item('Icy Land', 10000)], { filter: '' });
    expect(sheet(list).actions?.map((action) => action.label)).toEqual(['Search…']);
    expect(sheet({ ...list, filter: 'ICY' })).toMatchObject({ subtitle: 'Only with "ICY"' });
    const find = menu([title('find a setting'), item('speed', 10000)], { filter: '' });
    expect(newUi(find).typing).toBe(true);
    expect(sheet(find).input?.submit).toBe('Search');
  });

  it('keeps the previous slide apart from going back, and teleports away when caught in the tour', () => {
    const tour = menu(
      [
        title('guided tour'),
        item('teleport away', code('4')),
        item('previous slide', KEY.BACKSPACE, { name: 'Backspace' }),
        item('continue', KEY.ESCAPE),
      ],
      { kind: 'quest' },
    );
    const asked = sheet(tour, { tour: true });
    expect(asked.items?.map((row) => row.label)).toEqual(['Teleport away', 'Previous slide']);
    expect(asked.cancel).toBe('Continue');
    expect(sheet(tour, { tour: true, canMove: false }).actions).toMatchObject([
      { label: 'Teleport away', primary: true },
    ]);
  });

  it('reads help as paragraphs, and plays or moves on in the guided tour', () => {
    const help = menu([title('Rug'), { t: 'help', body: '\nOne.\n\n\nTwo.\n' }, item('show', code('s'))], {
      kind: 'help',
    });
    expect(readMenu(help).text).toEqual(['One.', '', 'Two.']);
    expect(sheet(help)).toMatchObject({ cancel: 'Close' });
    const slide = sheet({ ...help, slide: 1 }, { tour: true, tourSlide: 2 });
    expect(slide.cancel).toBe('Play');
    expect(slide.actions?.map((action) => action.id)).toEqual(['previous', 'next']);
    expect(sheet({ ...help, slide: 1 }, { tour: true }).actions?.map((action) => action.id)).toEqual([
      'next',
    ]);
    expect(answerTo(help, newUi(), { type: 'action', id: 'next' })).toEqual([
      { type: 'key', sym: KEY.PAGEDOWN, uni: 0 },
    ]);
  });
});

describe('the screens HyperRogue draws itself', () => {
  const overview: EngineScreen = {
    kind: 'overview',
    depth: 2,
    exit: 1,
    kills: 5,
    killTypes: 2,
    treasure: 14,
    hell: 1,
    hellOf: 9,
    filter: '',
    lands: [
      { id: 1003, name: 'Desert', color: '#c0c000', open: 0, here: 0, treasure: 'Spice', have: 0, best: 0 },
      {
        id: 1002,
        name: 'Icy Land',
        color: '#8080ff',
        open: 1,
        here: 1,
        treasure: 'Ice Diamond',
        treasureId: 2001,
        orbId: 2008,
        have: 14,
        best: 20,
        level: 14,
        orb: 'Orb of Flash',
        orbs: 2,
      },
    ],
  };

  it('lists the lands, those that are open first', () => {
    const lands = sheet(overview);
    expect(lands.subtitle).toBe('Treasure 14 · 5 kills (2 kinds) · Lands for Hell 1/9');
    expect(lands.items?.map((row) => row.group)).toEqual(['Lands', 'Not open yet']);
    expect(lands.items?.[0]).toMatchObject({
      current: true,
      detail: [
        { text: '14 Ice Diamond', color: '#00d500' },
        { text: ' (best 20)' },
        { text: ' · Orb of Flash (2)' },
      ],
    });
    // A land's code is a character to the game, never a key (F1 is 1082).
    expect(answerTo(overview, newUi(), { type: 'item', id: 'code:1082' })).toEqual([
      { type: 'key', sym: 0, uni: 1082 },
    ]);
    expect(lands.actions?.map((action) => action.label)).toEqual(['Search…']);
  });

  it("reaches the treasure's and the orb's help from the land's", () => {
    const [act, chosen] = answerTo(overview, newUi(), { type: 'item', id: 'code:1002' });
    expect(act).toEqual({ type: 'key', sym: 0, uni: 1002 });
    const ui = { ...newUi(), ...(chosen as { ui: object }).ui };
    const help = menu([title('Icy Land'), { t: 'help', body: 'Cold.' }, item('Yeti', code('a'))], {
      kind: 'help',
    });
    const about = sheet(help, {}, ui).actions!;
    expect(about.map((action) => action.label)).toEqual(['Ice Diamond', 'Orb of Flash']);
    expect(answerTo(help, ui, { type: 'action', id: about[1]!.id }).slice(0, 2)).toEqual([
      { type: 'key', sym: KEY.ESCAPE, uni: KEY.ESCAPE },
      { type: 'key', sym: 0, uni: 2008 },
    ]);
  });

  it('sorts the scores here', () => {
    const score = (treasure: number, turns: number, extra = {}) => ({
      now: 0,
      version: '13.1s',
      treasure,
      kills: 1,
      turns,
      seconds: 60,
      time: '1:00',
      ended: turns,
      date: 'today',
      where: ' in the Icy Land',
      mode: 'hyp',
      ...extra,
    });
    const scores: EngineScreen = {
      kind: 'scores',
      depth: 2,
      total: 3,
      scores: [score(5, 10), score(9, 5), score(1, 1, { now: 1, date: '' })],
    };
    const order = (by: 'closest' | 'treasure' | 'latest') =>
      sheet(scores, {}, { typing: false, scores: by }).items?.map(
        (row) => (row.label as string).split(' ')[0],
      );
    expect(order('closest')).toEqual(['5', '9', '1']);
    expect(order('treasure')).toEqual(['9', '5', '1']);
    expect(order('latest')).toEqual(['1', '5', '9']);
    const shown = sheet(scores);
    expect(shown.select).toBe('none');
    expect(shown.items?.[0]?.detail).toBe('In the Icy Land · 10 turns, 1:00 · today · hyp');
    expect(answerTo(scores, newUi(), { type: 'action', id: shown.actions![0]!.id })).toEqual([
      { type: 'ui', ui: { scores: 'treasure' } },
    ]);
  });

  it('uses, mirrors and explains the orbs of Orb Strategy mode', () => {
    const orbs: EngineScreen = {
      kind: 'orbs',
      depth: 2,
      exit: 1,
      explaining: 0,
      mirroring: 0,
      orbs: [
        {
          id: 102,
          name: 'Orb of Flash',
          key: 'f',
          color: '#ff0000',
          left: 2,
          info: 'Number of uses left: 2',
        },
        { id: 108, name: 'Orb of Life', key: 'l', color: '#00ff00', left: 0, info: 'Number of uses left: 0' },
      ],
    };
    const using = sheet(orbs);
    expect(using.title).toBe('Use an orb');
    expect(using.items?.map((row) => row.disabled)).toEqual([undefined, 'None left']);
    expect(answerTo(orbs, newUi(), { type: 'item', id: 'code:102' })).toEqual([
      { type: 'key', sym: 102, uni: 102 },
    ]);
    expect(sheet({ ...orbs, explaining: 1 }).items?.[1]?.disabled).toBeUndefined();
    expect(sheet({ ...orbs, mirroring: 1 })).toMatchObject({ title: 'Mirror which orb?', cancel: 'Cancel' });
  });

  it('leaves the map and what the game must draw alone', () => {
    for (const kind of ['map', 'drawn', 'log', 'pending'] as const)
      expect(sheetFor({ kind, depth: 1 }, PLAYING, newUi())).toBeNull();
  });
});
