// SPDX-License-Identifier: GPL-2.0-or-later
//
// node questions.mjs <upstream source>: looks in the source for places where the
// game waits for the player that port/ask.cpp would not know. A new version of
// the game can add some; then ask.cpp has to learn them.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node questions.mjs <upstream source>');
  process.exit(2);
}
const problems = [];
const waits = {};
let calls = 0;
for (const dir of ['Main/Source', 'FeLib/Source'])
  for (const name of readdirSync(path.join(root, dir)).filter((file) => file.endsWith('.cpp'))) {
    const source = readFileSync(path.join(root, dir, name), 'latin1').replace(/\/\/.*$/gm, '');

    // game::AskForKeyPress has three uses, which ask.cpp tells apart by the text.
    for (const { index } of source.matchAll(/(?<!int game::)\bAskForKeyPress\(/g)) {
      const text = source.slice(index, source.indexOf(';', index)).replace(/\s+/g, ' ');
      const known =
        /any key/.test(text) || // goes on
        /direction key/.test(text) || // a direction
        /engrave a square, or inscribe/.test(text) || // a key of its own
        /\((Topic|fsAsk)\)$/.test(text); // KeyQuestion and DirectionQuestion; choosing a key for a command
      if (!known) problems.push(`${name}: ${text}`);
      calls++;
    }

    // game::KeyQuestion: as many keys as wrap_KeyQuestion passes on.
    for (const [call, count] of source.matchAll(/\bKeyQuestion\((?:[^()]|\([^()]*\))*?,\s*(\d+)\s*,\s*'/g))
      if (Number(count) > 16) problems.push(`${name}: ${call}`);

    const count = [...source.matchAll(/\b(?:GET_KEY|READ_KEY)\(/g)].length;
    if (count) waits[name] = count;
  }

// Where the game takes a key itself. Each of these is behind a function with one
// of the port's in front of it, or is known to write_ask() in another way.
const KNOWN = {
  'bugworkaround.cpp': 1, // AlertConfirmFixMsg
  'char.cpp': 2, // the player's command; a key that stops an action, which is no question
  'command.cpp': 1, // Go: asks in the line above the map
  'game.cpp': 3, // AskForKeyPress, PositionQuestion, KeyQuestion
  'feio.cpp': 8, // TextScreen, Menu, StringQuestion, NumberQuestion, ScrollBarQuestion, AlertConfirmMsg
  'felist.cpp': 1, // a list
  'specialkeys.cpp': 1, // the help window
};
for (const name of new Set([...Object.keys(waits), ...Object.keys(KNOWN)]))
  if (waits[name] !== KNOWN[name])
    problems.push(`${name}: takes a key in ${waits[name] ?? 0} places, known are ${KNOWN[name] ?? 0}`);

console.log(
  problems.length
    ? `FAILED questions:\n  ${problems.join('\n  ')}`
    : `ok every question is known to the port (${calls} that take a key)`,
);
process.exit(problems.length ? 1 : 0);
