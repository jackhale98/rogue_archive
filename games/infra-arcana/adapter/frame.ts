// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A frame of the game as the engine sends it: what it drew, in order
 * (port/host.hpp Op, 20 bytes each).
 */
import { INFO } from './protocol.ts';

export const OP = {
  /** A character of the text screen. */
  glyph: 0,
  /** Rectangles of the text screen. */
  fill: 1,
  outline: 2,
  /** What stands on a map square. */
  square: 3,
  /** A rectangle on the map. */
  mapFill: 4,
  /** The colours of the whole map are multiplied by this one. */
  mapTint: 5,
} as const;

const OP_SIZE = 20;
/** Upstream's io::g_filled_rect_char: a square filled with its colour. */
export const FILLED = 1;

/** The map of the level: a square's pixels, and the column its explanations begin in. */
const MINIMAP_SQUARE = 6;
const LEGEND_TEXT = 4;

/** What a colour on the map of the level stands for. */
export interface LegendEntry {
  label: string;
  color: string;
  /** Drawn as an outline. */
  hollow: boolean;
}

export interface Op {
  kind: number;
  ch: number;
  tile: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** r, g, b, a from the lowest byte. */
  fg: number;
  bg: number;
}

const colors = new Map<number, string>();

export function cssColor(rgba: number): string {
  let css = colors.get(rgba);
  if (css === undefined) {
    const alpha = rgba >>> 24;
    css = `rgb(${rgba & 255} ${(rgba >> 8) & 255} ${(rgba >> 16) & 255}${alpha === 255 ? '' : ` / ${(alpha / 255).toFixed(3)}`})`;
    // Animations blend colours: do not keep every one there ever was.
    if (colors.size > 4096) colors.clear();
    colors.set(rgba, css);
  }
  return css;
}

export class Frame {
  readonly info: Int32Array;
  readonly count: number;
  readonly #view: DataView;
  readonly #op: Op = { kind: 0, ch: 0, tile: 0, x: 0, y: 0, w: 0, h: 0, fg: 0, bg: 0 };

  constructor(ops: Uint8Array, info: Int32Array) {
    this.info = info;
    this.count = Math.floor(ops.byteLength / OP_SIZE);
    this.#view = new DataView(ops.buffer, ops.byteOffset, ops.byteLength);
  }

  get cols(): number {
    return this.info[INFO.cols]!;
  }

  get rows(): number {
    return this.info[INFO.rows]!;
  }

  /** The same object for each call, filled anew. */
  at(index: number): Op {
    const op = this.#op;
    const at = index * OP_SIZE;
    op.kind = this.#view.getUint8(at);
    op.ch = this.#view.getUint8(at + 1);
    op.tile = this.#view.getUint16(at + 2, true);
    op.x = this.#view.getInt16(at + 4, true);
    op.y = this.#view.getInt16(at + 6, true);
    op.w = this.#view.getInt16(at + 8, true);
    op.h = this.#view.getInt16(at + 10, true);
    op.fg = this.#view.getUint32(at + 12, true);
    op.bg = this.#view.getUint32(at + 16, true);
    return op;
  }

  /** The map is in it. */
  get hasMap(): boolean {
    for (let i = 0; i < this.count; i++) if (this.at(i).kind === OP.square) return true;
    return false;
  }

  /** The text screen, a string for each row. */
  textRows(): string[] {
    const [cellWidth, cellHeight] = [this.info[INFO.cellWidth]!, this.info[INFO.cellHeight]!];
    const rows = Array.from({ length: this.rows }, () => new Array<string>(this.cols).fill(' '));
    for (let i = 0; i < this.count; i++) {
      const op = this.at(i);
      if (op.kind === OP.glyph) {
        const row = rows[Math.floor(op.y / cellHeight)];
        const col = Math.floor(op.x / cellWidth);
        if (row && col >= 0 && col < row.length)
          row[col] = op.ch >= 32 && op.ch < 127 ? String.fromCharCode(op.ch) : ' ';
      } else if (op.kind === OP.fill && op.fg >>> 24 === 255) {
        const [x1, y1] = [Math.floor((op.x + op.w) / cellWidth), Math.floor((op.y + op.h) / cellHeight)];
        for (let y = Math.max(0, Math.ceil(op.y / cellHeight)); y < y1; y++)
          rows[y]?.fill(' ', Math.max(0, Math.ceil(op.x / cellWidth)), Math.max(0, x1));
      }
    }
    return rows.map((row) => row.join('').trimEnd());
  }

  /** The character on a map square, as the game draws it; '' if there is none. */
  squareAt(x: number, y: number): string {
    for (let i = this.count - 1; i >= 0; i--) {
      const op = this.at(i);
      if (op.kind === OP.square && op.x === x && op.y === y)
        return op.ch === FILLED ? '█' : String.fromCharCode(op.ch);
    }
    return '';
  }

  /**
   * The game's map of the level (src/minimap.cpp): small squares in the middle
   * of the text screen, and what their colours stand for down its left side.
   */
  minimap(): { area: { x: number; y: number; width: number; height: number }; legend: LegendEntry[] } {
    const [cellWidth, cellHeight] = [this.info[INFO.cellWidth]!, this.info[INFO.cellHeight]!];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    const legend = new Map<number, LegendEntry>();
    const entry = (y: number) => {
      const row = Math.floor(y / cellHeight);
      if (!legend.has(row)) legend.set(row, { label: '', color: '', hollow: false });
      return legend.get(row)!;
    };
    for (let i = 0; i < this.count; i++) {
      const op = this.at(i);
      // The frame around the screen.
      if (op.y < cellHeight || op.y >= (this.rows - 1) * cellHeight) continue;
      if (op.kind === OP.glyph) {
        if (op.x >= LEGEND_TEXT * cellWidth) entry(op.y).label += String.fromCharCode(op.ch);
      } else if ((op.kind === OP.fill || op.kind === OP.outline) && op.w === op.h && op.w <= MINIMAP_SQUARE) {
        if (op.x < LEGEND_TEXT * cellWidth) {
          if ((op.fg & 0xffffff) === 0) continue;
          Object.assign(entry(op.y), { color: cssColor(op.fg), hollow: op.kind === OP.outline });
          continue;
        }
        x0 = Math.min(x0, op.x);
        y0 = Math.min(y0, op.y);
        x1 = Math.max(x1, op.x + op.w);
        y1 = Math.max(y1, op.y + op.h);
      }
    }
    const area =
      x0 > x1
        ? { x: 0, y: 0, width: this.cols, height: this.rows }
        : {
            x: (x0 - MINIMAP_SQUARE) / cellWidth,
            y: (y0 - MINIMAP_SQUARE) / cellHeight,
            width: (x1 - x0 + 2 * MINIMAP_SQUARE) / cellWidth,
            height: (y1 - y0 + 2 * MINIMAP_SQUARE) / cellHeight,
          };
    return { area, legend: [...legend.values()].filter(({ label, color }) => label.trim() && color) };
  }

  /** The part of the text screen, in characters, that holds anything that can be seen. */
  used(margin = 1): { x: number; y: number; width: number; height: number } {
    const [cellWidth, cellHeight] = [this.info[INFO.cellWidth]!, this.info[INFO.cellHeight]!];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.count; i++) {
      const op = this.at(i);
      const seen =
        op.kind === OP.glyph
          ? op.ch !== 32
          : (op.kind === OP.fill || op.kind === OP.outline) && (op.fg & 0xffffff) !== 0;
      if (!seen) continue;
      x0 = Math.min(x0, op.x / cellWidth);
      y0 = Math.min(y0, op.y / cellHeight);
      x1 = Math.max(x1, (op.x + op.w) / cellWidth);
      y1 = Math.max(y1, (op.y + op.h) / cellHeight);
    }
    if (x0 > x1) return { x: 0, y: 0, width: this.cols, height: this.rows };
    const x = Math.max(0, Math.floor(x0) - margin);
    const y = Math.max(0, Math.floor(y0) - margin);
    return {
      x,
      y,
      width: Math.min(this.cols, Math.ceil(x1) + margin) - x,
      height: Math.min(this.rows, Math.ceil(y1) + margin) - y,
    };
  }
}
