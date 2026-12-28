import { describe, expect, it } from 'vitest';
import { EventType, Key } from '../adapter/constants.ts';
import { statusChips, withoutMore } from '../adapter/hud.ts';
import {
  answerSheet,
  confirmation,
  describeSavedGame,
  gameStats,
  gameToContinue,
  likelyItemCommand,
  question,
  readSavedGame,
  sheetFor,
  type BrogueScreen,
  type PackItem,
  type RunRecord,
} from '../adapter/screens.ts';

const pack: PackItem[] = [
  { key: 'a', name: 'Some food', type: 'food' },
  { key: 'b', name: 'A dagger <12>', type: 'weapon', used: 'in hand' },
  { key: 'c', name: '15 darts <10>', type: 'weapon', thrown: true },
  { key: 'd', name: 'Leather armor [3]<10>', type: 'armor', used: 'worn' },
  { key: 'e', name: 'A mauve potion', type: 'potion', magic: -1 },
  { key: 'f', name: 'A scroll of enchanting', type: 'scroll' },
];
const all = (items = pack): PackItem[] => items.map((item) => ({ ...item, suits: true }));
const keys = (result: ReturnType<typeof answerSheet>) =>
  result && 'events' in result
    ? result.events.map(([type, code]) => {
        expect(type).toBe(EventType.KEYSTROKE);
        return code === Key.ESCAPE
          ? 'Esc'
          : code === Key.RETURN
            ? 'Return'
            : code === Key.DELETE
              ? 'Delete'
              : String.fromCharCode(code);
      })
    : result;
const cancel = { type: 'cancel' } as const;
const item = (id: string) => ({ type: 'item', id }) as const;
const action = (id: string) => ({ type: 'action', id }) as const;

describe('pack and item dialogs', () => {
  it('lists the whole pack by class, what is in use first', () => {
    const sheet = sheetFor({ kind: 'inventory', serial: 3, room: 1, pack })!;
    expect(sheet).toMatchObject({ title: 'Pack', subtitle: 'Room for 1 more item', cancel: 'Close' });
    expect(sheet.items!.map((row) => [row.key, row.group])).toEqual([
      ['b', 'In use'],
      ['d', 'In use'],
      ['c', 'Weapons'],
      ['e', 'Potions'],
      ['f', 'Scrolls'],
      ['a', 'Food'],
    ]);
    expect(sheet.items!.find((row) => row.key === 'e')?.detail).toBe('bad magic');
    expect(keys(answerSheet({ kind: 'inventory', serial: 3, room: 1, pack }, null, item('e')))).toEqual([
      'e',
    ]);
  });

  const asks = (prompt: string, items: PackItem[] = all(), actions = true): BrogueScreen => ({
    kind: 'inventory',
    serial: 4,
    prompt,
    actions,
    room: 20,
    pack: items,
  });

  it('offers only what suits the question, and to throw, what is made for it first', () => {
    const sheet = sheetFor(asks('Throw what? (a-z, shift for more info; or <esc> to cancel)'))!;
    expect(sheet.title).toBe('Throw what?');
    expect(sheet.items!.map((row) => row.key)).toEqual(['c', 'e', 'f', 'a', 'b', 'd']);
    expect(sheet.items![0]!.group).toBe('For throwing');
    const eat = asks('Eat what?', [{ ...pack[0]!, suits: true }, pack[1]!]);
    expect(sheetFor(eat)!.items!.map((row) => row.key)).toEqual(['a']);
    expect(sheetFor(asks('Read what?', pack))).toMatchObject({
      text: ['Nothing in your pack is right for this.'],
      cancel: 'Cancel',
    });
  });

  it('gives no way back where a scroll already read insists on an item', () => {
    expect(sheetFor(asks('Enchant what?', all(), false))!.cancel).toBeNull();
    expect(sheetFor(asks('Drop what?'))!.cancel).toBe('Cancel');
  });

  it('looks at an item (Shift and its letter) without answering the question', () => {
    const screen = asks('Drop what?');
    const view = answerSheet(screen, null, action('details'));
    expect(view).toEqual({ view: { serial: 4, details: true } });
    const details = { serial: 4, details: true };
    expect(sheetFor(screen, details)).toMatchObject({ title: 'Look at what?', cancel: 'Back' });
    expect(answerSheet(screen, details, item('b'))).toEqual({
      events: [[EventType.KEYSTROKE, 'b'.charCodeAt(0), 0, 0, 1]],
    });
    expect(answerSheet(screen, details, cancel)).toEqual({ view: { serial: 4 } });
    // Another question forgets it.
    expect(sheetFor({ ...screen, serial: 5 } as BrogueScreen, details)!.title).toBe('Drop what?');
  });

  it('shows an item with the actions Brogue offers, the likely one first', () => {
    const button = (char: string) => ({ key: char.charCodeAt(0), x: 0, y: 0, text: char });
    const screen: BrogueScreen = {
      kind: 'item',
      serial: 6,
      ...pack[2]!,
      text: '15 darts <10> (c)\nThese spikes are made to be thrown.\n',
      buttons: ['e', 't', 'd', 'R'].map(button),
    };
    const sheet = sheetFor(screen)!;
    expect(sheet).toMatchObject({ title: '15 darts <10>', text: ['These spikes are made to be thrown.'] });
    expect(sheet.actions!.map(({ id, primary }) => [id, primary ?? false])).toEqual([
      ['throw', true],
      ['equip', false],
      ['drop', false],
      ['relabel', false],
    ]);
    expect(keys(answerSheet(screen, null, action('throw')))).toEqual(['t']);
    expect(keys(answerSheet(screen, null, cancel))).toEqual(['Esc']);
  });

  it('suggests throwing only what is made for it or known to be harmful', () => {
    const offered = ['apply', 'equip', 'unequip', 'drop', 'throw'];
    expect(likelyItemCommand({ type: 'potion' }, offered)).toBe('apply');
    expect(likelyItemCommand({ type: 'potion', magic: -1 }, offered)).toBe('throw');
    expect(likelyItemCommand({ type: 'weapon' }, ['equip', 'throw'])).toBe('equip');
    expect(likelyItemCommand({ type: 'gem' }, ['drop', 'throw'])).toBe('throw');
  });

  it('gives an item another letter', () => {
    const screen: BrogueScreen = { kind: 'letter', serial: 7, of: 'c', pack };
    const sheet = sheetFor(screen)!;
    expect(sheet.subtitle).toBe('15 darts <10>');
    expect(sheet.items).toHaveLength(26);
    expect(sheet.items![2]).toMatchObject({ current: true });
    expect(sheet.items![25]).toMatchObject({ key: 'z', label: 'Free' });
    expect(keys(answerSheet(screen, null, item('z')))).toEqual(['z']);
  });
});

describe('questions', () => {
  it('names what the answers do, and highlights the safe one', () => {
    const fire: BrogueScreen = { kind: 'confirm', serial: 1, text: 'Venture into flame?' };
    expect(sheetFor(fire)).toMatchObject({
      title: 'Venture into flame?',
      actions: [{ id: 'yes', label: 'Into the fire', destructive: true }],
      cancel: 'Stay',
    });
    expect(
      sheetFor({ ...fire, text: 'Save this game and exit?' } as BrogueScreen)!.actions![0],
    ).toMatchObject({
      label: 'Save',
      primary: true,
    });
    expect(keys(answerSheet(fire, null, action('yes')))).toEqual(['y']);
    expect(keys(answerSheet(fire, null, cancel))).toEqual(['Esc']);
  });

  it('treats a question it does not know as dangerous', () => {
    expect(confirmation('Really do it?')).toEqual({ yes: 'Yes', no: 'No', danger: true });
  });

  it("drops the keys from Brogue's prompts", () => {
    expect(question('Throw what? (a-z, shift for more info; or <esc> to cancel)')).toBe('Throw what?');
    expect(question('Drop what?')).toBe('Drop what?');
  });

  it('replaces the text Brogue suggests by what was typed, in its alphabet and length', () => {
    const screen: BrogueScreen = {
      kind: 'text',
      serial: 2,
      prompt: 'Save game as (<esc> to cancel): ',
      value: 'ab',
      suffix: '.broguesave',
      max: 4,
    };
    expect(sheetFor(screen)).toMatchObject({
      title: 'Name this save',
      input: { label: 'Name', value: 'ab', maxLength: 4, submit: 'Save' },
      size: 'question',
    });
    expect(keys(answerSheet(screen, null, { type: 'text', text: 'Bé old one' }))).toEqual([
      'Delete',
      'Delete',
      'B',
      ' ',
      'o',
      'l',
      'Return',
    ]);
    const naming = (prompt: string) => sheetFor({ ...screen, prompt } as BrogueScreen)!.title;
    expect(naming('inscribe: a mauve potion "')).toBe('Inscribe a mauve potion');
    expect(naming('call them: "')).toBe('What do you call them?');
    expect(naming('Generate dungeon with seed number:')).toBe('New seeded game');
  });

  it("offers a menu's buttons by key, or by a click where one has none", () => {
    const screen: BrogueScreen = {
      kind: 'choice',
      serial: 3,
      text: 'Rapid Brogue\nDie faster, more often.\nBrogue\nThe standard game.',
      buttons: [
        { key: 'r'.charCodeAt(0), x: 10, y: 4, text: '  Rapid Brogue ' },
        { key: 0, x: 10, y: 6, text: 'Brogue' },
      ],
    };
    expect(sheetFor(screen)).toMatchObject({
      title: 'Variant',
      items: [
        { key: 'r', label: 'Rapid Brogue', detail: 'Die faster, more often.' },
        { label: 'Brogue', detail: 'The standard game.' },
      ],
    });
    expect(keys(answerSheet(screen, null, item('0')))).toEqual(['r']);
    expect(answerSheet(screen, null, item('1'))).toMatchObject({
      events: [
        [EventType.MOUSE_ENTERED_CELL, 11, 6, 0, 0],
        [EventType.MOUSE_DOWN, 11, 6, 0, 0],
        [EventType.MOUSE_UP, 11, 6, 0, 0],
      ],
    });
  });

  it('plays the map, targeting and --MORE-- on the map', () => {
    expect(sheetFor({ kind: 'map' })).toBeNull();
    expect(sheetFor({ kind: 'target' })).toBeNull();
    expect(sheetFor({ kind: 'more', serial: 1 })).toBeNull();
  });
});

/** A save's header as Recordings.c writeHeaderInfo writes it. */
function header(version: string, { mode = 0, seed = 7n, turns = 0, deepest = 1 } = {}): Uint8Array {
  const bytes = new Uint8Array(36);
  bytes.set(new TextEncoder().encode(version));
  bytes[15] = mode;
  const view = new DataView(bytes.buffer);
  view.setBigUint64(16, seed);
  view.setUint32(24, turns);
  view.setUint32(28, deepest);
  return bytes;
}

describe('saved games', () => {
  const at = Date.parse('2026-01-02T10:00:00Z');
  const last = readSavedGame('LastGame.broguesave', header('RB 1.8.0', { turns: 1204, deepest: 3 }), at);

  it('reads the variant, mode, seed, turns and depth from a save', () => {
    expect(last).toMatchObject({
      inProgress: true,
      variant: 'Rapid Brogue',
      seed: '7',
      turns: 1204,
      deepest: 3,
    });
    expect(describeSavedGame(last)).toMatch(/^Depth 3 · 1,204 turns · Rapid Brogue · Jan /);
    const easy = readSavedGame('My game.broguesave', header('CE 1.16.0', { mode: 2, turns: 1 }), at);
    expect(easy).toMatchObject({ inProgress: false, variant: 'Brogue', name: 'My game' });
    expect(describeSavedGame(easy)).toMatch(/^Depth 1 · 1 turn · Easy · /);
    // A file cut short still lists.
    expect(describeSavedGame(readSavedGame('x.broguesave', new Uint8Array(3), at))).toMatch(/^Jan /);
  });

  it('continues the newest game that was played', () => {
    const older = readSavedGame('Old.broguesave', header('CE 1.16.0', { turns: 50 }), at - 1000);
    const empty = readSavedGame('LastGame (2).broguesave', header('CE 1.16.0'), at + 1000);
    // Brogue's own name for the next game while there is a LastGame (Recordings.c getAvailableFilePath).
    expect(empty.inProgress).toBe(true);
    const recording = readSavedGame('R.broguerec', header('CE 1.16.0', { turns: 9 }), at + 2000);
    expect(gameToContinue([older, empty, recording, last])?.path).toBe('LastGame.broguesave');
    expect(gameToContinue([empty, recording])).toBeNull();
  });

  it('says which saves an earlier version made, and does not offer to continue them', () => {
    const old = readSavedGame('LastGame.broguesave', header('CE 1.15.1', { turns: 900 }), at + 5000);
    expect(old).toMatchObject({ version: '1.15.1', opens: false });
    expect(describeSavedGame(old)).toMatch(/ · made with 1\.15\.1, which this version can't open$/);
    expect(gameToContinue([old, last])).toBe(last);
    expect(gameToContinue([old])).toBeNull();
    expect(readSavedGame('B.broguesave', header('BB 1.3.0', { turns: 5 }), at).opens).toBe(true);
    expect(readSavedGame('R.broguesave', header('RB 1.7.1', { turns: 5 }), at).opens).toBe(false);
  });

  it('lists them newest first and hands the chosen file to Brogue', () => {
    const screen: BrogueScreen = {
      kind: 'files',
      serial: 1,
      prompt: 'Load saved game:',
      suffix: '.broguesave',
    };
    const older = readSavedGame('Old.broguesave', header('CE 1.16.0', { turns: 50 }), at - 1000);
    const sheet = sheetFor(screen, null, [older, last])!;
    expect(sheet.title).toBe('Saved games');
    expect(sheet.items!.map((row) => row.label)).toEqual(['Game in progress', 'Old']);
    expect(answerSheet(screen, null, item('Old.broguesave'))).toMatchObject({ file: 'Old.broguesave' });
    expect(answerSheet(screen, null, cancel)).not.toHaveProperty('file');
  });
});

describe('pages', () => {
  it('runs a command chosen on the help page after closing it', () => {
    const help: BrogueScreen = { kind: 'help', serial: 1 };
    const rows = sheetFor(help)!.items!;
    expect(rows.map((row) => row.id)).toContain('search');
    expect(rows.map((row) => row.id)).not.toContain('use-key');
    expect(answerSheet(help, null, item('search'))).toMatchObject({ command: 'search' });
    expect(answerSheet(help, null, cancel)).not.toHaveProperty('command');
  });

  it('counts games as Brogue does, all time and since the last reset', () => {
    const runs: RunRecord[] = [
      ['Died', 100, 100, 0, 900, 2],
      ['Escaped', 9000, 9000, 0, 20000, 26],
      ['', 0, 0, 0, 0, 0],
      ['Mastered', 50000, 20000, 4, 30000, 40],
      ['Quit', 10, 10, 0, 100, 1],
    ];
    const row = (label: string) =>
      gameStats(runs)
        .find((line) => line.startsWith(label))!
        .slice(label.length)
        .trim()
        .split(/\s+/);
    expect(row('Games played')).toEqual(['4', '2']);
    expect(row('Won')).toEqual(['2', '1']);
    expect(row('Win rate')).toEqual(['50.0%', '50.0%']);
    expect(row('Deepest level')).toEqual(['40', '40']);
    expect(row('Shortest win')).toEqual(['20000', '30000']);
    expect(row('Win streak')).toEqual(['2', '1']);
    const stats = (list: RunRecord[]) => sheetFor({ kind: 'stats', serial: 1, runs: list })!;
    expect(stats(runs).actions).toHaveLength(1);
    // Nothing since the last reset: Brogue offers no reset either.
    expect(stats(runs.slice(0, 3)).actions).toBeUndefined();
  });

  it('tells how the game ended and lets the pack be looked at', () => {
    const death: BrogueScreen = {
      kind: 'death',
      serial: 1,
      killer: 'ogre',
      depth: 7,
      deepest: 8,
      turns: 5321,
      gold: 1234,
      feats: [
        { state: 'achieved', name: 'Pacifist', text: 'Killed nothing.' },
        { state: 'failed', name: 'Archivist', text: 'Read nothing.' },
      ],
    };
    expect(sheetFor(death)).toMatchObject({
      subtitle: 'Killed by an ogre on depth 7',
      text: ['1,234 gold · 5,321 turns · deepest: 8', 'Pacifist: Killed nothing.'],
      cancel: 'Continue',
    });
    expect(keys(answerSheet(death, null, action('pack')))).toEqual(['i']);
    expect(keys(answerSheet(death, null, cancel))).toEqual([' ']);
    const starved = { ...death, killer: 'Starved to death', phrase: true } as BrogueScreen;
    expect(sheetFor(starved)!.subtitle).toBe('Starved to death on depth 7');
  });

  it('shows a victory page by page', () => {
    const victory = (page: number, rest = {}): BrogueScreen =>
      ({ kind: 'victory', serial: page, page, ...rest }) as BrogueScreen;
    expect(sheetFor(victory(1))!.title).toBe('You have escaped!');
    expect(sheetFor(victory(1, { super: true }))!.title).toMatch(/transcended/);
    const treasures = sheetFor(
      victory(3, { gold: 5000, total: 35000, items: [{ ...pack[0]!, title: 'The Amulet', value: 30000 }] }),
    )!;
    expect(treasures).toMatchObject({
      subtitle: 'Worth 35,000 in all',
      items: [
        { label: 'Gold', detail: '5,000' },
        { label: 'The Amulet', detail: '30,000' },
      ],
    });
    expect(sheetFor(victory(4, { feats: [] }))).toMatchObject({ text: ['None this time.'] });
    expect(keys(answerSheet(victory(3), null, cancel))).toEqual([' ']);
  });
});

describe('status band', () => {
  it('shows hunger and every effect, counting down those whose end matters', () => {
    const effect = (name: string, left: number) => ({ id: 1, name, left, max: 20 });
    expect(statusChips(1800, [])).toEqual([]);
    expect(statusChips(100, [effect('Poisoned', 5), effect('Levitating', 12)])).toEqual([
      { label: 'Weak', bad: true },
      { label: 'Poisoned', bad: true },
      { label: 'Levitating 12', bad: false },
    ]);
  });

  it('leaves --MORE-- to the Continue button', () => {
    const run = (text: string, color = 'white') => ({ text, color });
    expect(withoutMore([run('You feel weak'), run(' with hunger.   --MO'), run('RE--')])).toEqual([
      run('You feel weak'),
      run(' with hunger.'),
    ]);
    expect(withoutMore([run('You see an orc.')])).toEqual([run('You see an orc.')]);
  });
});
