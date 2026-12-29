// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, it } from 'vitest';
import { around, fitScale, follow, overlap, questionPart, steps } from '../adapter/screen.ts';

const part = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

it('the window is shown at a whole scale if it fits, or made smaller', () => {
  expect(fitScale(part(0, 0, 800, 600), 1900, 1300)).toBe(2);
  expect(fitScale(part(0, 0, 800, 600), 400, 900)).toBe(0.5);
});

it('the map follows the character, and stops at the edges', () => {
  // The character 500 into a map of 1000, on a page of 200 that starts at 50.
  expect(follow(500, 1000, 50, 200)).toBe(-350);
  expect(follow(20, 1000, 50, 200)).toBe(50);
  expect(follow(990, 1000, 50, 200)).toBe(-750);
  expect(follow(50, 100, 50, 200)).toBe(100);
});

it('pinching goes by whole pixels of the screen', () => {
  expect(steps(3)).toEqual({ least: 2, start: 5, most: 6 });
  expect(steps(2)).toEqual({ least: 1, start: 3, most: 4 });
});

it('parts of the picture', () => {
  expect(overlap(part(0, 0, 32, 32), part(16, 16, 64, 16))).toEqual(part(16, 16, 16, 16));
  expect(overlap(part(0, 0, 16, 16), part(16, 0, 16, 16))).toBeNull();
  expect(around(part(0, 0, 16, 16), part(48, 32, 16, 16))).toEqual(part(0, 0, 64, 48));
});

it("a phone shows the part of the game's large window that has the question", () => {
  const window = part(0, 0, 1152, 1200);
  expect(questionPart('list', window)).toEqual(part(0, 0, 688, 690));
  expect(questionPart('page', window)).toEqual(part(232, 255, 688, 690));
  expect(questionPart('list', part(0, 0, 640, 480))).toEqual(part(0, 0, 640, 480));
});
