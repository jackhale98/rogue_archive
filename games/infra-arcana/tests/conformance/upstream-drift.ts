// SPDX-License-Identifier: AGPL-3.0-or-later
// Upstream drift: the upstream files the port stands in for, reads or copies
// from, by SHA-256 (drift.json). When upstream changes one, this names it and
// what to look at again; after that, `--update` records the new hashes.
//
// Usage: IA_SRC=<upstream checkout> node --experimental-strip-types upstream-drift.ts [--update]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface Entry {
  sha256: string;
  review: string;
}

const root = process.env.IA_SRC;
if (!root) throw new Error('IA_SRC is not set');
const recordPath = new URL('./drift.json', import.meta.url);
const record = JSON.parse(readFileSync(recordPath, 'utf8')) as Record<string, Entry>;

const changed: string[] = [];
for (const [file, entry] of Object.entries(record)) {
  const path = join(root, file);
  const sha256 = existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : 'missing';
  if (sha256 === entry.sha256) continue;
  changed.push(`${file} (${sha256 === 'missing' ? 'removed' : 'changed'}): ${entry.review}`);
  entry.sha256 = sha256;
}
if (process.argv.includes('--update')) {
  writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  console.log(changed.length ? `Recorded ${changed.length} new hashes.` : 'No drift.');
} else if (changed.length) {
  console.error(`Upstream drift: look at these again, then run with --update\n- ${changed.join('\n- ')}`);
  process.exit(1);
} else {
  console.log(`No upstream drift: ${Object.keys(record).length} files the port relies on are unchanged.`);
}
