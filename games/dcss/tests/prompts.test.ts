import { describe, expect, it } from 'vitest';
import { readPrompt } from '../adapter/prompts.ts';

const keys = (lines: string[]) =>
  (readPrompt(lines)?.choices ?? []).map((choice) => `${choice.key} ${choice.label}`);

describe("DCSS's one-key prompts, read from their own words", () => {
  it('orders for allies (shout.cc)', () => {
    const orders = readPrompt([
      'What are your orders?',
      ' t - Shout!',
      'Orders for allies: a - Attack new target.',
      '                   r - Retreat!             s - Stop attacking.',
      '                   g - Guard the area.      f - Follow me.',
      ' Anything else - Cancel.',
    ])!;
    expect(orders.question).toBe('What are your orders?');
    expect(orders.choices.map((choice) => choice.key).join('')).toBe('tarsgf');
    expect(orders.choices[0]!.label).toBe('Shout!');
    expect(orders.choices[2]!.label).toBe('Retreat!');
  });

  it('a shout alone, with no allies around (its last two lines printed as one)', () => {
    expect(keys(['What are your orders?  t - Shout! Anything else - Cancel.'])).toEqual(['t Shout!']);
    expect(keys(['What are your orders?', ' t - Shout! Anything else - Cancel.'])).toEqual(['t Shout!']);
  });

  it('what to adjust: the letters in the question (adjust.cc)', () => {
    const adjust = readPrompt([
      'Adjust (g)ear, (s)pells, (a)bilities, (p)otions, sc(r)olls or e(v)ocables?',
    ])!;
    expect(adjust.question).toBe('Adjust gear, spells, abilities, potions, scrolls or evocables?');
    expect(adjust.choices).toEqual([
      { key: 'g', label: 'Gear' },
      { key: 's', label: 'Spells' },
      { key: 'a', label: 'Abilities' },
      { key: 'p', label: 'Potions' },
      { key: 'r', label: 'Scrolls' },
      { key: 'v', label: 'Evocables' },
    ]);
  });

  it("a god's offers: Gozag's potions (god-abil.cc), Nemelex's three cards (decks.cc)", () => {
    const gozag = readPrompt([
      '  [a] - 300 gold - might, haste',
      '  [b] - 270 gold - heal wounds',
      'Purchase which effect?',
    ])!;
    expect(gozag.question).toBe('Purchase which effect?');
    expect(gozag.choices).toEqual([
      { key: 'a', label: '300 gold - might, haste' },
      { key: 'b', label: '270 gold - heal wounds' },
    ]);
    expect(
      keys([
        'You draw... (choose one card, ? for their descriptions)',
        'a - the Wraith',
        'b - Pain',
        'c - the Storm',
      ]),
    ).toEqual(['? Their descriptions', 'a The Wraith', 'b Pain', 'c The Storm']);
  });

  it('a quantity, with everything on Enter (invent.cc)', () => {
    expect(readPrompt(['Pick up how many of the 7 darts (; or enter for all)?'])).toMatchObject({
      question: 'Pick up how many of the 7 darts?',
      quantity: { all: true },
      choices: [],
    });
  });

  it('asks nothing when the messages are only news', () => {
    expect(readPrompt(['Found a staircase leading out of the dungeon.', 'There is an open door here.'])).toBe(
      null,
    );
    expect(readPrompt([])).toBe(null);
  });
});
