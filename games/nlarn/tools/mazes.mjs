// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Makes the 24 levels in data/mazes (`node games/nlarn/tools/mazes.mjs`).
 *
 * NLarn reads some of its levels from a file. Where upstream's come from is not
 * clear, or it is the original Larn, whose terms this project cannot pass on
 * (docs/games/nlarn-feasibility.md). These are the port's own: eight ways to
 * lay out a level, three of each, drawn by chance from a fixed seed. Only the
 * file's format and rules are upstream's (lib/maze_doc.txt): 67 by 17, a wall
 * around it, every square to be reached on foot, enough dead ends for stairs
 * (floor with exactly seven walls around it), three places for what the last
 * level hides, some things and enough monsters.
 */
import { writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { fileURLToPath } from 'node:url';

export const WIDTH = 67;
export const HEIGHT = 17;
export const COUNT = 24;

const AROUND = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [dx, dy])).filter(([x, y]) => x || y);
const BESIDE = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** The same numbers on every machine (the "mulberry32" generator). */
function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (low, high) => low + Math.floor(next() * (high - low + 1));
  const chance = (share) => next() < share;
  const pick = (list) => list[Math.floor(next() * list.length)];
  const shuffled = (list) => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = between(0, i);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  return { between, chance, pick, shuffled };
}

export class Level {
  constructor(rows = Array.from({ length: HEIGHT }, () => '#'.repeat(WIDTH))) {
    this.rows = rows.map((row) => [...row]);
  }
  at(x, y) {
    return this.rows[y]?.[x] ?? '#';
  }
  set(x, y, symbol) {
    // The wall around the level stays.
    if (x > 0 && y > 0 && x < WIDTH - 1 && y < HEIGHT - 1) this.rows[y][x] = symbol;
  }
  /** Inclusive on all sides. */
  fill(x1, y1, x2, y2, symbol = ' ') {
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) this.set(x, y, symbol);
  }
  squares(test) {
    const found = [];
    this.rows.forEach((row, y) => row.forEach((symbol, x) => test(symbol, x, y) && found.push([x, y])));
    return found;
  }
  /** On foot: neither rock nor water nor lava. */
  open(x, y) {
    return !'#~='.includes(this.at(x, y));
  }
  /** Steps from the given squares to every other, in the four directions. */
  steps(from) {
    const steps = this.rows.map((row) => row.map(() => Infinity));
    const queue = from.map(([x, y]) => ((steps[y][x] = 0), [x, y]));
    for (const [x, y] of queue)
      for (const [dx, dy] of BESIDE)
        if (this.open(x + dx, y + dy) && steps[y + dy][x + dx] === Infinity) {
          steps[y + dy][x + dx] = steps[y][x] + 1;
          queue.push([x + dx, y + dy]);
        }
    return steps;
  }
  /** Where stairs can go: src/map.c looks for exactly this. */
  deadEnd(x, y) {
    return (
      this.at(x, y) === ' ' &&
      AROUND.filter(([dx, dy]) => this.at(x + dx, y + dy) === '#').length === 7 &&
      AROUND.every(([dx, dy]) => this.at(x + dx, y + dy) !== '+')
    );
  }
  deadEnds() {
    return this.squares((_, x, y) => this.deadEnd(x, y));
  }
  toString() {
    return this.rows.map((row) => row.join('')).join('\n');
  }
}

// ---------------------------------------------------------------------------
// Eight ways to lay out a level

/** Winding passages on the odd squares, with loops and a few chambers in them. */
function warren(level, { between, chance, pick, shuffled }) {
  const cells = [[between(0, 32) * 2 + 1, between(0, 7) * 2 + 1]];
  level.set(...cells[0], ' ');
  while (cells.length > 0) {
    // Mostly on from the last one, at times from any: long arms, many forks.
    const index = chance(0.75) ? cells.length - 1 : between(0, cells.length - 1);
    const [x, y] = cells[index];
    const way = shuffled(BESIDE).find(
      ([dx, dy]) =>
        x + 2 * dx > 0 &&
        x + 2 * dx < WIDTH - 1 &&
        y + 2 * dy > 0 &&
        y + 2 * dy < HEIGHT - 1 &&
        level.at(x + 2 * dx, y + 2 * dy) === '#',
    );
    if (!way) cells.splice(index, 1);
    else {
      level.set(x + way[0], y + way[1], ' ');
      level.set(x + 2 * way[0], y + 2 * way[1], ' ');
      cells.push([x + 2 * way[0], y + 2 * way[1]]);
    }
  }
  // Two of three dead ends are opened, so that there is more than one way.
  for (const [x, y] of shuffled(level.deadEnds()))
    if (chance(0.62)) {
      const [dx, dy] = pick(BESIDE);
      level.set(x + dx, y + dy, ' ');
    }
  for (let i = between(3, 5); i > 0; i--) {
    const [x, y] = [between(1, 26) * 2 + 1, between(0, 4) * 2 + 1];
    level.fill(x, y, x + between(3, 6) * 2, y + between(1, 2) * 2);
  }
}

/** A house: a rectangle split again and again, with a door in every wall. */
function house(level, { between, chance }) {
  level.fill(1, 1, WIDTH - 2, HEIGHT - 2);
  const split = (x1, y1, x2, y2) => {
    const [wide, high] = [x2 - x1 + 1, y2 - y1 + 1];
    if (wide * high < 38 || (wide < 9 && high < 7)) {
      // The larger rooms go around a block of stone.
      if (wide > 5 && high > 4) level.fill(x1 + 2, y1 + 2, x2 - 2, y2 - 2, '#');
      return;
    }
    if (wide > high * 1.9 && wide >= 9) {
      const x = between(x1 + 3, x2 - 3);
      level.fill(x, y1, x, y2, '#');
      split(x1, y1, x - 1, y2);
      split(x + 1, y1, x2, y2);
      doors.push([x, y1, x, y2]);
    } else if (high >= 7) {
      const y = between(y1 + 2, y2 - 2);
      level.fill(x1, y, x2, y, '#');
      split(x1, y1, x2, y - 1);
      split(x1, y + 1, x2, y2);
      doors.push([x1, y, x2, y]);
    }
  };
  const doors = [];
  split(1, 1, WIDTH - 2, HEIGHT - 2);
  for (const [x1, y1, x2, y2] of doors) {
    const upright = x1 === x2;
    const possible = level.squares(
      (_, x, y) =>
        x >= x1 &&
        x <= x2 &&
        y >= y1 &&
        y <= y2 &&
        (upright
          ? level.open(x - 1, y) && level.open(x + 1, y)
          : level.open(x, y - 1) && level.open(x, y + 1)),
    );
    for (let i = possible.length > 14 ? 3 : 2; i > 0 && possible.length > 0; i--) {
      const [[x, y]] = possible.splice(between(0, possible.length - 1), 1);
      level.set(x, y, chance(0.55) ? '+' : ' ');
    }
  }
}

/** Rock worn away: squares become what most of their neighbours are. */
function cave(level, { chance }, open = 0.56) {
  level.squares((_, x, y) => chance(open) && level.set(x, y, ' '));
  for (let round = 0; round < 4; round++) {
    const before = new Level(level.rows.map((row) => row.join('')));
    before.squares((_, x, y) => {
      const rock = AROUND.filter(([dx, dy]) => before.at(x + dx, y + dy) === '#').length;
      level.set(x, y, rock > 4 || (rock === 4 && before.at(x, y) === '#') ? '#' : ' ');
      return false;
    });
  }
}

/** A cave around a pool, with fords of one square through it. */
function pool(level, dice, liquid = '~') {
  cave(level, dice, 0.62);
  const [cx, cy] = [dice.between(24, 42), dice.between(7, 9)];
  const [rx, ry] = [dice.between(15, 20), dice.between(4, 5)];
  const inside = (x, y, more = 0) => ((x - cx) / (rx + more)) ** 2 + ((y - cy) / (ry + more)) ** 2 < 1;
  level.squares((_, x, y) => inside(x, y, 1.6) && level.set(x, y, ' '));
  level.squares((_, x, y) => inside(x, y) && level.set(x, y, liquid));
  // An island, and ways to it that turn.
  level.fill(cx - 3, cy - 1, cx + 3, cy + 1);
  for (const side of [-1, 1]) {
    let y = cy;
    for (let x = cx + side * 3; inside(x, y) || Math.abs(x - cx) < rx; x += side) {
      level.set(x, y, ' ');
      if (dice.chance(0.3))
        level.set(x, (y = Math.max(cy - 2, Math.min(cy + 2, y + dice.pick([-1, 1])))), ' ');
    }
  }
}

/** Left and right alike: a hall with pillars between two wings of rooms. */
function cloister(level, { between, chance }) {
  const middle = (WIDTH - 1) / 2;
  const half = between(8, 11);
  level.fill(middle - half, 3, middle + half, 13);
  for (let x = middle - half + 2; x < middle; x += 3) for (const y of [5, 8, 11]) level.set(x, y, '#');
  level.fill(middle, 1, middle, 15);
  // The walk around the hall.
  const walk = middle - half - 2;
  level.fill(walk, 1, middle, 1);
  level.fill(walk, 15, middle, 15);
  level.fill(walk, 1, walk, 15);
  level.set(walk + 1, 8, '+');
  let x2 = walk - 2;
  while (x2 > 4) {
    const x1 = Math.max(1, x2 - between(4, 7));
    const cut = between(5, 11);
    level.fill(x1, 1, x2, cut - 1);
    level.fill(x1, cut + 1, x2, 15);
    level.set(x2 + 1, between(2, cut - 2), chance(0.6) ? '+' : ' ');
    level.set(x2 + 1, between(cut + 2, 14), chance(0.6) ? '+' : ' ');
    if (chance(0.6)) level.set(between(x1, x2), cut, '+');
    x2 = x1 - 2;
  }
  for (let y = 1; y < HEIGHT - 1; y++)
    for (let x = 1; x < middle; x++) level.set(WIDTH - 1 - x, y, level.at(x, y));
}

/** Passages that lead away from a round hall, through rings of rock. */
function wheel(level, { between, chance }) {
  const [cx, cy] = [between(27, 39), 8];
  const ring = (r) => {
    const [rx, ry] = [r * 2.6, r];
    for (let i = 0; i < 720; i++) {
      const turn = (i * Math.PI) / 360;
      level.set(Math.round(cx + rx * Math.cos(turn)), Math.round(cy + ry * Math.sin(turn)), ' ');
    }
  };
  level.fill(cx - 4, cy - 2, cx + 4, cy + 2);
  for (const r of [4.4, 7]) ring(r);
  ring(11.5);
  const spokes = between(5, 7);
  const first = between(0, 60);
  for (let i = 0; i < spokes; i++) {
    const turn = ((first + (i * 360) / spokes + between(-12, 12)) * Math.PI) / 180;
    let [px, py] = [cx, cy];
    for (let r = 0; r < 40; r += 0.25) {
      const [x, y] = [Math.round(cx + r * Math.cos(turn)), Math.round(cy + (r * Math.sin(turn)) / 2)];
      if (x < 1 || y < 1 || x > WIDTH - 2 || y > HEIGHT - 2) break;
      level.set(x, py, ' ');
      level.set(x, y, ' ');
      [px, py] = [x, y];
    }
    void px;
  }
  // Rooms at both ends, where the rings do not reach.
  for (const [x1, x2] of [
    [1, cx - 24],
    [cx + 24, WIDTH - 2],
  ])
    if (x2 - x1 > 2)
      for (const y of [2, 10]) {
        level.fill(x1, y, x2, y + between(2, 4));
        if (chance(0.5)) level.fill(x1 + 1, y + 1, x2 - 1, y + 1, '#');
      }
}

/** Long galleries with small rooms on both sides, and stairs of rock between them. */
function galleries(level, { between, chance }) {
  for (const y of [4, 12]) level.fill(1, y, WIDTH - 2, y);
  for (const [top, bottom, gallery] of [
    [1, 2, 3],
    [6, 7, 5],
    [9, 10, 11],
    [14, 15, 13],
  ]) {
    let x = between(1, 3);
    while (x < WIDTH - 5) {
      const wide = between(3, 7);
      const x2 = Math.min(WIDTH - 2, x + wide - 1);
      const door = between(x, x2);
      const [far, close] =
        Math.abs(top - gallery) > Math.abs(bottom - gallery) ? [top, bottom] : [bottom, top];
      level.fill(x, far, x2, far);
      // Some have only a passage that forks at the far wall.
      if (wide > 3 && chance(0.4)) level.set(door, close, ' ');
      else level.fill(x, close, x2, close);
      level.set(door, gallery, chance(0.65) ? '+' : ' ');
      x = x2 + 2;
    }
  }
  for (let i = between(4, 6), x = between(3, 9); i > 0 && x < WIDTH - 3; i--, x += between(9, 15))
    level.fill(x, 4, x, 12);
}

/** Halls of different heights in a row, joined by passages that bend. */
function halls(level, { between, chance }) {
  const found = [];
  let x = between(1, 3);
  while (x < WIDTH - 8) {
    const wide = between(6, 11);
    const high = between(4, 7);
    const y = between(1, HEIGHT - 2 - high);
    const x2 = Math.min(WIDTH - 2, x + wide - 1);
    level.fill(x, y, x2, y + high - 1);
    if (wide > 7 && high > 4) level.fill(x + 3, y + 2, x2 - 3, y + high - 3, '#');
    found.push([x, y, x2, y + high - 1]);
    // What is left above or below holds a second, small one.
    const [free, end] = y > 7 ? [1, y - 3] : [y + high + 2, HEIGHT - 2];
    if (end - free >= 1) {
      level.fill(x, free, x2 - 1, end);
      level.fill(between(x, x2 - 1), Math.min(end, y), between(x, x2 - 1), Math.max(free, y));
      const at = between(x, x2 - 1);
      level.fill(at, Math.min(end, y), at, Math.max(free, y + high - 1));
      level.set(at, y > 7 ? y - 1 : y + high, chance(0.7) ? '+' : ' ');
    }
    x = x2 + between(3, 5);
  }
  for (let i = 1; i < found.length; i++)
    for (let times = 2; times > 0; times--) {
      const [a, b] = [found[i - 1], found[i]];
      const [y1, y2] = [between(a[1], a[3]), between(b[1], b[3])];
      const bend = between(a[2] + 1, b[0] - 1);
      level.fill(a[2], y1, bend, y1);
      level.fill(bend, Math.min(y1, y2), bend, Math.max(y1, y2));
      level.fill(bend, y2, b[0], y2);
    }
}

// ---------------------------------------------------------------------------
// What every level needs

/** Joins what is apart by the shortest ways through the rock; the smallest holes are filled up. */
function connect(level) {
  for (;;) {
    const open = level.squares((_, x, y) => level.open(x, y));
    const parts = [];
    const seen = new Set();
    for (const [x, y] of open) {
      if (seen.has(y * WIDTH + x)) continue;
      const steps = level.steps([[x, y]]);
      const part = open.filter(([a, b]) => steps[b][a] < Infinity);
      for (const [a, b] of part) seen.add(b * WIDTH + a);
      parts.push(part);
    }
    if (parts.length < 2) return;
    parts.sort((a, b) => a.length - b.length);
    const [small, ...others] = parts;
    if (small.length < 4) {
      for (const [x, y] of small) level.set(x, y, '#');
      continue;
    }
    let best = { far: Infinity };
    for (const [x, y] of small)
      for (const other of others)
        for (const [a, b] of other) {
          const far = Math.abs(a - x) + Math.abs(b - y);
          if (far < best.far) best = { far, from: [x, y], to: [a, b] };
        }
    let [x, y] = best.from;
    while (x !== best.to[0] || y !== best.to[1]) {
      if (x !== best.to[0]) x += Math.sign(best.to[0] - x);
      else y += Math.sign(best.to[1] - y);
      if (!level.open(x, y)) level.set(x, y, ' ');
    }
  }
}

/** Doors only where a wall goes on at both sides, and never two together. */
function hang(level) {
  for (const [x, y] of level.squares((symbol) => symbol === '+')) {
    const rock = ([dx, dy]) => level.at(x + dx, y + dy) === '#';
    const [north, east, south, west] = BESIDE.map(rock);
    const fits = (north && south && !east && !west) || (east && west && !north && !south);
    if (!fits || AROUND.some(([dx, dy]) => level.at(x + dx, y + dy) === '+')) level.set(x, y, ' ');
  }
}

/** Short passages into the rock, where stairs can be. */
function digDeadEnds(level, { between, shuffled }, wanted) {
  const ends = level.deadEnds();
  const crowded = (x, y) => ends.some(([a, b]) => Math.abs(a - x) + Math.abs(b - y) < 8);
  for (const [x, y] of shuffled(level.squares((symbol) => symbol === ' '))) {
    if (ends.length >= wanted) return;
    const long = between(2, 4);
    for (const [dx, dy] of shuffled(BESIDE)) {
      const [ex, ey] = [x + dx * long, y + dy * long];
      if (ex < 1 || ey < 1 || ex > WIDTH - 2 || ey > HEIGHT - 2 || crowded(ex, ey)) continue;
      // Rock on both sides and around the end, all the way.
      const solid = Array.from({ length: long + 1 }, (_, i) => i + 1).every((i) =>
        [-1, 0, 1].every((s) => level.at(x + dx * i + dy * s, y + dy * i + dx * s) === '#'),
      );
      if (!solid) continue;
      for (let i = 1; i <= long; i++) level.set(x + dx * i, y + dy * i, ' ');
      ends.push([ex, ey]);
      break;
    }
  }
  // Where the rock is too thin for that: a short wall that makes a nook of a room's corner.
  for (const [x, y] of shuffled(level.squares((symbol) => symbol === ' '))) {
    if (ends.length >= wanted) return;
    if (crowded(x, y)) continue;
    for (const [dx, dy] of shuffled(BESIDE)) {
      const side = [
        [dy, dx],
        [-dy, -dx],
      ].find(([sx, sy]) => level.at(x - sx, y - sy) === '#');
      if (!side || level.at(x - dx, y - dy) !== '#') continue;
      const [sx, sy] = side;
      // The nook goes on for two squares beside the room's own wall, and the room behind the new one.
      const row = (i, j) => level.at(x + dx * i + sx * j, y + dy * i + sy * j);
      const long = between(2, 3);
      const steps = Array.from({ length: long }, (_, i) => i);
      const fits =
        steps.every(
          (i) => row(i, -1) === '#' && row(i, 0) === ' ' && row(i, 1) === ' ' && row(i, 2) === ' ',
        ) &&
        [0, 1, 2].every((j) => row(long, j) === ' ' && row(long + 1, j) !== '+') &&
        [0, 1, 2].every((j) => row(-1, j) === '#');
      if (!fits) continue;
      for (const i of steps) level.set(x + dx * i + sx, y + dy * i + sy, '#');
      if (level.deadEnd(x, y)) {
        ends.push([x, y]);
        break;
      }
      for (const i of steps) level.set(x + dx * i + sx, y + dy * i + sy, ' ');
    }
  }
}

/** Three places far from where the stairs may be and from each other, things, and monsters. */
function furnish(level, { between, shuffled }) {
  const floor = () => shuffled(level.squares((symbol, x, y) => symbol === ' ' && !level.deadEnd(x, y)));
  const hidden = [];
  for (let i = 0; i < 3; i++) {
    const near = level.steps([...level.deadEnds(), ...hidden]);
    const best = floor().reduce((a, b) => (near[b[1]][b[0]] > near[a[1]][a[0]] ? b : a));
    hidden.push(best);
    level.set(...best, '!');
  }
  // Half of the monsters are where something is to be had.
  const guarded = [...hidden];
  for (let i = between(6, 9); i > 0; i--) {
    const [spot] = floor();
    guarded.push(spot);
    level.set(...spot, 'o');
  }
  const wanted = between(42, 56);
  const steps = level.steps(guarded);
  const near = floor().filter(([x, y]) => steps[y][x] <= 3);
  for (const spot of near.slice(0, Math.floor(wanted / 2))) level.set(...spot, 'm');
  const placed = level.squares((symbol) => symbol === 'm').length;
  for (const spot of floor().slice(0, wanted - placed)) level.set(...spot, 'm');
}

const KINDS = [warren, house, cave, cloister, galleries, pool, wheel, halls];
/** Dead ends a level has at least: down, up, a bank's branch and the volcano's shaft need one each. */
export const DEAD_ENDS = 9;

export function make(number) {
  const kind = KINDS[number % KINDS.length];
  for (let attempt = 0; attempt < 500; attempt++) {
    const dice = random(0x4c61726e + number * 7919 + attempt * 104729);
    const level = new Level();
    // The third pool is of lava.
    kind(level, dice, ...(kind === pool && number >= 16 ? ['='] : []));
    connect(level);
    hang(level);
    digDeadEnds(level, dice, DEAD_ENDS + 2);
    const open = level.squares((_, x, y) => level.open(x, y)).length;
    if (level.deadEnds().length < DEAD_ENDS || open < 330 || open > 730) continue;
    furnish(level, dice);
    if (level.deadEnds().length >= DEAD_ENDS) return level;
  }
  throw new Error(`no level of the kind "${kind.name}" (number ${number}) meets the rules`);
}

export const makeAll = () => Array.from({ length: COUNT }, (_, number) => `${make(number)}\n`).join('\n');

if (argv[1] === fileURLToPath(import.meta.url))
  writeFileSync(new URL('../data/mazes', import.meta.url), makeAll());
