// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The game's pictures, three numbers for each square (a character of Unicode,
 * its colour and the one behind it), as the grid of two bytes that
 * @rogue-archive/term-view draws. The characters that are not ASCII and the
 * pairs of colours get their numbers as they come up; the game has some dozens
 * of each.
 */
import type { Grid } from '@rogue-archive/term-view';
import type { Picture } from './protocol.ts';

/** The highest bit of a background says that the terminal lets it blink (port/host.h). */
const COLOR = 0xffffff;
const css = (color: number): string => `#${(color & COLOR).toString(16).padStart(6, '0')}`;

export class Cells {
  readonly #codes = new Map<number, number>();
  readonly #glyphs: string[] = [];
  readonly #pairs = new Map<string, number>();
  readonly #inks: string[] = [];
  readonly #fills: (string | undefined)[] = [];

  /** The colour of each index. */
  get palette(): string[] {
    return this.#inks;
  }

  glyph(code: number): string {
    return code < 128 ? String.fromCharCode(code) : (this.#glyphs[code - 128] ?? '?');
  }

  /** Behind the characters of an index; undefined for black, which is behind everything. */
  fill(index: number): string | undefined {
    return this.#fills[index];
  }

  grid({ cells, columns, lines }: Picture): Grid {
    const grid = new Uint8Array(columns * lines * 2);
    for (let i = 0; i < columns * lines; i++) {
      grid[i * 2] = this.#code(cells[i * 3]!);
      grid[i * 2 + 1] = this.#pair(cells[i * 3 + 1]!, cells[i * 3 + 2]!);
    }
    return { cols: columns, rows: lines, cells: grid };
  }

  #code(character: number): number {
    if (character < 128) return character;
    let code = this.#codes.get(character);
    if (code === undefined) {
      // (More than there is room for: the last place is shared.)
      code = 128 + Math.min(this.#glyphs.length, 127);
      this.#codes.set(character, code);
      this.#glyphs[code - 128] = String.fromCodePoint(character);
    }
    return code;
  }

  #pair(ink: number, behind: number): number {
    const key = `${ink & COLOR} ${behind & COLOR}`;
    let index = this.#pairs.get(key);
    if (index === undefined) {
      index = Math.min(this.#inks.length, 255);
      this.#pairs.set(key, index);
      this.#inks[index] = css(ink);
      this.#fills[index] = (behind & COLOR) === 0 ? undefined : css(behind);
    }
    return index;
  }
}

/** The characters of a row, without the spaces at its end. */
export function rowOf({ cells, columns, lines }: Picture, y: number): string {
  if (y < 0 || y >= lines) return '';
  let text = '';
  for (let x = 0; x < columns; x++) text += String.fromCodePoint(cells[(y * columns + x) * 3] || 32);
  return text.trimEnd();
}

/** Corners of the game's windows; the lines on the right of the map and below it have none of these. */
const CORNERS = new Set([...'┌┐└'].map((character) => character.codePointAt(0)));

/** Where the windows are on the screen; null if there is none. */
export function windowRect({ cells, columns, lines }: Picture) {
  let [left, top, right, bottom] = [columns, lines, -1, -1];
  for (let y = 0; y < lines; y++)
    for (let x = 0; x < columns; x++) {
      if (!CORNERS.has(cells[(y * columns + x) * 3]!)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  return right < left ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}
