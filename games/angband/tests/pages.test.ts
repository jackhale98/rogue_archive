// SPDX-License-Identifier: GPL-2.0-only
import { describe, expect, it } from 'vitest';
import type { GameSheet } from '@rogue-archive/game-api';
import { trimRuns } from '@rogue-archive/term-view';
import { answerEvents, askSheet, savedSheet, type Ask, type AskScreen } from '../adapter/ask.ts';
import { KC, keyEvent } from '../adapter/input.ts';

// Pages as Angband 4.2.6 draws them (ui-player.c, ui-death.c).
const CHARACTER = String.raw`
 Name   Helper       Age             47          Self  RB  CB  EB   Best
 Race   Dwarf        Height        3'3"   STR:     17  +2  -1  +0     18
 Class  Priest       Weight    11st 1lb   INT:     10  -3  -3  +0      4
 Title  Believer     Turns used:          WIS:     16  +2  +3  +0  18/30
 HP     14/14        Game             1   DEX:     10  -2  -1  +0      7
 SP     2/2          Standard         0   CON:     16  +2  +1  +0  18/10
                     Resting          0

 Level                  1    Armor        [0,+0]    Saving Throw     45%
 Cur Exp                0                           Stealth          Bad
 Max Exp                0    Melee        2d4,+4    Disarm - phys.   28%
 Adv Exp               12    To-hit        20,+2    Disarm - magic   28%
                             Blows      1.0/turn    Magic Devices     40
 Gold                  82                           Searching        13%
 Burden           24.5 lb    Shoot to-dam     +0    Infravision    50 ft
 Overweight      -95.4 lb    To-hit        12,+0    Speed         Normal
 Max Depth           Town    Shots      0.0/turn

 You are the only child of a Dwarven Miner.  You are a credit to the
 family.  You have dark brown eyes, straight black hair, a one foot
 beard, and a dark complexion.

  ['c' to change name, 'f' to file, 'h' to change mode, or ESC]`;
const ABILITIES = String.raw`
 Name   Helper            abcdefgimnop@          Self  RB  CB  EB   Best
 Race   Dwarf             .    .      .   STR:     17  +2  -1  +0     18
 Class  Priest            .    .      .   INT:     10  -3  -3  +0      4
 Title  Believer          .    .      .   WIS:     16  +2  +3  +0  18/30
 HP     14/14             .    .      .   DEX:     10  -2  -1  +0      7
 SP     2/2               .    .      .   CON:     16  +2  +1  +0  18/10
      \    ~              \    ~              \    ~              \    ~
      abcdefgimnop@       abcdefgimnop@       abcdefgimnop@       abcdefgimnop@
 Acid:............. pFear:............. ImpHP:............. Stea.:.............
 Elec:............. pBlnd:............+ ImpSP:............. Sear.:.............
 Fire:............. pConf:.............  Fear:............. Infra:............+
 Cold:............. pStun:............. Aggrv:............. Tunn.:............+
 Pois:............. HLife:............. NoTel:............. Speed:.............
Light:............. Regen:............. DrExp:............. Blows:.............
 Dark:.............   ESP:............. Stick:............. Shots:.............
Sound:............. S.Inv:............. Fragl:............. Might:.............
Shard:............. FrAct:.............                     Light:.............
Nexus:............. Feath:.............                     D.Red:.............
Nethr:............. S.Dig:.............                     Moves:.............
Chaos:............. TrpIm:.............
Disen:............. Bless:.............

  ['c' to change name, 'f' to file, 'h' to change mode, or ESC]`;
const USING = String.raw`You are using: -more-
                          a) Wielding      a Mace (2d4) (+0,+0)         12.0 lb
                             Shooting      (nothing)
                             On right hand (nothing)
                             On left hand  (nothing)
                             Around neck   (nothing)
                          f) Light source  a Wooden Torch (5000 turns)   2.2 lb
                             On body       (nothing)
                             On back       (nothing)
                             On arm        (nothing)
                             On head       (nothing)
                             On hands      (nothing)
                             On feet       (nothing)`;

/** Where the first page has values: they have a colour, the labels have none. */
const VALUES: [x: number, y: number, width: number, height: number][] = [
  [8, 1, 13, 6],
  [29, 1, 10, 3],
  [29, 5, 10, 3],
  [48, 2, 31, 5],
  [13, 9, 12, 9],
  [40, 9, 9, 5],
  [42, 15, 7, 1],
  [40, 16, 9, 2],
  [66, 9, 6, 9],
];

const screenOf = (page: string, top?: string, bottom?: string): AskScreen => {
  const rows = page.split('\n');
  if (top !== undefined) rows[0] = top;
  if (bottom !== undefined) rows[23] = bottom;
  return {
    row: (y) => rows[y] ?? '',
    runs: (y, from = 0, to = 80) => {
      const runs: { text: string; color?: string }[] = [];
      for (let x = from; x < Math.min(to, rows[y]?.length ?? 0); x++) {
        const value = VALUES.some(([vx, vy, w, h]) => x >= vx && x < vx + w && y >= vy && y < vy + h);
        const text = rows[y]![x]!;
        const color = value && text !== ' ' ? 'value' : text === ' ' ? runs.at(-1)?.color : undefined;
        if (runs.length && runs.at(-1)!.color === color) runs.at(-1)!.text += text;
        else runs.push(color ? { text, color } : { text });
      }
      return trimRuns(runs);
    },
    color: (index) => `colour-${index}`,
    gold: 0,
    covered: true,
  };
};
const textOf = (sheet: GameSheet | null) =>
  (sheet?.text ?? []).map((line) => (typeof line === 'string' ? line : line.map((run) => run.text).join('')));
const buttons = (sheet: GameSheet | null) => sheet?.actions?.map((action) => action.label);
const press = (ask: Ask, sheet: GameSheet | null, label: string) =>
  answerEvents(ask, { type: 'action', id: sheet!.actions!.find((action) => action.label === label)!.id });

describe('the character sheet', () => {
  const ask: Ask = { kind: 'character', id: 7, depth: 1, name: 'Helper' };

  it('has the columns of the page one under another, no line wider than a phone', () => {
    const sheet = askSheet(ask, screenOf(CHARACTER));
    expect(sheet).toMatchObject({ title: 'Helper', subtitle: 'Dwarf Priest, Believer', preformatted: true });
    const text = textOf(sheet);
    expect(text.slice(0, 5)).toEqual([
      'Combat',
      'HP                        14/14',
      'SP                          2/2',
      'Armor                    [0,+0]',
      '',
    ]);
    expect(text).toContain('STR:     17  +2  -1  +0     18');
    expect(text).toContain('Disarm - magic              28%');
    expect(text).toContain('Overweight             -95.4 lb');
    expect(text).toContain('Turns used:');
    expect(text.at(-1)).toMatch(
      /^You are the only child of a Dwarven Miner\. You are a credit to the family\./,
    );
    expect(Math.max(...text.slice(0, -1).map((line) => line.length))).toBeLessThanOrEqual(38);
    // Every word and number of the page is there.
    const all = text.join(' ').replace(/\s+/g, ' ');
    for (const word of CHARACTER.split('\n').slice(7, 22).join(' ').split(/\s+/)) expect(all).toContain(word);
  });

  it('turns to the second page and back, and has the page’s other keys', () => {
    const first = askSheet(ask, screenOf(CHARACTER));
    expect(buttons(first)).toEqual(['Resistances', 'Change name', 'Save to a file']);
    expect(press(ask, first, 'Resistances')).toEqual([keyEvent('h'.charCodeAt(0))]);
    expect(answerEvents(ask, { type: 'cancel' })).toEqual([keyEvent(KC.ESCAPE)]);
    const second = askSheet(ask, screenOf(ABILITIES));
    expect(second?.title).toBe('Resistances and abilities');
    expect(buttons(second)).toEqual(['Back to the character']);
    const text = textOf(second);
    expect(text[1]).toBe('      abcdefgimnop@');
    expect(text[2]).toBe('STR:  .    .      .');
    // Two tables beside each other, then the other two.
    expect(text).toContain(' Acid:.............  pFear:.............');
    expect(text).toContain('Aggrv:.............  Tunn.:............+');
    expect(text).toContain('                     Moves:.............');
    expect(Math.max(...text.map((line) => line.length))).toBeLessThanOrEqual(40);
  });

  it('says where a written file is', () => {
    const sheet = savedSheet(screenOf(CHARACTER, 'Saving as /angband/user/Angband/PLAYER.txt.'));
    expect(textOf(sheet)[0]).toContain('The file is called PLAYER.txt.');
    expect(savedSheet(screenOf(CHARACTER))).toBeNull();
  });
});

describe('a new character', () => {
  const ask: Ask = { kind: 'other', scope: 'birth', id: 3, depth: 1, name: 'Helper' };
  const history = 'Accept character history? [y/n]';

  it('asks about the history, and takes one of the player’s own', () => {
    const sheet = askSheet(ask, screenOf(CHARACTER, history));
    expect(sheet).toMatchObject({ title: 'Accept character history?', cancel: 'Back' });
    expect(textOf(sheet)).toHaveLength(1);
    expect(press(ask, sheet, 'Accept')).toEqual([keyEvent('y'.charCodeAt(0))]);
    expect(press(ask, sheet, 'Edit')).toEqual([keyEvent('n'.charCodeAt(0))]);
    const edit = askSheet(ask, { ...screenOf(CHARACTER, history), cursorRow: 19 });
    expect(edit?.input?.value).toMatch(/^You are the only child .* complexion\.$/);
    // All of the old text goes, wherever the cursor is, then the new comes.
    const keys = answerEvents(ask, { type: 'text', text: 'A\nmystery.' });
    expect(keys[0]).toBe(keyEvent(KC.END));
    expect(keys.filter((key) => key === keyEvent(KC.BACKSPACE))).toHaveLength(239);
    expect(keys.slice(240)).toEqual([
      ...[...'A mystery.'].map((c) => keyEvent(c.charCodeAt(0))),
      keyEvent(KC.ENTER),
    ]);
  });

  it('shows the whole character at the last step, the roller and the quick start', () => {
    const last = askSheet(
      ask,
      screenOf(CHARACTER, '', "['ESC' to step back, 'S' to start over, or any other key to continue]"),
    );
    expect(last).toMatchObject({ title: 'Helper', cancel: 'Back' });
    expect(buttons(last)).toEqual(['Start over', 'Start playing']);
    expect(press(ask, last, 'Start playing')).toEqual([keyEvent(KC.ENTER)]);
    const roll = askSheet(
      ask,
      screenOf(CHARACTER, '', "['r' to reroll, 'p' for previous roll or 'Enter' to accept]"),
    );
    expect(buttons(roll)).toEqual(['Previous roll', 'Reroll', 'Accept']);
    const first = askSheet(ask, screenOf(CHARACTER, '', "['r' to reroll or 'Enter' to accept]"));
    expect(buttons(first)).toEqual(['Reroll', 'Accept']);
    expect(first?.id).toBe(roll?.id);
    const quick = askSheet(ask, screenOf(CHARACTER, 'New character based on previous one:'));
    expect(quick?.cancel).toBeNull();
    expect(press(ask, quick, 'Play this one')).toEqual([keyEvent('y'.charCodeAt(0))]);
    // The points for the stats are changed on the page Angband draws.
    expect(askSheet(ask, screenOf(CHARACTER, '', '[up/down to move, left/right to modify]'))).toBeNull();
  });
});

describe('a dead character', () => {
  const ask: Ask = { kind: 'any', scope: 'death', id: 9, depth: 1, name: 'Helper' };

  it('is shown page after page, any key going on', () => {
    const who = askSheet(ask, screenOf(CHARACTER, 'Hit any key to see more information: '));
    expect(who).toMatchObject({ title: 'Helper', cancel: 'Continue' });
    expect(answerEvents(ask, { type: 'cancel' })).toEqual([keyEvent(KC.ENTER)]);
    const worn = askSheet(ask, screenOf(USING));
    expect(worn).toMatchObject({ title: 'You are using', select: 'none', cancel: 'Continue' });
    expect(worn?.items?.map(({ key, label, detail }) => [key, label, detail])).toEqual([
      ['a', 'a Mace (2d4) (+0,+0)', 'Wielding · 12.0 lb'],
      ['f', 'a Wooden Torch (5000 turns)', 'Light source · 2.2 lb'],
    ]);
  });

  it('has the quiver and the pages of the home too', () => {
    const quiver = askSheet(
      ask,
      screenOf('Your quiver holds: -more-\n   0) Slot 0 : 16 Arrows (1d4) (+0,+0)   3.2 lb'),
    );
    expect(quiver?.items).toMatchObject([{ key: '0', label: '16 Arrows (1d4) (+0,+0)', detail: '3.2 lb' }]);
    const home = askSheet(ask, screenOf('Your home contains (page 2): -more-\n\n    a) a Potion of Speed'));
    expect(home).toMatchObject({ title: 'Your home contains', subtitle: 'Page 2' });
    expect(home?.items).toMatchObject([{ key: 'a', label: 'a Potion of Speed' }]);
    expect(askSheet(ask, screenOf('Something else'))).toBeNull();
  });
});

describe('the help', () => {
  const nowhere = screenOf('');
  const help = (text: string, options?: string): Ask => ({
    kind: 'help',
    id: 5,
    depth: 1,
    text: [[1, text]],
    ...(options ? { options } : {}),
  });

  it('lists its files', () => {
    const ask = help(
      'This is a short\nreference.\n\nPlease choose one of the following help files:\n\n    (a) Available commands\n    (b) Available symbols\n\nBrowser/help commands:\n\n    ?  leave\n',
      'ab',
    );
    const sheet = askSheet(ask, nowhere);
    expect(sheet?.title).toBe('Help');
    expect(sheet?.text?.[0]).toBe('This is a short reference.');
    expect(sheet?.items?.map((item) => item.label)).toContain('Available symbols');
    expect(answerEvents(ask, { type: 'item', id: 'b' })).toEqual([keyEvent('b'.charCodeAt(0))]);
    expect(answerEvents(ask, { type: 'cancel' })).toEqual([keyEvent(KC.ESCAPE)]);
  });

  it('shows a file whole: its tables as one list, the left column first', () => {
    const ask = help(
      [
        'Commands',
        '========',
        '',
        'Keys and what',
        'they do.',
        '',
        '  a    Aim a wand                      A    Activate an object',
        '  b    Browse a book                   B    -',
        '  p    - (see above)                  ^p    Show previous messages',
        '',
        'Monsters',
        '--------',
        '',
        '  D    Dragon',
      ].join('\n'),
    );
    const sheet = askSheet(ask, nowhere);
    expect(sheet).toMatchObject({ title: 'Commands', text: ['Keys and what they do.'], select: 'none' });
    expect(sheet?.items?.map(({ key, label, group }) => [key, label, group])).toEqual([
      ['a', 'Aim a wand', undefined],
      ['b', 'Browse a book', undefined],
      ['p', '(see above)', undefined],
      ['A', 'Activate an object', undefined],
      ['^p', 'Show previous messages', undefined],
      ['D', 'Dragon', 'Monsters'],
    ]);
    expect(press(ask, sheet, 'Contents')).toEqual([keyEvent(KC.ESCAPE)]);
    // Close leaves the help, not only the file.
    expect(answerEvents(ask, { type: 'cancel' })).toEqual([keyEvent('?'.charCodeAt(0))]);
  });
});
