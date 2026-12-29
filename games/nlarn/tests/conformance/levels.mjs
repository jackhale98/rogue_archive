// SPDX-License-Identifier: GPL-3.0-or-later
//
// node levels.mjs <upstream checkout>: the port's own levels (data/mazes) in the
// game itself. Games
// with different seeds go down to the bottom in the wizard mode, with the whole
// map shown. Every level of the file has to come up, whole, and from where the
// character arrives every place has to be reached on foot. The bottom of the
// caverns and of the volcano always is one of them. And none of them is like
// one of upstream's, which are not shipped (LICENSES.md).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadFiles, play, ScriptHost } from './engine.mjs';

const GAMES = 60;
const BOTTOMS = { 10: 'D10', 13: 'V3' };

const source = process.argv[2];
if (!source) {
  console.error('usage: node levels.mjs <upstream checkout>');
  process.exit(2);
}
const split = (text) =>
  text
    .trimEnd()
    .split(/\n\n+/)
    .map((maze) => maze.split('\n'));
const mazes = split(readFileSync(new URL('../../data/mazes', import.meta.url), 'utf8'));
/** The game turns them around, too (src/map.c, map_load_from_file). */
const turned = (maze) => [
  maze,
  maze.map((row) => [...row].reverse().join('')),
  maze.toReversed(),
  maze.toReversed().map((row) => [...row].reverse().join('')),
];

/** Goes down as soon as it has seen a level. */
class Diver extends ScriptHost {
  constructor(seed) {
    super([], { seed });
    this.levels = new Map();
    this.shown = false;
  }

  nextLine() {
    const { ask, status, scene } = this.asked;
    if (ask.kind === 'yesno') return /Really die/.test(ask.text) ? '@choose 1' : '@choose 0';
    if (ask.kind === 'menu') return '@choose 0';
    if (ask.kind !== 'command') return ' ';
    if (!status.wizard) return '^W';
    if (!this.lit) {
      this.lit = true;
      return '^F';
    }
    if (!this.levels.has(status.map))
      this.levels.set(status.map, { rows: this.mapText().split('\n'), at: scene.at, place: status.place });
    return status.map === 13 ? undefined : '-';
  }
}

/** Which level of the file it is: the same rock everywhere. (A xorn walks through it.) */
function known(rows) {
  const same = (symbol, seen) => seen === 'X' || (symbol === '#') === (seen === '#');
  for (const [i, maze] of mazes.entries())
    for (const way of turned(maze))
      if (way.every((row, y) => [...row].every((symbol, x) => same(symbol, rows[y][x]))))
        return { number: i + 1, maze: way };
  return null;
}

/** The places nobody can walk to. (Water and lava can be crossed only in other ways.) */
function cutOff(maze, [x, y]) {
  const open = (x, y) => !'#~='.includes(maze[y]?.[x] ?? '#');
  const seen = new Set([y * 67 + x]);
  for (const at of seen)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const [a, b] = [(at % 67) + dx, Math.floor(at / 67) + dy];
        if (open(a, b)) seen.add(b * 67 + a);
      }
  return maze.flatMap((row, y) =>
    [...row].flatMap((_, x) => (open(x, y) && !seen.has(y * 67 + x) ? [[x, y]] : [])),
  );
}

const files = await loadFiles();
const seen = new Map();
const problems = [];
for (let seed = 1; seed <= GAMES; seed++) {
  const host = new Diver(seed);
  const { end } = await play(files, host);
  if (!end.over) problems.push(`seed ${seed} ended with ${JSON.stringify(end)}`);
  for (const [map, { rows, at, place }] of host.levels) {
    const found = known(rows);
    if (map in BOTTOMS && !found) problems.push(`seed ${seed}: ${BOTTOMS[map]} is not a level of the file`);
    if (!found) continue;
    if (!seen.has(found.number)) seen.set(found.number, new Set());
    seen.get(found.number).add(place);
    const cut = cutOff(found.maze, at);
    if (cut.length) problems.push(`seed ${seed}, ${place}: ${cut.length} places are cut off, as ${cut[0]}`);
  }
}

// The share of squares that are rock in both or open in both: two that have nothing to do with each
// other agree on half to three quarters, a copy on more than 99 of 100 (docs/games/nlarn-feasibility.md).
const upstream = split(execFileSync('git', ['-C', source, 'show', 'HEAD:lib/maze'], { encoding: 'utf8' }));
let most = 0;
for (const maze of mazes)
  for (const other of upstream)
    for (const way of turned(other)) {
      let same = 0;
      for (let y = 0; y < 17; y++)
        for (let x = 0; x < 67; x++) if ((maze[y][x] === '#') === (way[y]?.[x] === '#')) same++;
      most = Math.max(most, same / (17 * 67));
    }
if (upstream.length < 25 || most > 0.8)
  problems.push(`one agrees with upstream's to ${most} (${upstream.length} read)`);

for (let i = 1; i <= mazes.length; i++) if (!seen.has(i)) problems.push(`level ${i} never came up`);
console.log(
  problems.length
    ? `FAILED own levels:\n  ${problems.join('\n  ')}`
    : `ok own levels: all ${mazes.length} came up in ${GAMES} games, on ${new Set([...seen.values()].flatMap((places) => [...places])).size} floors, every place can be reached; like upstream's at most to ${(most * 100).toFixed(1)}%`,
);
process.exit(problems.length ? 1 : 0);
