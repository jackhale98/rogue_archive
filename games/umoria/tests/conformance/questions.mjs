// SPDX-License-Identifier: GPL-3.0-or-later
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

// Where the game takes a key itself: in functions that have one of the port's in
// front of them, or that add_ask() tells apart by what is on the screen.
const KEYS = {
  'character.cpp': 5, // race, class, sex, roll, ready: characterCreate
  'dungeon.cpp': 1, // the map
  'dungeon_los.cpp': 3, // look
  'game.cpp': 1, // setGameOptions
  'game_death.cpp': 1, // the character after the tomb
  'game_files.cpp': 1, // the splash screen
  'game_run.cpp': 3, // the command and its count
  'recall.cpp': 1,
  'scores.cpp': 1,
  'ui.cpp': 1, // changeCharacterName
  'ui_inventory.cpp': 4, // which item, with "* to see"
  'ui_io.cpp': 6, // -more-, getCommand, getStringInput, a confirmation, a text's last line
};
// Questions of one key: their words decide what kind they are.
const COMMANDS = [
  /^prompt, command$/, // game.cpp: directions; ui_io.cpp: other names of getCommand
  /^"Control-"/,
  /^"", command$/, // the shop
  /^headingMsg/, // ui_inventory.cpp: wear, take off, drop
  /^"Put ring on which hand/,
  /^"Learn which spell\?"/,
  /^"Enter character to be identified :"/,
  /^"Which type of creature/,
  /^msg, key_char$/, // the shop's wares
  /^str, spellChoice$/, // a spell
  /^"Alter speed\? \(\+\/-\)"/, // wizard mode: a plain key
];
// Where a line of text is asked for: any label will do, these mean more.
const LABELS = {
  'store.cpp': ['What do you offer? ', 'What price do you ask? '],
  'ui.cpp': ["Enter your player's name  [press <RETURN> when finished]"],
  'game_death.cpp': ['Character record?'],
};

const problems = [];
const found = {};
let commands = 0;
for (const name of readdirSync(path.join(root, 'src')).filter((file) => file.endsWith('.cpp'))) {
  const source = readFileSync(path.join(root, 'src', name), 'latin1').replace(/\/\/.*$/gm, '');
  const keys = [...source.matchAll(/\bgetKeyInput\(\)/g)].length;
  if (keys) found[name] = keys;
  for (const [, words] of source.matchAll(
    /(?<!bool )\b(?:getCommand|getMenuItemId|getTileCharacter)\((.*?)\)(?:\)| \{|;)/g,
  )) {
    commands++;
    if (!COMMANDS.some((known) => known.test(words))) problems.push(`${name}: getCommand(${words})`);
  }
  for (const label of LABELS[name] ?? [])
    if (!source.includes(label)) problems.push(`${name}: "${label}" is not asked any more`);
}
for (const name of new Set([...Object.keys(found), ...Object.keys(KEYS)]))
  if (found[name] !== KEYS[name])
    problems.push(`${name}: takes a key in ${found[name] ?? 0} places, known are ${KEYS[name] ?? 0}`);

console.log(
  problems.length
    ? `FAILED questions:\n  ${problems.join('\n  ')}`
    : `ok every question is known to the port (${commands} of one key)`,
);
process.exit(problems.length ? 1 : 0);
