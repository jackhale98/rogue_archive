// SPDX-License-Identifier: GPL-3.0-or-later
//
// node replay.mjs <native program>: plays the scripts of scripts/ and games
// played by chance with the native program and the WebAssembly build. Both have
// to ask the same, say the same and draw the same, to write the same files, and
// to take up each other's saved games.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileOf, loadFiles, play, ScriptHost } from './engine.mjs';
import { RandomHost, WinnerHost } from './random.mjs';

process.env.TZ = 'UTC';
const native = process.argv[2];
if (!native) {
  console.error('usage: node replay.mjs <native program>');
  process.exit(2);
}
const scripts = fileURLToPath(new URL('scripts/', import.meta.url));
const data = path.join(path.dirname(native), 'data');
const work = mkdtempSync(path.join(tmpdir(), 'umoria-replay-'));
const files = await loadFiles();
let homes = 0;
let failed = 0;

const ENDED = 'the script is over';

function playNative(lines, { seed, home = {}, program = native } = {}) {
  const directory = path.join(work, `home-${++homes}`);
  cpSync(data, directory, { recursive: true });
  for (const [name, bytes] of Object.entries(home)) writeFileSync(path.join(directory, name), bytes);
  const script = path.join(work, 'script.txt');
  writeFileSync(script, lines.map((line) => `${line}\n`).join(''));
  const run = spawnSync(program, [script, ...(seed ? ['-s', String(seed)] : [])], {
    cwd: directory,
    env: { ...process.env, HOME: directory },
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  const out = run.stdout.split('\n');
  const over = out.indexOf(ENDED);
  const file = (name) =>
    existsSync(path.join(directory, name)) ? readFileSync(path.join(directory, name)) : null;
  const result = {
    asks: out.filter((line) => line.startsWith('{')),
    levels: out.filter((line) => line.startsWith('level ')),
    end: run.status === 0 ? (over >= 0 ? 'over' : 'exit') : `${run.signal ?? run.status}: ${run.stderr}`,
    screen:
      over >= 0
        ? out
            .slice(over + 1)
            .join('\n')
            .trimEnd()
        : '',
    save: file('game.sav'),
    scores: file('scores.dat'),
    others: readdirSync(directory).filter((name) => name.endsWith('.txt')),
  };
  rmSync(directory, { recursive: true });
  return result;
}

const sumOf = (characters) => {
  let sum = 2166136261;
  for (const c of characters) sum = Math.imul(sum ^ c, 16777619) >>> 0;
  return sum;
};

async function playWasm(player, { seed, home } = {}) {
  const host = Array.isArray(player) ? new ScriptHost(player) : player;
  const levels = [];
  const level = host.level.bind(host);
  host.level = (characters, width, height) => {
    levels.push(`level ${width} ${height} ${sumOf(characters)}`);
    level(characters, width, height);
  };
  const { end, asks, module } = await play(files, host, { seed, home });
  return {
    asks,
    levels,
    end: end.over ? 'over' : end.exit === 0 ? 'exit' : JSON.stringify(end),
    screen: end.over ? host.screenText().trimEnd() : '',
    save: fileOf(module, 'game.sav'),
    scores: fileOf(module, 'scores.dat'),
    others: module.FS.readdir('/umoria').filter((name) => name.endsWith('.txt')),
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

const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));

function check(what, a, b) {
  const problems = [];
  if (!['over', 'exit'].includes(a.end) || a.end !== b.end) problems.push(`ended with ${a.end} and ${b.end}`);
  const at = a.asks.findIndex((ask, i) => ask !== b.asks[i]);
  if (at >= 0)
    problems.push(
      `differs at wait ${at + 1}:\n  ${differences(JSON.parse(a.asks[at]), JSON.parse(b.asks[at] ?? 'null')).join('\n  ')}\n`,
    );
  else if (a.asks.length !== b.asks.length) problems.push(`${a.asks.length} waits and ${b.asks.length}`);
  if (a.levels.join('\n') !== b.levels.join('\n')) problems.push('the maps differ');
  if (a.screen !== b.screen) problems.push('the screens differ');
  if (!same(a.save, b.save)) problems.push('the saved games differ');
  if (!same(a.scores, b.scores)) problems.push('the scores differ');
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
const known = { town: [42, 1, 2], questions: [5, 7, 1], continue: [] };
const unknown = readdirSync(scripts).filter((name) => !(path.basename(name, '.txt') in known));
if (unknown.length) throw new Error(`Not played: ${unknown.join(', ')}`);

const parsed = (asks) => asks.map((ask) => JSON.parse(ask));
/** The kinds of questions that were asked in both. */
const kinds = new Map();
for (const [name, seeds] of Object.entries(known))
  for (const seed of seeds) {
    const result = await playWasm(script(name), { seed });
    for (const { ask } of parsed(result.asks)) kinds.set(ask.kind, true);
    check(`${name}, seed ${seed}`, playNative(script(name), { seed }), result);
  }

// Saved games, in both directions: `town` ends with "save and quit".
const a = playNative(script('town'), { seed: 42 });
const b = await playWasm(script('town'), { seed: 42 });
const saved = (from) => ({ 'game.sav': from.save, 'scores.dat': from.scores });
const taken = (result) => result.asks.some((ask) => JSON.parse(ask).ask.kind === 'command');
check(
  'native save in WebAssembly',
  playNative(script('continue'), { seed: 9, home: saved(a) }),
  await playWasm(script('continue'), { seed: 9, home: saved(a) }),
);
{
  const first = await playWasm(script('continue'), { seed: 9, home: saved(b) });
  check('WebAssembly save in native', first, playNative(script('continue'), { seed: 9, home: saved(b) }));
  expect('the saved game goes on', taken(first) && first.asks.length > 5);
}

// Games played by chance. The native program then plays the same keys.
let deaths = 0;
let deepest = 0;
for (const { seed, wizard } of [
  ...[4, 5, 6, 7, 9, 13, 14, 15].map((seed) => ({ seed, wizard: false })),
  ...[1, 6, 7, 8, 9, 11, 12, 16, 17, 18].map((seed) => ({ seed, wizard: true })),
]) {
  const host = new RandomHost(seed, 3000, { wizard });
  const result = await playWasm(host, { seed });
  for (const kind of host.kinds.keys()) kinds.set(kind, true);
  if (result.asks.some((ask) => ask.includes('"dead":true'))) deaths++;
  for (const ask of result.asks) deepest = Math.max(deepest, Number(/"depth":(\d+)/.exec(ask)?.[1] ?? 0));
  const name = `seed ${seed}${wizard ? ', as a wizard' : ''}`;
  check(`by chance, ${name}`, playNative(host.played, { seed }), result);

  // Keeping the game while it waits must change nothing.
  const without = playNative(host.played, { seed, program: `${native}-unkept` });
  const saved = result.end === 'exit' ? {} : { save: null };
  check(
    `the same without keeping it, ${name}`,
    { ...without, ...saved },
    { ...result, ...saved, asks: result.asks.map((ask) => ask.replace(',"kept":true', '')) },
  );
  // And from the file that is kept the game goes on.
  if (result.end === 'over' && result.save) {
    const on = await playWasm([' ', ' ', '\\e', '\\e', '\\e'], { home: { 'game.sav': result.save } });
    expect(`the kept game of seed ${seed} goes on`, taken(on));
  }
}
expect(`${deaths} deaths, level ${deepest} reached`, deaths > 3 && deepest > 20);

// The page can end at any wait. Then the game has to be there as it was.
const cut = async (host, seed, at) => (await playWasm(host.played.slice(0, at), { seed })).save;
{
  const host = new RandomHost(6, 3000, {});
  const waits = parsed((await playWasm(host, { seed: 6 })).asks);
  const tomb = waits.findIndex(({ ask }) => ask.about === 'record');
  const again = await playWasm([' ', ' ', ' ', ' '], { home: { 'game.sav': await cut(host, 6, tomb) } });
  expect(
    'someone whose page ended at the tomb is buried again',
    tomb > 0 && parsed(again.asks).some(({ ask, dead }) => dead && ask.about === 'record'),
  );
}
{
  const WINNER = 5; // not everyone wins
  const host = new WinnerHost(WINNER);
  const result = await playWasm(host, { seed: WINNER });
  for (const kind of host.kinds.keys()) kinds.set(kind, true);
  check('the Balrog is slain', playNative(host.played, { seed: WINNER }), result);
  const waits = parsed(result.asks);
  const won = waits.findIndex(({ ask, status }) => status?.winner && ask.kind === 'command');
  const crowned = waits.findIndex(({ ask }) => ask.kind === 'crown');
  for (const [what, at] of Object.entries({ 'after the Balrog': won, 'at the crown': crowned })) {
    const again = await playWasm([' ', ' ', '\\e', '\\e', '\\e'], {
      home: { 'game.sav': await cut(host, WINNER, at) },
    });
    const last = parsed(again.asks).at(-1);
    expect(
      `a winner whose page ended ${what} goes on`,
      at > 0 && last.ask.kind === 'command' && last.status.winner,
    );
  }
}

// Every kind of question was asked, so its data is alike in both programs.
const KINDS =
  'book character command count create crown direction file gear haggle item key learn look map messages more notice options recall record ring scores spell splash store symbol text ware yesno'.split(
    ' ',
  );
const missing = KINDS.filter((kind) => !kinds.has(kind));
const others = [...kinds.keys()].filter((kind) => !KINDS.includes(kind));
expect(
  `${KINDS.length} kinds of questions${missing.length || others.length ? `, not asked: ${missing}, not known: ${others}` : ''}`,
  !missing.length && !others.length,
);

rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
