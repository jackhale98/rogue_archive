// SPDX-License-Identifier: GPL-2.0-or-later
//
// node upstream-drift.mjs <upstream checkout> [--update]: the upstream files
// the port stands in for or repeats something of, as SHA-256 (drift.json). A
// new version of the game that changes one of them is told here with what to
// look at again; `--update` then writes down the new ones.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [source, update] = process.argv.slice(2);
if (!source) {
  console.error('usage: node upstream-drift.mjs <upstream checkout> [--update]');
  process.exit(2);
}
const list = new URL('./drift.json', import.meta.url);
const known = JSON.parse(readFileSync(list, 'utf8'));
const problems = [];
for (const [file, entry] of Object.entries(known)) {
  let sha256 = 'missing';
  try {
    // As upstream has it: the files on disk have the port's patches.
    const text = execFileSync('git', ['-C', source, 'show', `HEAD:${file}`], {
      maxBuffer: 1 << 26,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    sha256 = createHash('sha256').update(text).digest('hex');
  } catch {
    // Not in this version.
  }
  if (sha256 !== entry.sha256)
    problems.push(`${file} is ${sha256 === 'missing' ? 'gone' : 'another'}. Look again at ${entry.review}.`);
  entry.sha256 = sha256;
}
if (update === '--update') {
  writeFileSync(list, `${JSON.stringify(known, null, 2)}\n`);
  console.log(`Written: ${problems.length} changed.`);
  process.exit(0);
}
console.log(
  problems.length
    ? `FAILED upstream drift:\n  ${problems.join('\n  ')}`
    : `ok ${Object.keys(known).length} upstream files are the ones the port was written against`,
);
process.exit(problems.length ? 1 : 0);
