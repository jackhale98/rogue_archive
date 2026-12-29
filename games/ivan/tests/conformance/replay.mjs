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
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyOut, loadFiles, play, playHost } from './engine.mjs';
import { RandomHost } from './random.mjs';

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

/** The fields in which two waits differ, with both values. */
function differences(a, b, at = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object')
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
      differences(a[key], b[key], `${at}.${key}`),
    );
  return [`${at}: ${JSON.stringify(a)?.slice(0, 200)} and ${JSON.stringify(b)?.slice(0, 200)}`];
}

function check(what, a, b, pictures = true) {
  const problems = [];
  if (a.end !== 'over' || b.end !== 'over') problems.push(`ended with ${a.end} and ${b.end}`);
  const at = a.asks.findIndex((ask, i) => ask !== b.asks[i]);
  if (at >= 0)
    problems.push(
      `differs at wait ${at + 1}:\n  ${differences(JSON.parse(a.asks[at]), JSON.parse(b.asks[at] ?? 'null')).join('\n  ')}\n`,
    );
  else if (a.asks.length !== b.asks.length) problems.push(`${a.asks.length} waits and ${b.asks.length}`);
  if (pictures && (!a.picture || !b.picture || !a.picture.equals(b.picture)))
    problems.push('the pictures differ');
  if (problems.length) failed++;
  console.log(
    problems.length ? `FAILED ${what}: ${problems.join('; ')}` : `ok ${what} (${a.asks.length} waits)`,
  );
}

const script = (name) => path.join(scripts, `${name}.txt`);
const unknown = readdirSync(scripts).filter(
  (name) =>
    !['village', 'worldmap', 'explore', 'questions', 'farewell', 'continue'].includes(
      path.basename(name, '.txt'),
    ),
);
if (unknown.length) throw new Error(`Not played: ${unknown.join(', ')}`);

for (const name of ['village', 'worldmap', 'explore', 'questions', 'farewell'])
  for (const seed of [1, 2, 3, 6, 8])
    check(`${name}, seed ${seed}`, playNative(script(name), seed), await playWasm(script(name), seed));

// On the world map an item's page has only what the game allows there (patches/0002).
{
  const offered = playNative(script('worldmap'), 1)
    .asks.map((json) => JSON.parse(json))
    .filter(({ ask, status }) => ask.kind === 'list' && status?.place === 'Wilderness')
    .flatMap(({ ask }) => ask.entries.filter(({ pick }) => pick !== undefined).map(({ text }) => text));
  const wrong = offered.filter((text) => /throw|zap|read|offer|inscribe/.test(text));
  const right = offered.some((text) => /drop/.test(text));
  if (wrong.length || !right) failed++;
  console.log(
    `${wrong.length || !right ? 'FAILED' : 'ok'} items on the world map: ${[...new Set(offered)].join(', ')}`,
  );
}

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

// Files of a game that stopped while it changed the level: it asks which to take.
{
  const saves = path.join(a, 'ivan/Save');
  for (const name of readdirSync(saves))
    cpSync(path.join(saves, name), path.join(saves, `${name}.bkp`), { recursive: true });
  const both = [];
  for (const answer of ['y', 'n']) {
    const played = path.join(work, 'backup.txt');
    writeFileSync(played, `pick 1\npick 0\nkey '${answer}'\nkey 'i'\n`);
    both.push(playNative(played, 9, a));
    check(`a saved game with a backup, ${answer}`, both.at(-1), await playWasm(played, 9, a), false);
  }
  for (const { asks } of both)
    if (JSON.parse(asks[2]).ask.kind !== 'alert' || !asks[3].includes('Game loaded successfully'))
      throw new Error('The game with a backup was not asked about, or not loaded.');
}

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

// Games played by chance, some of them through several deaths. "'g' to continue"
// is left out: the game offers it if a new level lies in memory where the last
// one was, and this player never takes it.
const offered = (json) => {
  const ask = JSON.parse(json.replace(", 'g' to continue", ''));
  if (ask.scene) delete ask.scene.ways.on;
  return JSON.stringify(ask);
};
let deaths = 0;
for (const seed of [1, 2, 3, 4, 5, 9, 34, 36]) {
  const host = new RandomHost(seed, 1500);
  // A trap in the engine ends the test here, with its name and place.
  const { end, asks } = await playHost(files, host);
  deaths += host.deaths;
  const played = path.join(work, 'random.txt');
  writeFileSync(played, `${host.played.join('\n')}\n`);
  const other = playNative(played, seed);
  check(
    `by chance, seed ${seed}, ${host.deaths} deaths`,
    { ...other, asks: other.asks.map(offered) },
    { asks: asks.map(offered), end: end.over ? 'over' : JSON.stringify(end) },
    false,
  );
}
if (!deaths) throw new Error('Nobody died.');

rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
