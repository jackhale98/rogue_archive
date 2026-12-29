// SPDX-License-Identifier: GPL-2.0-or-later
//
// node replay.mjs <native program>: plays the scripts of scripts/ with the
// native program and the WebAssembly build. Both have to ask the same, say the
// same and draw the same, and to take up each other's saved games.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyOut, loadFiles, play } from './engine.mjs';

process.env.TZ = 'UTC';
const native = process.argv[2];
if (!native) {
  console.error('usage: node replay.mjs <native program>');
  process.exit(2);
}
const scripts = fileURLToPath(new URL('scripts/', import.meta.url));
const work = mkdtempSync(path.join(tmpdir(), 'ivan-replay-'));
const files = await loadFiles();
let homes = 0;
let failed = 0;

function newHome(from) {
  const home = path.join(work, `home-${++homes}`);
  mkdirSync(home);
  if (!from) return home;
  cpSync(from, home, { recursive: true });
  // The game lists its saved games with their dates.
  const date = new Date('2024-02-29T12:00:00Z');
  for (const name of readdirSync(home, { recursive: true })) utimesSync(path.join(home, name), date, date);
  return home;
}

function playNative(script, seed, from) {
  const home = newHome(from);
  const picture = path.join(work, 'picture.ppm');
  rmSync(picture, { force: true });
  const run = spawnSync(native, [script, home], {
    cwd: work,
    env: { ...process.env, IVAN_SEED: String(seed) },
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  const lines = run.stdout.trimEnd().split('\n');
  const end = lines.pop();
  return {
    home,
    asks: lines.filter((line) => line.startsWith('{')),
    end: run.status === 0 && end === 'the script is over' ? 'over' : `${run.signal ?? run.status}: ${end}`,
    picture: existsSync(picture) ? readFileSync(picture) : null,
  };
}

async function playWasm(script, seed, from, edit = (lines) => lines) {
  const home = newHome(from);
  let picture = null;
  const lines = edit(readFileSync(script, 'utf8').split('\n'));
  const { end, asks, module } = await play(files, lines, {
    home,
    seed,
    onShot: (_name, host) => {
      picture = Buffer.concat([
        Buffer.from(`P6 ${host.width} ${host.height} 255\n`),
        Buffer.from(host.picture.filter((_, i) => i % 4 !== 3)),
      ]);
    },
  });
  copyOut(module.FS, '/save', home);
  return { home, asks, end: end.over ? 'over' : JSON.stringify(end), picture };
}

function check(what, a, b) {
  const problems = [];
  if (a.end !== 'over' || b.end !== 'over') problems.push(`ended with ${a.end} and ${b.end}`);
  const at = a.asks.findIndex((ask, i) => ask !== b.asks[i]);
  if (at >= 0 || a.asks.length !== b.asks.length)
    problems.push(
      `differs at wait ${at < 0 ? b.asks.length : at + 1}:\n  ${a.asks[at]?.slice(0, 600)}\n  ${b.asks[at]?.slice(0, 600)}`,
    );
  if (!a.picture || !b.picture || !a.picture.equals(b.picture)) problems.push('the pictures differ');
  if (problems.length) failed++;
  console.log(
    problems.length ? `FAILED ${what}: ${problems.join('; ')}` : `ok ${what} (${a.asks.length} waits)`,
  );
}

const script = (name) => path.join(scripts, `${name}.txt`);
const unknown = readdirSync(scripts).filter(
  (name) =>
    !['village', 'explore', 'questions', 'farewell', 'continue'].includes(path.basename(name, '.txt')),
);
if (unknown.length) throw new Error(`Not played: ${unknown.join(', ')}`);

for (const name of ['village', 'explore', 'questions', 'farewell'])
  for (const seed of [1, 2, 3, 6, 8])
    check(`${name}, seed ${seed}`, playNative(script(name), seed), await playWasm(script(name), seed));

// The village script ends with a saved game.
const a = playNative(script('village'), 4).home;
const b = (await playWasm(script('village'), 4)).home;
const first = playNative(script('continue'), 9, a);
if (!first.asks.some((ask) => ask.includes('Game loaded successfully')))
  throw new Error('The saved game was not loaded.');
check('native save in WebAssembly', first, await playWasm(script('continue'), 9, a));
check('WebAssembly save in native', first, playNative(script('continue'), 9, b));

// The exploring script stops in the middle of a game that was only kept: the
// game's own list of saved games offers that as well.
const kept = (await playWasm(script('explore'), 4)).home;
const taken = playNative(script('continue'), 9, kept);
if (!taken.asks.some((ask) => ask.includes('Game loaded successfully')))
  throw new Error('The kept game was not loaded.');
check('a game that was only kept', taken, await playWasm(script('continue'), 9, kept));

// Keeping the game while it waits (EV_KEEP) must not change it. A key that
// means nothing takes the place of `keep`, because an event takes time.
for (const seed of [1, 2])
  check(
    `keeping the game, seed ${seed}`,
    await playWasm(script('explore'), seed),
    await playWasm(script('explore'), seed, undefined, (lines) =>
      lines.map((line) => (line === 'keep' ? 'key 0' : line)),
    ),
  );

rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
