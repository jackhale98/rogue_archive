// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { ago, namedKeys, paragraphs, question, reasonOf } from '../adapter/text.ts';

describe('the game’s texts', () => {
  it('lose their hints about keys', () => {
    expect(question('Do you truly wish to save and flee? [y/N]')).toBe('Do you truly wish to save and flee?');
    expect(question('Equipment menu [ESC exits]')).toBe('Equipment menu');
    // What is no hint stays.
    expect(question('Drop the banana [130g]?')).toBe('Drop the banana [130g]?');
  });
  it('broken for the window are paragraphs again', () => {
    const wide = 'x'.repeat(60);
    expect(paragraphs([wide, wide, 'end.', '', 'Next.', 'After.'])).toEqual([
      `${wide} ${wide} end.`,
      'Next.',
      'After.',
    ]);
  });
  it('name the keys of their answers', () => {
    expect(namedKeys('(.) engrave a square, or inscribe an (i)tem?')).toEqual([
      { key: '.', label: 'Engrave a square' },
      { key: 'i', label: 'Item' },
    ]);
    expect(namedKeys('Continue?')).toEqual([]);
  });
  it('tell the reason of an end without where upstream wants to hear of it', () => {
    expect(reasonOf(['Fatal: no level.', 'Please submit a bug report at …', 'x'])).toBe('Fatal: no level.');
    expect(reasonOf([])).toBe('');
  });
  it('count the time since a prayer', () => {
    expect([1, 59, 60, 200, 1440, 20000].map(ago)).toEqual([
      '1 minute ago',
      '59 minutes ago',
      '1 hour ago',
      '3 hours ago',
      '1 day ago',
      'over a week ago',
    ]);
  });
});
