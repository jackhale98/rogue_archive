// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The map drawn with upstream's tiles (Display: Tiles). They are black and
 * white; the game gives each square's colours with the frame, as for text.
 * scripts/tile-sheet.py puts them into one picture in the order of
 * gfx::TileId, the number a frame's squares carry.
 *
 * As upstream's io.cpp draws them: white becomes the square's colour, black is
 * the background, and on a background that is not black the picture gets a
 * black outline.
 */
import type { RuntimeFile } from '@rogue-archive/game-api';
import { cssColor, type Op } from './frame.ts';

export const TILE_SHEET = 'tiles.png';
/** A tile's width and height in pixels. */
export const TILE = 20;

const CLEAR = 0;
const OUTLINE = 1;
const FIGURE = 2;

/** Coloured tiles are kept in one canvas, this many in a row and this many rows. */
const KEPT_COLUMNS = 64;
const KEPT_ROWS = 32;

const isBlack = (rgba: number): boolean => (rgba & 0xffffff) === 0;

/** The tiles of a sheet, row by row: for each pixel CLEAR, FIGURE, or OUTLINE next to a figure. */
export function cutSheet(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array[] {
  const tiles: Uint8Array[] = [];
  for (let top = 0; top + TILE <= height; top += TILE) {
    for (let left = 0; left + TILE <= width; left += TILE) {
      const isWhite = (x: number, y: number) =>
        x >= 0 && y >= 0 && x < TILE && y < TILE && rgba[((top + y) * width + left + x) * 4]! > 127;
      const tile = new Uint8Array(TILE * TILE);
      for (let y = 0; y < TILE; y++) {
        for (let x = 0; x < TILE; x++) {
          let kind = isWhite(x, y) ? FIGURE : CLEAR;
          for (let i = 0; i < 9 && kind === CLEAR; i++)
            if (isWhite(x + (i % 3) - 1, y + Math.floor(i / 3) - 1)) kind = OUTLINE;
          tile[y * TILE + x] = kind;
        }
      }
      tiles.push(tile);
    }
  }
  return tiles;
}

/** A tile in a colour (r, g, b from the lowest byte), as pixels; the rest can be seen through. */
export function colorTile(
  tile: Uint8Array,
  color: number,
  outlined: boolean,
  pixels: Uint8ClampedArray,
): void {
  for (let i = 0; i < tile.length; i++) {
    const kind = tile[i]!;
    const isFigure = kind === FIGURE;
    pixels[i * 4] = isFigure ? color & 255 : 0;
    pixels[i * 4 + 1] = isFigure ? (color >> 8) & 255 : 0;
    pixels[i * 4 + 2] = isFigure ? (color >> 16) & 255 : 0;
    pixels[i * 4 + 3] = isFigure || (outlined && kind === OUTLINE) ? 255 : 0;
  }
}

export class Tiles {
  readonly #tiles: readonly Uint8Array[];
  readonly #kept: CanvasRenderingContext2D;
  readonly #pixels = new ImageData(TILE, TILE);
  /** Where each coloured tile is in the canvas. */
  readonly #places = new Map<number, number>();

  constructor(tiles: readonly Uint8Array[]) {
    this.#tiles = tiles;
    const canvas = document.createElement('canvas');
    canvas.width = KEPT_COLUMNS * TILE;
    canvas.height = KEPT_ROWS * TILE;
    this.#kept = context2d(canvas);
  }

  /** Colours a square's tile ahead, so that a frame does not mix writing tiles with reading them. */
  prepare(op: Op): void {
    this.#place(op);
  }

  /** Draws a map square; false if there is no such tile. */
  paint(ctx: CanvasRenderingContext2D, op: Op, x: number, y: number, width: number, height: number): boolean {
    const place = this.#place(op);
    if (place < 0) return false;
    if (!isBlack(op.bg)) {
      ctx.fillStyle = cssColor(op.bg);
      ctx.fillRect(x, y, width, height);
    }
    const left = (place % KEPT_COLUMNS) * TILE;
    const top = Math.floor(place / KEPT_COLUMNS) * TILE;
    ctx.drawImage(this.#kept.canvas, left, top, TILE, TILE, x, y, width, height);
    return true;
  }

  #place(op: Op): number {
    const tile = this.#tiles[op.tile];
    if (!tile) return -1;
    const isOutlined = !isBlack(op.fg) && !isBlack(op.bg);
    const key = (op.tile * 2 + Number(isOutlined)) * 2 ** 24 + (op.fg & 0xffffff);
    let place = this.#places.get(key);
    if (place === undefined) {
      // Animations blend colours: do not keep every one there ever was.
      if (this.#places.size === KEPT_COLUMNS * KEPT_ROWS) this.#places.clear();
      place = this.#places.size;
      this.#places.set(key, place);
      colorTile(tile, op.fg, isOutlined, this.#pixels.data);
      this.#kept.putImageData(
        this.#pixels,
        (place % KEPT_COLUMNS) * TILE,
        Math.floor(place / KEPT_COLUMNS) * TILE,
      );
    }
    return place;
  }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available.');
  return ctx;
}

/** Downloads the sheet and checks it against the runtime manifest. */
export async function loadTiles(files: readonly RuntimeFile[], baseUrl: string): Promise<Tiles> {
  const file = files.find(({ path }) => path === TILE_SHEET);
  if (!file) throw new Error(`Runtime manifest is missing ${TILE_SHEET}`);
  const response = await fetch(new URL(file.path, baseUrl).href);
  if (!response.ok) throw new Error(`Could not download ${file.path} (HTTP ${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== file.sha256) throw new Error(`${file.path} failed its integrity check.`);
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = context2d(canvas);
  ctx.drawImage(image, 0, 0);
  image.close();
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return new Tiles(cutSheet(data, width, height));
}
