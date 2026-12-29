// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, it } from 'vitest';
import { around, fitScale, follow, overlap } from '../adapter/screen.ts';

const part = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

it('the window is shown at a whole scale if it fits, or made smaller', () => {
  expect(fitScale(part(0, 0, 800, 600), 1900, 1300)).toBe(2);
  expect(fitScale(part(0, 0, 800, 600), 400, 900)).toBe(0.5);
});

it('the view follows the character, and stops at the edges', () => {
  expect(follow(500, 200, 1000)).toBe(400);
  expect(follow(20, 200, 1000)).toBe(0);
  expect(follow(990, 200, 1000)).toBe(800);
  expect(follow(50, 200, 100)).toBe(-50);
});

it('parts of the picture', () => {
  expect(overlap(part(0, 0, 32, 32), part(16, 16, 64, 16))).toEqual(part(16, 16, 16, 16));
  expect(overlap(part(0, 0, 16, 16), part(16, 0, 16, 16))).toBeNull();
  expect(around(part(0, 0, 16, 16), part(48, 32, 16, 16))).toEqual(part(0, 0, 64, 48));
});
