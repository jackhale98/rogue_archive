// SPDX-License-Identifier: GPL-3.0-or-later
export const WIDTH: number;
export const HEIGHT: number;
export const COUNT: number;
/** Dead ends a level has at least. */
export const DEAD_ENDS: number;

export type Square = [x: number, y: number];

export class Level {
  constructor(rows?: readonly string[]);
  rows: string[][];
  at(x: number, y: number): string;
  squares(test: (symbol: string, x: number, y: number) => boolean): Square[];
  /** On foot: neither rock nor water nor lava. */
  open(x: number, y: number): boolean;
  /** Steps from the given squares to every other, in the four directions. */
  steps(from: readonly Square[]): number[][];
  deadEnds(): Square[];
}

export function make(number: number): Level;
/** The whole of data/mazes. */
export function makeAll(): string;
