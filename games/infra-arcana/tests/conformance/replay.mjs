// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Plays the same games in the native build and in the WebAssembly build
// (host-replay.cpp) and compares everything both wrote: each screen's drawing,
// what the page is told about it, the random numbers.
//
//   node replay.mjs <harness directory>
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const harness = path.resolve(process.argv[2]);
const scenarios = JSON.parse(readFileSync(new URL('scenarios.json', import.meta.url), 'utf8'));
const builds = {
  native: { command: path.join(harness, 'ia-replay'), args: [] },
  wasm: { command: process.execPath, args: [path.join(harness, 'ia-replay.cjs')] },
};

let failed = 0;

/** Plays in an own directory; `from` is another run whose user files it starts with. */
function play(build, name, args, from) {
  const dir = path.join(harness, 'run', name, build);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(path.join(harness, 'data'), dir, { recursive: true });
  if (from) cpSync(path.join(from, 'user'), path.join(dir, 'user'), { recursive: true });
  const { command, args: own } = builds[build];
  const result = spawnSync(command, [...own, ...args], {
    cwd: dir,
    encoding: 'latin1',
    maxBuffer: 1 << 30,
    env: { ...process.env, TZ: 'UTC' },
  });
  const out = result.stdout;
  if (result.status !== 0) {
    failed++;
    console.log(`FAIL ${name}: the ${build} build ended with ${result.signal ?? result.status}`);
    console.log(result.stderr.slice(-1000));
  }
  writeFileSync(path.join(dir, 'trace.txt'), out);
  return { dir, lines: comparable(out) };
}

// An item's id is its address, and a finished game has the time in its name.
function comparable(out) {
  return out
    .replace(/"id":-?\d+/g, '"id":0')
    .replace(/\d{4}-\d\d-\d\d[ _]\d\d[:_-]\d\d([:_-]\d\d)?/g, 'TIME')
    .split('\n');
}

function compare(name, a, b) {
  const at = a.findIndex((line, i) => line !== b[i]);
  if (at < 0 && a.length === b.length) {
    const count = (what) => a.filter((line) => line.startsWith(what)).length;
    const what = count('bot') ? `${count('bot')} turns` : `${count('wait')} screens`;
    console.log(`ok   ${name}: ${what} the same`);
    return;
  }
  failed++;
  const i = at < 0 ? Math.min(a.length, b.length) : at;
  console.log(`FAIL ${name}: differs at line ${i + 1} of ${a.length}/${b.length}`);
  const from = Math.max(0, [...(a[i] ?? '')].findIndex((c, k) => c !== b[i]?.[k]) - 80);
  console.log(`  native ${a[i]?.slice(from, from + 240)}`);
  console.log(`  wasm   ${b[i]?.slice(from, from + 240)}`);
}

function userFiles(dir) {
  const user = path.join(dir, 'user');
  if (!existsSync(user)) return {};
  return Object.fromEntries(readdirSync(user).map((name) => [name, readFileSync(path.join(user, name))]));
}

for (const scenario of scenarios) {
  const args = ['--seed', String(scenario.seed)];
  if (scenario.monkey) args.push('--monkey', String(scenario.monkey));
  if (scenario.botTurns) args.push('--bot-turns', String(scenario.botTurns));
  if (scenario.events) {
    const file = path.join(harness, `${scenario.name}.events`);
    writeFileSync(file, scenario.events.join('\n') + '\n');
    args.push('--events', file);
  }
  const native = play('native', scenario.name, args);
  const wasm = play('wasm', scenario.name, args);
  compare(scenario.name, native.lines, wasm.lines);
  for (const text of scenario.expect ?? []) {
    if (wasm.lines.some((line) => line.includes(text))) continue;
    failed++;
    console.log(`FAIL ${scenario.name}: never showed ${JSON.stringify(text)}`);
  }

  // The save is the same file in both builds, and each loads the other's.
  if (scenario.save) {
    const [a, b] = [userFiles(native.dir), userFiles(wasm.dir)];
    if (!a.save?.length || !a.save.equals(b.save)) {
      failed++;
      console.log(`FAIL ${scenario.name}: the saves differ (${a.save?.length} and ${b.save?.length} bytes)`);
    } else {
      console.log(`ok   ${scenario.name}: the save is the same file (${a.save.length} bytes)`);
    }
    const file = path.join(harness, `${scenario.name}-load.events`);
    writeFileSync(file, scenario.save.join('\n') + '\n');
    const load = ['--seed', '99', '--events', file];
    compare(
      `${scenario.name}, loaded by the other build`,
      play('native', `${scenario.name}-load`, load, wasm.dir).lines,
      play('wasm', `${scenario.name}-load`, load, native.dir).lines,
    );
  }
}

if (failed) {
  console.error(`${failed} replay checks failed`);
  process.exit(1);
}
