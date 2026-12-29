import { describe, expect, it } from 'vitest';
import type { Hud } from '../adapter/ask.ts';
import { Camera } from '../adapter/camera.ts';
import { FILLED, Frame, OP, cssColor } from '../adapter/frame.ts';
import { History } from '../adapter/history.ts';
import { mainParts, moreParts, readable } from '../adapter/hud.ts';
import { INFO } from '../adapter/protocol.ts';

type Drawn = Partial<Record<'kind' | 'ch' | 'x' | 'y' | 'w' | 'h' | 'fg' | 'bg', number>>;
const WHITE = 0xffffffff;
const BLACK = 0xff000000;

/** A frame of 40 by 12 characters of 10 by 20 pixels, as port/io.cpp sends it. */
function frame(ops: readonly Drawn[]): Frame {
  const bytes = new Uint8Array(ops.length * 20);
  const view = new DataView(bytes.buffer);
  ops.forEach((op, i) => {
    const at = i * 20;
    view.setUint8(at, op.kind ?? OP.glyph);
    view.setUint8(at + 1, op.ch ?? 0);
    view.setInt16(at + 4, op.x ?? 0, true);
    view.setInt16(at + 6, op.y ?? 0, true);
    view.setInt16(at + 8, op.w ?? 10, true);
    view.setInt16(at + 10, op.h ?? 20, true);
    view.setUint32(at + 12, op.fg ?? WHITE, true);
    view.setUint32(at + 16, op.bg ?? 0, true);
  });
  const info = new Int32Array(Math.max(...Object.values(INFO)) + 1);
  info[INFO.cols] = 40;
  info[INFO.rows] = 12;
  info[INFO.cellWidth] = 10;
  info[INFO.cellHeight] = 20;
  return new Frame(bytes, info);
}
const text = (x: number, y: number, words: string, extra: Drawn = {}): Drawn[] =>
  [...words].map((c, i) => ({ ch: c.charCodeAt(0), x: (x + i) * 10, y: y * 20, ...extra }));

describe('a frame', () => {
  it('reads as the text the game drew last in each place', () => {
    const shown = frame([
      ...text(2, 1, 'Weapon'),
      { kind: OP.fill, x: 0, y: 20, w: 60, h: 20, fg: BLACK },
      ...text(2, 1, 'Body'),
    ]);
    expect(shown.textRows()[1]).toBe('  Bodyon');
    expect(shown.textRows()).toHaveLength(12);
  });

  it('knows what stands on the map', () => {
    const shown = frame([
      { kind: OP.square, ch: 46, x: 3, y: 4 },
      { kind: OP.square, ch: 64, x: 3, y: 4 },
      { kind: OP.square, ch: FILLED, x: 5, y: 4 },
    ]);
    expect(shown.hasMap).toBe(true);
    expect([shown.squareAt(3, 4), shown.squareAt(5, 4), shown.squareAt(9, 9)]).toEqual(['@', '█', '']);
    expect(frame(text(0, 0, 'a')).hasMap).toBe(false);
  });

  it('finds the part of the screen that is used', () => {
    expect(frame([...text(10, 3, 'Name'), ...text(30, 9, ' ')]).used()).toEqual({
      x: 9,
      y: 2,
      width: 6,
      height: 3,
    });
  });

  it('finds the map of the level and what its colours mean', () => {
    const edge = { kind: OP.fill, w: 3, h: 3, fg: 0xff808080 };
    const square = { kind: OP.fill, w: 6, h: 6 };
    const { area, legend } = frame([
      { ...edge, x: 4, y: 8 },
      { ...edge, x: 394, y: 228 },
      ...text(14, 0, ' Viewing map '),
      { ...square, x: 23, y: 48, fg: 0xff0000ff },
      ...text(4, 2, 'Altar'),
      { ...square, kind: OP.outline, x: 23, y: 68, fg: 0xff00ff00 },
      ...text(4, 3, 'Metal door'),
      { ...square, x: 200, y: 100 },
      { ...square, x: 206, y: 112, w: 4, h: 4 },
    ]).minimap();
    expect(legend).toEqual([
      { label: 'Altar', color: 'rgb(255 0 0)', hollow: false },
      { label: 'Metal door', color: 'rgb(0 255 0)', hollow: true },
    ]);
    expect(area).toEqual({ x: 19.4, y: 4.7, width: 2.2, height: 1.4 });
  });

  it('writes colours as CSS', () => {
    expect(cssColor(0xff0000ff)).toBe('rgb(255 0 0)');
    expect(cssColor(0x800000ff)).toBe('rgb(255 0 0 / 0.502)');
  });
});

describe('the camera of the map panel', () => {
  const panel = { width: 40, height: 20 };
  const map = { width: 80, height: 60 };

  it('stays until the character comes near an edge', () => {
    const camera = new Camera();
    expect(camera.show(panel, map, [40, 30], false)).toEqual({ x: 20, y: 20 });
    expect(camera.show(panel, map, [48, 30], false)).toEqual({ x: 20, y: 20 });
    expect(camera.show(panel, map, [52, 30], false)).toEqual({ x: 32, y: 20 });
  });

  it('follows every step if the player wants that', () => {
    const camera = new Camera();
    camera.show(panel, map, [40, 30], true);
    expect(camera.show(panel, map, [41, 30], true)).toEqual({ x: 21, y: 20 });
  });

  it('shows a small map in the middle', () => {
    expect(new Camera().show(panel, { width: 20, height: 10 }, [3, 3], true)).toEqual({ x: -10, y: -5 });
  });
});

describe('the message log', () => {
  const run = (words: string) => [words, '#c0c0c0'] as const;
  const words = (entries: readonly { runs?: readonly { text: string }[] }[]) =>
    entries.map(({ runs }) => runs?.[0]?.text);

  it('gets what is new, and a new count for a message said again', () => {
    const history = new History();
    expect(history.update(0, [run('A Rat is in my view.')]).reset).toBe(true);
    const next = history.update(1, [run('The Rat bites me!')]);
    expect(next).toMatchObject({ reset: false });
    const again = history.update(1, [run('The Rat bites me! (x2)')]);
    expect(words(again.entries)).toEqual(['The Rat bites me! (x2)']);
    expect(again.entries[0]!.id).toBe(next.entries[0]!.id);
  });

  it('keeps a text whole that the game cut into lines', () => {
    const history = new History();
    history.update(0, [run('The story so far...')]);
    const story = history.update(1, [
      run('I stand at the end of a cobbled forest path, before me lies a shunned and'),
      run('decrepit old church building. This is the access point to the domains of'),
      run('the abhorred "Cult of Starry Wisdom".'),
      run('A Rat is in my view.'),
    ]);
    expect(words(story.entries)).toEqual([
      'I stand at the end of a cobbled forest path, before me lies a shunned and decrepit old church building. This is the access point to the domains of the abhorred "Cult of Starry Wisdom".',
      'A Rat is in my view.',
    ]);
    const again = history.update(4, [run('A Rat is in my view. (x2)')]);
    expect(again.entries.map(({ id }) => id)).toEqual([story.entries[1]!.id]);
    expect(words(history.entries)).toHaveLength(3);
  });

  it('starts over with another game', () => {
    const history = new History();
    history.update(0, [run('one'), run('two'), run('three')]);
    const other = history.update(0, [run('The story so far...')]);
    expect(other.reset).toBe(true);
    expect(words(other.entries)).toEqual(['The story so far...']);
  });

  it('finds what is new once the game forgets its oldest messages', () => {
    const history = new History();
    const said = Array.from({ length: 203 }, (_, i) => run(`message ${i}`));
    history.update(0, said.slice(0, 200));
    const next = history.update(0, said.slice(3));
    expect(next.reset).toBe(false);
    expect(words(next.entries)).toEqual(['message 200', 'message 201', 'message 202']);
    expect(history.entries).toHaveLength(203);
  });
});

describe('the band on phones', () => {
  const hud: Hud = {
    name: '',
    bg: '',
    hp: 4,
    hpMax: 12,
    sp: 3,
    spMax: 5,
    shock: 95,
    insanity: 12,
    level: 2,
    xp: 60,
    depth: 3,
    turn: 0,
    weight: 104,
    armor: 0,
    panel: [],
    props: [],
    throwable: 0,
    usable: 0,
    spells: 0,
    wpn: { name: 'S&W Revolver', ranged: true, reach: 1, loaded: 0, max: 6 },
    lantern: { on: true, turns: 80 },
  };

  it('has the numbers of the side panel, with colour where it matters', () => {
    expect(mainParts(hud).map(([words]) => words)).toEqual([
      '4/12 HP',
      '3/5 SP',
      'Shock 95%',
      'Insanity 12%',
    ]);
    expect(mainParts(hud).map(([, color]) => !!color)).toEqual([true, false, true, false]);
    expect(moreParts(hud).map(([words]) => words)).toEqual([
      'Depth 3',
      'Level 2 (60%)',
      'S&W Revolver 0/6',
      'Lantern 80 on',
      'Weight 104%',
    ]);
  });

  it('lightens colours that are too dark to read', () => {
    expect(readable('#ffffff')).toBe('rgb(255 255 255)');
    const [r, g, b] = readable('#500000').match(/\d+/g)!.map(Number) as [number, number, number];
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeGreaterThanOrEqual(120);
    expect(r).toBeGreaterThan(g);
  });
});
