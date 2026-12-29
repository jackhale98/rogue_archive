import { describe, expect, it } from 'vitest';
import { TILE, colorTile, cutSheet } from '../adapter/tiles.ts';

type Point = readonly [number, number];

/** A sheet of tiles side by side, each white where one of its points is. */
function cut(...tiles: (readonly Point[])[]): Uint8Array[] {
  const width = tiles.length * TILE;
  const pixels = new Uint8ClampedArray(width * TILE * 4);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  tiles.forEach((points, tile) => {
    for (const [x, y] of points) {
      const start = (y * width + tile * TILE + x) * 4;
      pixels.fill(255, start, start + 4);
    }
  });
  return cutSheet(pixels, width, TILE);
}

/** r, g, b from the lowest byte, as in a frame. */
const ORANGE = 0xff1080f0;

function painted(tile: Uint8Array, outlined: boolean): (x: number, y: number) => number[] {
  const pixels = new Uint8ClampedArray(TILE * TILE * 4);
  colorTile(tile, ORANGE, outlined, pixels);
  return (x, y) => [...pixels.subarray((y * TILE + x) * 4, (y * TILE + x) * 4 + 4)];
}

describe('the tiles', () => {
  it('are cut from the sheet in order', () => {
    const tiles = cut([[0, 0]], [], [[19, 19]]);
    expect(tiles).toHaveLength(3);
    expect(painted(tiles[0]!, false)(0, 0)).toEqual([240, 128, 16, 255]);
    expect(painted(tiles[1]!, false)(0, 0)).toEqual([0, 0, 0, 0]);
    expect(painted(tiles[2]!, false)(19, 19)).toEqual([240, 128, 16, 255]);
  });

  it('take the colour of the square, and let its background through', () => {
    const pixel = painted(cut([[5, 5]])[0]!, false);
    expect(pixel(5, 5)).toEqual([240, 128, 16, 255]);
    expect(pixel(6, 6)).toEqual([0, 0, 0, 0]);
  });

  it('get a black outline on a background that is not black, corners too', () => {
    const pixel = painted(cut([[5, 5]])[0]!, true);
    expect(pixel(5, 5)).toEqual([240, 128, 16, 255]);
    for (const [x, y] of [
      [4, 4],
      [5, 4],
      [6, 6],
      [4, 5],
    ] as const)
      expect(pixel(x, y)).toEqual([0, 0, 0, 255]);
    expect(pixel(7, 5)).toEqual([0, 0, 0, 0]);
  });

  it('have no outline from the tile beside them', () => {
    const [left, right] = cut([[19, 5]], []);
    expect(painted(left!, true)(18, 5)).toEqual([0, 0, 0, 255]);
    expect(painted(right!, true)(0, 5)).toEqual([0, 0, 0, 0]);
  });
});
