// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Puts the port's own words in place of some of upstream's (data/own-text):
 *
 *   node own-text.mjs apply <upstream source>
 *   node own-text.mjs make <upstream source> <the same, edited>   > data/own-text
 *
 * It does what a patch does, but the list says which lines go only by their
 * place and a hash. A patch would repeat them, and they are left out because
 * this project may not hand them on (docs/games/nlarn-feasibility.md).
 *
 * An entry is a line "@ <file> <first line> <how many> <hash>" and the new
 * lines, each after a "+". With a newer upstream (a canary run) the lines are
 * looked for where they are now; `--lenient` reports what is gone and goes on.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, exit, stderr, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';

const LIST = new URL('../data/own-text', import.meta.url);

export const hash = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 20);

export function parse(text) {
  const entries = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('@ ')) {
      const [, file, first, count, digest] = line.split(' ');
      entries.push({ file, first: Number(first), count: Number(count), digest, lines: [] });
    } else if (line.startsWith('+')) entries.at(-1).lines.push(line.slice(1));
    else if (line !== '' && !line.startsWith('#')) throw new Error(`unknown line: ${line}`);
  }
  return entries;
}

/** The file with its entries applied, and those whose lines are not there. */
export function replace(source, entries) {
  const lines = source.split('\n');
  const missing = [];
  // From the end, so that the places of the others stay right.
  for (const entry of [...entries].sort((a, b) => b.first - a.first)) {
    const is = (at) => hash(lines.slice(at, at + entry.count)) === entry.digest;
    let at = entry.first - 1;
    if (!is(at)) at = lines.findIndex((_, i) => i + entry.count <= lines.length && is(i));
    if (at < 0) missing.push(entry);
    else lines.splice(at, entry.count, ...entry.lines);
  }
  return { text: lines.join('\n'), missing };
}

function apply(tree, lenient) {
  const files = Map.groupBy(parse(readFileSync(LIST, 'utf8')), ({ file }) => file);
  let gone = 0;
  for (const [file, entries] of files) {
    const path = join(tree, file);
    const { text, missing } = replace(readFileSync(path, 'utf8'), entries);
    for (const { first, count } of missing)
      stderr.write(`${file}: lines ${first} to ${first + count - 1} of the pinned version are not there\n`);
    gone += missing.length;
    writeFileSync(path, text);
  }
  if (gone > 0 && !lenient) exit(1);
}

function make(before, after) {
  let diff;
  try {
    diff = execFileSync(
      'git',
      ['diff', '--no-index', '--no-color', '-U0', '--inter-hunk-context=6', before, after],
      {
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      },
    );
  } catch (error) {
    // One when they differ.
    if (error.status !== 1) throw error;
    diff = error.stdout;
  }
  const out = [];
  let file = '';
  let old = [];
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) {
      file = line.slice(4).split(before.replace(/^\//, '')).at(-1).replace(/^\//, '');
      old = readFileSync(join(before, file), 'utf8').split('\n');
    } else if (line.startsWith('@@ ')) {
      const [, first, count = '1'] = /^@@ -(\d+)(?:,(\d+))? /.exec(line);
      if (count === '0') throw new Error(`${file}:${first}: only adds lines, which a patch can do`);
      const gone = old.slice(Number(first) - 1, Number(first) - 1 + Number(count));
      out.push(`@ ${file} ${first} ${count} ${hash(gone)}`);
    } else if (line.startsWith('+') && !line.startsWith('+++ ')) out.push(line);
    // Lines between two changes that are close stay as they are.
    else if (line.startsWith(' ')) out.push(`+${line.slice(1)}`);
  }
  stdout.write(`${out.join('\n')}\n`);
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = argv.slice(2);
  const paths = rest.filter((word) => !word.startsWith('--'));
  if (command === 'apply' && paths.length === 1) apply(paths[0], rest.includes('--lenient'));
  else if (command === 'make' && paths.length === 2) make(...paths);
  else {
    stderr.write('usage: own-text.mjs apply <source> [--lenient] | make <source> <edited source>\n');
    exit(2);
  }
}
