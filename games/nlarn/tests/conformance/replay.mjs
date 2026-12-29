// SPDX-License-Identifier: GPL-3.0-or-later
//
// node replay.mjs <native program>: plays the scripts of scripts/ and games
// played by chance with the native program and the WebAssembly build. Both have
// to ask the same, say the same and draw the same, to write the same files, and
// to take up each other's saved games.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { fileOf, lineForNative, loadFiles, play, ScriptHost } from './engine.mjs';
import { RandomHost, TourHost, WinnerHost } from './players.mjs';

process.env.TZ = 'UTC';
const native = process.argv[2];
if (!native) {
  console.error('usage: node replay.mjs <native program>');
  process.exit(2);
}
const scripts = fileURLToPath(new URL('scripts/', import.meta.url));
const data = path.join(path.dirname(native), 'data');
const work = mkdtempSync(path.join(tmpdir(), 'nlarn-replay-'));
const files = await loadFiles();
let homes = 0;
let failed = 0;

const ENDED = 'the script is over';

/** What is in a saved game. The packed bytes may differ from one zlib to another. */
const contents = (save) => (save ? gunzipSync(save).toString() : null);

function playNative(lines, { seed = 1, home = {}, name = 'Ann', program = native } = {}) {
  const directory = path.join(work, `home-${++homes}`);
  const user = path.join(directory, 'user');
  mkdirSync(user, { recursive: true });
  for (const [file, bytes] of Object.entries(home)) writeFileSync(path.join(user, file), bytes);
  const script = path.join(work, 'script.txt');
  writeFileSync(script, lines.map((line) => `${lineForNative(line)}\n`).join(''));
  const run = spawnSync(
    program,
    [script, data, user, String(seed), 'nlarn.sav' in home ? '--resume' : name],
    { env: { ...process.env, HOME: directory }, encoding: 'utf8', maxBuffer: 1 << 30 },
  );
  const out = run.stdout.split('\n');
  const over = out.indexOf(ENDED);
  const file = (name) => (existsSync(path.join(user, name)) ? readFileSync(path.join(user, name)) : null);
  const result = {
    asks: out.filter((line) => line.startsWith('{')),
    maps: out.filter((line) => line.startsWith('map ')),
    end: run.status === 0 ? (over >= 0 ? 'over' : 'exit') : `${run.signal ?? run.status}: ${run.stderr}`,
    screen:
      over >= 0
        ? out
            .slice(over + 1)
            .map((line) => line.trimEnd())
            .join('\n')
            .trimEnd()
        : '',
    bytes: file('nlarn.sav'),
    save: contents(file('nlarn.sav')),
    scores: contents(file('highscores')),
    settings: file('nlarn.ini')?.toString() ?? null,
    others: readdirSync(directory).filter((name) => name !== 'user'),
  };
  rmSync(directory, { recursive: true });
  return result;
}

const sumOf = (cells) => {
  let sum = 2166136261;
  for (const c of cells) sum = Math.imul(sum ^ c, 16777619) >>> 0;
  return sum;
};

async function playWasm(player, { seed = 1, home, name } = {}) {
  const host = Array.isArray(player) ? new ScriptHost(player, { seed }) : player;
  const maps = [];
  const map = host.map.bind(host);
  host.map = (cells, columns, lines) => {
    maps.push(`map ${sumOf(cells)}`);
    map(cells, columns, lines);
  };
  const { end, asks, module } = await play(files, host, { home, name });
  return {
    asks,
    maps,
    end: end.over ? 'over' : end.exit === 0 ? 'exit' : JSON.stringify(end),
    screen: end.over ? host.screenText().trimEnd() : '',
    bytes: fileOf(module, 'nlarn.sav'),
    save: contents(fileOf(module, 'nlarn.sav')),
    scores: contents(fileOf(module, 'highscores')),
    settings: fileOf(module, 'nlarn.ini')?.toString() ?? null,
    others: module.FS.readdir('/memorials').filter((name) => !name.startsWith('.')),
  };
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

function check(what, a, b) {
  const problems = [];
  if (!['over', 'exit'].includes(a.end) || a.end !== b.end) problems.push(`ended with ${a.end} and ${b.end}`);
  const at = a.asks.findIndex((ask, i) => ask !== b.asks[i]);
  if (at >= 0)
    problems.push(
      `differs at wait ${at + 1}:\n  ${differences(JSON.parse(a.asks[at]), JSON.parse(b.asks[at] ?? 'null')).join('\n  ')}\n`,
    );
  else if (a.asks.length !== b.asks.length) problems.push(`${a.asks.length} waits and ${b.asks.length}`);
  if (a.maps.join('\n') !== b.maps.join('\n')) problems.push('the maps differ');
  if (a.screen !== b.screen) problems.push('the screens differ');
  for (const [file, what] of [
    ['save', 'the saved games'],
    ['scores', 'the scores'],
  ])
    if (a[file] !== b[file])
      problems.push(
        `${what} differ: ${differences(JSON.parse(a[file]), JSON.parse(b[file])).slice(0, 8).join('\n  ')}`,
      );
  if (a.settings !== b.settings) problems.push('the settings differ');
  if (a.others.join() !== b.others.join()) problems.push(`other files: ${a.others} and ${b.others}`);
  if (problems.length) failed++;
  console.log(
    problems.length ? `FAILED ${what}: ${problems.join('; ')}` : `ok ${what} (${a.asks.length} waits)`,
  );
}

function expect(what, right) {
  if (!right) failed++;
  console.log(`${right ? 'ok' : 'FAILED'} ${what}`);
}

const script = (name) =>
  readFileSync(path.join(scripts, `${name}.txt`), 'utf8')
    .replace(/\n$/, '')
    .split('\n');
const known = { town: [42, 1, 2] };
const unknown = readdirSync(scripts).filter((name) => !(path.basename(name, '.txt') in known));
if (unknown.length) throw new Error(`Not played: ${unknown.join(', ')}`);

const parsed = (asks) => asks.map((ask) => JSON.parse(ask));
/** The kinds of questions that were asked in both. */
const kinds = new Set();
const count = (asks) => parsed(asks).forEach(({ ask }) => kinds.add(ask.kind));
const quiet = (asks) => asks.map((ask) => ask.replace(',"kept":true', ''));
/** What the player sees of the game, without what is only said once. */
const seen = ({ status, scene }) => JSON.stringify({ status, scene });

for (const [name, seeds] of Object.entries(known))
  for (const seed of seeds) {
    const result = await playWasm(script(name), { seed });
    count(result.asks);
    check(`${name}, seed ${seed}`, playNative(script(name), { seed }), result);
  }
for (const seed of [1, 2, 5]) {
  const host = new TourHost(seed);
  const result = await playWasm(host, { seed });
  count(result.asks);
  check(`the tour, seed ${seed}`, playNative(host.played, { seed }), result);
}

// Saved games, in both directions: `town` ends with "save and quit".
const ON = [' ', 'i', '\\e', 's', 's', '6', 'i', '\\e', '@keep', '^S'];
const a = playNative(script('town'), { seed: 42 });
const b = await playWasm(script('town'), { seed: 42 });
for (const [what, { bytes, scores, settings }] of Object.entries({ native: a, WebAssembly: b })) {
  const home = { 'nlarn.sav': bytes, 'nlarn.ini': settings, ...(scores ? { highscores: scores } : {}) };
  const result = await playWasm(ON, { seed: 9, home });
  check(`the ${what} save in both programs`, playNative(ON, { seed: 9, home }), result);
  const [first] = parsed(result.asks).filter(({ ask }) => ask.kind === 'command');
  expect(
    'it goes on where it ended',
    first !== undefined &&
      seen(first) === seen(parsed(b.asks).findLast(({ ask }) => ask.kind === 'command')) &&
      result.asks.length > 6,
  );
}

// Games played by chance. The native program then plays the same.
let deaths = 0;
let deepest = 0;
for (const { seed, wizard } of [
  ...[1, 3, 5, 11, 12, 14].map((seed) => ({ seed, wizard: false })),
  ...[1, 3, 8, 10, 20].map((seed) => ({ seed, wizard: true })),
]) {
  const host = new RandomHost(seed, 2500, { wizard });
  const result = await playWasm(host, { seed });
  count(result.asks);
  if (result.asks.some((ask) => ask.includes('"dead":true'))) deaths++;
  for (const ask of result.asks) deepest = Math.max(deepest, Number(/"deepest":(\d+)/.exec(ask)?.[1] ?? 0));
  const name = `seed ${seed}${wizard ? ', as a wizard' : ''}`;
  check(`by chance, ${name}`, playNative(host.played, { seed }), result);

  // Keeping the game while it waits must change nothing.
  const without = playNative(host.played, { seed, program: `${native}-unkept` });
  const saved = result.end === 'exit' ? {} : { save: null };
  check(
    `the same without keeping it, ${name}`,
    { ...without, ...saved, asks: quiet(without.asks) },
    { ...result, ...saved, asks: quiet(result.asks) },
  );
  // And from what was kept last the game goes on as it was.
  // (The game itself saves on the stairs, too, before the turn is over.)
  const kept = parsed(result.asks).findLastIndex((ask, i) => ask.kept && host.played[i - 1] === '@keep');
  if (kept > 0) {
    const { bytes } = await playWasm(host.played.slice(0, kept), { seed });
    const again = await playWasm(['s'], { seed: 3, home: { 'nlarn.sav': bytes } });
    const [first] = parsed(again.asks);
    const before = JSON.parse(result.asks[kept]);
    // Who is in view is found out when the player is back on the map.
    if (before.ask.kind !== 'command') for (const ask of [before, first]) if (ask) delete ask.scene.monsters;
    // The game does not save which spell was cast last.
    delete before.scene.lastSpell;
    const other = first ? differences(JSON.parse(seen(before)), JSON.parse(seen(first))) : ['nothing'];
    expect(
      `the game of seed ${seed} goes on from what was kept at turn ${before.status.turn}${other.length ? `: ${other.slice(0, 4).join('; ')}` : ''}`,
      other.length === 0 && again.end === 'over',
    );
  }
}
expect(`${deaths} deaths, floor ${deepest} reached`, deaths > 3 && deepest >= 11);

// The game is won: the potion from the bottom of the volcano brought home.
for (const seed of [1, 2, 3]) {
  const host = new WinnerHost(seed);
  const result = await playWasm(host, { seed });
  count(result.asks);
  check(`the daughter is saved, seed ${seed}`, playNative(host.played, { seed }), result);
  expect(
    'the next game is harder',
    parsed(result.asks).some(({ ask }) => ask.title === 'You saved your daughter!') &&
      /^difficulty=1$/m.test(result.settings) &&
      result.bytes === null,
  );
}

// Every kind of question was asked, so its data is alike in both programs.
const KINDS =
  'command count direction history list menu message monsters pickup position run spells text yesno'.split(
    ' ',
  );
const missing = KINDS.filter((kind) => !kinds.has(kind));
const others = [...kinds].filter((kind) => !KINDS.includes(kind));
expect(
  `${KINDS.length} kinds of questions${missing.length || others.length ? `, not asked: ${missing}, not known: ${others}` : ''}`,
  !missing.length && !others.length,
);

rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
