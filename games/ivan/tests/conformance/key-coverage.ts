// SPDX-License-Identifier: GPL-2.0-or-later
//
// node --experimental-strip-types key-coverage.ts <upstream source>: every
// command of the game can be given on a page without a keyboard, with the key
// the game itself has for it; and the words the adapter goes by are still in
// the source. A new version of the game that adds a command or renames an
// option fails here, before a player finds out.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { commandEvents, COMMANDS, KEY, PALETTE } from '../../adapter/input.ts';
import { MAIN_MENU, NO_USE, TITLES } from '../../adapter/sheets.ts';

const root = process.argv[2];
if (!root) {
  console.error('usage: node --experimental-strip-types key-coverage.ts <upstream source>');
  process.exit(2);
}
const read = (file: string) => readFileSync(path.join(root, file), 'latin1');
const problems: string[] = [];

/** Commands that are not offered, and why. */
const LEFT_OUT: Record<string, string> = {
  Z: 'switches to the picture in 3D, which this build does not have (PORTING.md)',
  '`': 'a console for developers: without the wizard mode it only has Help',
};

const table = read('Main/Source/command.cpp')
  .replace(/#ifdef WIZARD\s+new command\(&WizardMode[^]*?#else/, '')
  .replace(/#ifdef WIZARD\s+\/\* Sort according to key[^]*?#endif/, '');
const upstream = new Map(
  [...table.matchAll(/new command\(&(\w+), "([^"]*)", '(\\?.)'/g)].map(([, name, text, key]) => [
    key!.replace(/^\\/, ''),
    `${name} (${text})`,
  ]),
);
if (upstream.size < 45) problems.push(`Only ${upstream.size} commands found in command.cpp.`);

const directions = new Set<number>([
  KEY.home,
  KEY.up,
  KEY.pageUp,
  KEY.left,
  KEY.right,
  KEY.end,
  KEY.down,
  KEY.pageDown,
]);
const offered = new Map<string, string>();
for (const id of PALETTE) {
  const events = commandEvents(id);
  if (!events || events.then.length > 0) continue;
  const code = events.event[1];
  if (!directions.has(code)) offered.set(String.fromCharCode(code), id);
}
for (const [key, name] of upstream) {
  if (LEFT_OUT[key]) {
    if (offered.has(key)) problems.push(`${key} is offered, though ${LEFT_OUT[key]}`);
  } else if (!offered.has(key)) problems.push(`${name}, key ${key}, is not in the command list.`);
}
for (const [key, id] of offered)
  if (!upstream.has(key)) problems.push(`${id} sends ${key}, which is no command of the game.`);
for (const { id } of COMMANDS)
  if (COMMANDS.filter((other) => other.id === id).length > 1) problems.push(`Two commands are called ${id}.`);

const sources = ['Main/Source', 'FeLib/Source']
  .flatMap((dir) => readdirSync(path.join(root, dir)).map((name) => `${dir}/${name}`))
  .filter((name) => name.endsWith('.cpp'))
  .map(read)
  .join('\n');
const options = read('Main/Source/iconf.cpp');
for (const name of NO_USE)
  if (!options.includes(`"${name}"`)) problems.push(`There is no option "${name}" any more.`);
for (const title of Object.values(TITLES))
  if (!sources.includes(`"${title}`)) problems.push(`No list is called "${title}" any more.`);
const menu = read('Main/Source/main.cpp').replace(/\\r/g, '');
for (const item of MAIN_MENU)
  if (!menu.includes(item)) problems.push(`The main menu has no "${item}" any more.`);

console.log(
  problems.length
    ? `FAILED commands:\n  ${problems.join('\n  ')}`
    : `ok ${offered.size} commands and ${directions.size} directions, each with the game's key; left out: ${Object.keys(LEFT_OUT).join(' ')}`,
);
process.exit(problems.length ? 1 : 0);
