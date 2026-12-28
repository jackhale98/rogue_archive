import { describe, expect, it } from 'vitest';
import { plain, wrapColumns } from './wrap-columns.ts';

const shown = (lines: Parameters<typeof wrapColumns>[0], fits = 44) =>
  wrapColumns(lines, fits).map(({ kind, text, indent }) => [kind, indent, plain(text)]);

describe('text written for 80 columns, on a narrow screen', () => {
  it('joins the lines of a paragraph, and keeps paragraphs apart', () => {
    expect(
      shown([
        '  It is written in the Book of Moloch that the first of the gods made the',
        '  world and everything in it, and then went to sleep for a very long time.',
        '',
        '  Nobody has seen him since.',
        '',
        '          Some start further in, as the paragraphs of a printed book do, and',
        '  go on at the margin.',
      ]),
    ).toEqual([
      [
        'prose',
        0,
        'It is written in the Book of Moloch that the first of the gods made the world and everything in it, and then went to sleep for a very long time.',
      ],
      ['blank', 0, ''],
      ['prose', 0, 'Nobody has seen him since.'],
      ['blank', 0, ''],
      ['prose', 0, 'Some start further in, as the paragraphs of a printed book do, and go on at the margin.'],
    ]);
  });

  it('keeps what fits as it is written', () => {
    expect(shown(['Name      Turns', 'Rodney      812'])).toEqual([
      ['row', 0, 'Name      Turns'],
      ['row', 0, 'Rodney      812'],
    ]);
  });

  it('closes up the columns of a wide table, and puts what goes on under a column with its row', () => {
    expect(
      shown([
        'a          apply (use) a tool such as a pick-axe, a key or a lamp',
        '           (also a horn or a drum)',
        'A          remove all armour',
      ]),
    ).toEqual([
      ['row', 0, 'a  apply (use) a tool such as a pick-axe, a key or a lamp (also a horn or a drum)'],
      ['row', 0, 'A  remove all armour'],
    ]);
  });

  it('keeps the lines of verse and of lists', () => {
    const verse = ['Double, double toil and trouble;', 'Fire burn, and cauldron bubble, says the witch.'];
    expect(shown(verse, 40).map(([, , text]) => text)).toEqual(verse);
    const list = [
      '- the first of the things to remember is that the dead stay dead',
      '- the second of the things to remember is to eat',
    ];
    expect(shown(list).map(([, , text]) => text)).toEqual(list);
  });

  it('keeps colours', () => {
    const [line] = wrapColumns(
      [[{ text: 'Fire        ', color: '#f00' }, { text: '40% of everything in the game' }]],
      20,
    );
    expect(line!.text).toEqual([
      { text: 'Fire  ', color: '#f00' },
      { text: '40% of everything in the game' },
    ]);
  });

  it('loses no word of a page', () => {
    const page = [
      'Rogue Archive                     Help                        page 1',
      '=====================================================================',
      '',
      '    Move with the arrow keys, or with the keys around the letter h, which',
      ' many people find easier once their fingers know them by heart.',
      '    y k u       7 8 9       north-west, north, north-east',
      '    h   l       4   6       west and east',
      'Press space.',
    ];
    const words = (text: string) => text.split(/\s+/).filter((word) => /\w/.test(word));
    for (const fits of [20, 44, 60])
      expect(wrapColumns(page, fits).flatMap(({ text }) => words(plain(text)))).toEqual(page.flatMap(words));
  });
});
