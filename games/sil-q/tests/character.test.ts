// SPDX-License-Identifier: GPL-2.0-only
import { describe, expect, it } from 'vitest';
import type { GameSheet } from '@rogue-archive/game-api';
import { trimRuns } from '@rogue-archive/term-view';
import { answerAsk, askSheet, type Ask, type AskScreen } from '../adapter/ask.ts';

// Pages as Sil-Q draws them (files.c display_player, show_info).
const CHARACTER = String.raw`

 Name   nameless      Age      469       Str   0
 Race   Noldor        Height   6'7       Dex   2
 House  Feanor        Weight   165       Con   2
                                         Gra   2

 Game Turn        0   Melee   (+1,2d5)   Melee        1 =  0  +2  -1
 Exp Pool     5,000   Bows    (+2,0d0)   Archery      2 =  0  +2
 Total Exp    5,000   Armor   [+3,0-0]   Evasion      3 =  0  +2  +1
 Burden        20.3                      Stealth      2 =  0  +2
 Max Burden   100.0   Health     28:28   Perception   2 =  0  +2
 Depth          50'   Voice      28:28   Will         2 =  0  +2
 Min Depth      50'                      Smithing     3 =  0  +2      +1
 Light Radius     1                      Song         3 =  0  +2      +1

 You are one of several children of a warrior from the house of Feanor.
 You have light grey eyes, straight black hair, and a fair complexion.





 notes   change name   save to a file   abilities   increase skills   ESC`;
const USING = String.raw`You are using:
                       a) Wielding    : a Curved Sword (-1,2d5) [+1]     4.0 lb
                       b) Shooting    : (nothing)
                       c) Left ring   : (nothing)
                       d) Right ring  : (nothing)
                       e) Around neck : (nothing)
                       f) Light       : a Wooden Torch (1999 turns)      2.0 lb
                       g) On body     : (nothing)
                       h) About body  : (nothing)
                       i) Off-hand    : (nothing)
                       j) On head     : (nothing)
                       k) On hands    : (nothing)
                       l) On feet     : (nothing)
                       m) 1st quiver  : (nothing)
                       n) 2nd quiver  : (nothing)

                              (press any key)`;

/** Where the sheet has values: they have a colour, the labels have none. */
const VALUES: [x: number, y: number, width: number, height: number][] = [
  [8, 2, 13, 3],
  [31, 2, 8, 3],
  [47, 2, 30, 4],
  [14, 7, 7, 8],
  [30, 7, 9, 8],
  [54, 7, 24, 8],
];

const screenOf = (page: string, extra: Partial<AskScreen> = {}): AskScreen => {
  const rows = page.split('\n');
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
    covered: true,
    inDungeon: true,
    ...extra,
  };
};
const textOf = (sheet: GameSheet | null) =>
  (sheet?.text ?? []).map((line) => (typeof line === 'string' ? line : line.map((run) => run.text).join('')));
const buttons = (sheet: GameSheet | null) => sheet?.actions?.map((action) => action.label);
const press = (ask: Ask, sheet: GameSheet | null, label: string) => {
  const result = answerAsk(ask, {
    type: 'action',
    id: sheet!.actions!.find((action) => action.label === label)!.id,
  });
  return 'keys' in result ? result.keys.slice(-1) : result;
};

describe('the character sheet', () => {
  const ask: Ask = { kind: 'wait', id: 4, func: 'do_cmd_character_sheet', name: 'nameless' };

  it('has the columns of the page one under another, no line wider than a phone', () => {
    const sheet = askSheet(ask, screenOf(CHARACTER));
    expect(sheet).toMatchObject({ title: 'nameless', subtitle: 'Noldor · Feanor', preformatted: true });
    const text = textOf(sheet);
    expect(text.slice(0, 3)).toEqual([
      'Combat',
      'Melee                  (+1,2d5)',
      'Bows                   (+2,0d0)',
    ]);
    expect(text).toContain('Con   2');
    expect(text).toContain('Melee        1 =  0  +2  -1');
    expect(text).toContain('Smithing     3 =  0  +2      +1');
    expect(text).toContain('Max Burden                100.0');
    expect(text).toContain("Height                      6'7");
    expect(text.at(-1)).toMatch(/the house of Feanor\. You have light grey eyes/);
    expect(Math.max(...text.slice(0, -1).map((line) => line.length))).toBeLessThanOrEqual(38);
    const all = text.join(' ').replace(/\s+/g, ' ');
    for (const word of CHARACTER.split('\n').slice(5, 19).join(' ').split(/\s+/)) expect(all).toContain(word);
  });

  it('has the page’s keys; raising skills leads when there is experience for it', () => {
    const sheet = askSheet(ask, screenOf(CHARACTER, { raise: true }));
    expect(buttons(sheet)).toEqual(['Raise skills', 'Abilities', 'Notes', 'Change name', 'Save to a file']);
    expect(sheet?.actions?.[0]?.primary).toBe(true);
    expect(askSheet(ask, screenOf(CHARACTER))?.actions?.[0]?.primary).toBeUndefined();
    expect(press(ask, sheet, 'Notes')).toEqual(['n'.charCodeAt(0)]);
  });
});

describe('a dead character', () => {
  const ask: Ask = { kind: 'wait', id: 6, func: 'show_info', name: 'nameless' };

  it('is shown page after page', () => {
    const who = askSheet(ask, screenOf(CHARACTER));
    expect(who?.title).toBe('nameless');
    expect(buttons(who)).toEqual(['Next page']);
    const worn = askSheet(ask, screenOf(USING));
    expect(worn).toMatchObject({ title: 'You are using', select: 'none' });
    expect(worn?.items?.[0]).toMatchObject({
      key: 'a',
      label: 'a Curved Sword (-1,2d5) [+1]',
      detail: 'Wielding · 4.0 lb',
    });
    expect(worn?.items).toHaveLength(14);
    expect(worn?.id).not.toBe(who?.id);
    expect(press(ask, worn, 'Next page')).toEqual([32]);
  });
});

describe('a new character', () => {
  it('has a history and a body to accept, make again or choose', () => {
    const past: Ask = { kind: 'wait', id: 8, func: 'get_history' };
    const history = askSheet(past, screenOf(CHARACTER, { inDungeon: false }));
    expect(history).toMatchObject({ title: 'Your history', cancel: 'Start over' });
    expect(textOf(history)).toHaveLength(1);
    expect(buttons(history)).toEqual(['Write your own', 'Reroll', 'Accept']);
    expect(press(past, history, 'Reroll')).toEqual([32]);
    const body = askSheet(
      { kind: 'wait', id: 9, func: 'get_ahw' },
      screenOf(CHARACTER, { inDungeon: false }),
    );
    expect(textOf(body)).toEqual([
      'Age                469',
      "Height             6'7",
      'Weight             165',
    ]);
    // A line of the player's own history, which Sil asks for without a word.
    const line = askSheet({ kind: 'string', id: 10, func: 'get_history', value: '', max: 69 }, screenOf(''));
    expect(line).toMatchObject({
      title: 'Your history',
      input: { label: 'One line of three (empty for none)' },
    });
  });
});
