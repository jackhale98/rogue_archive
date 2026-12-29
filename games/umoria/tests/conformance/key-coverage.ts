// SPDX-License-Identifier: GPL-3.0-or-later
//
// node --experimental-strip-types key-coverage.ts <upstream source>: every
// command of the game can be given on a page without a keyboard, with the key
// the game itself has for it in either of its two sets; and the numbers and
// names the adapter goes by are still in the source. A new version of the game
// that adds a command or renames a potion fails here, before a player finds out.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BREATH, FREEDOM, PARALYSING, SPELLS, THINGS } from '../../adapter/dock.ts';
import { CLASSES, RACES } from '../../adapter/files.ts';
import {
  DIRECTIONS,
  directed,
  directionKey,
  OWN,
  PALETTE,
  repeated,
  TABLE,
  WIZARD_PALETTE,
  WIZARD_TABLE,
  type Direction,
} from '../../adapter/input.ts';
import { LAUNCHERS, SORT } from '../../adapter/items.ts';
import { SHOPS } from '../../adapter/sheets.ts';

const root = process.argv[2];
if (!root) {
  console.error('usage: node --experimental-strip-types key-coverage.ts <upstream source>');
  process.exit(2);
}
const read = (file: string) => readFileSync(path.join(root, 'src', file), 'latin1');
const problems: string[] = [];
const check = (fine: boolean, problem: string) => void (fine || problems.push(problem));

// ---------------------------------------------------------------------------
// Keys

const run = read('game_run.cpp');
const body = (name: string): string => {
  const at = run.search(new RegExp(`^static \\w+ ${name}\\([^)]*\\) \\{`, 'm'));
  if (at < 0) problems.push(`game_run.cpp has no ${name}() any more.`);
  return at < 0 ? '' : run.slice(at, run.indexOf('\n}\n', at));
};
/** What is written in a `case`. */
const KEY = String.raw`(?:CTRL_KEY\('(\w)'\)|'(\\?.)')`;
const codeOf = (ctrl: string | undefined, plain: string | undefined): number =>
  ctrl ? ctrl.charCodeAt(0) & 31 : (plain!.at(-1) ?? '').charCodeAt(0);
const cases = (text: string): number[] =>
  [...text.matchAll(new RegExp(`case ${KEY}:`, 'g'))].map(([, ctrl, plain]) => codeOf(ctrl, plain));

const shown = (key: number) =>
  key < 32 ? `Ctrl+${String.fromCharCode(key + 64)}` : String.fromCharCode(key);

/** The key of the roguelike set, which the game works with, for each of the original set. */
const translated = new Map<number, number>();
{
  let open: number[] = [];
  // Without the directions of running and tunnelling, which are looked at below.
  const text = body('originalCommands').replace(/switch \(direction\) \{[^]*?\n {16}\}/g, '');
  for (const line of text.split('\n')) {
    const [, ctrl, plain] = new RegExp(`case ${KEY}:`).exec(line) ?? [];
    const [, toCtrl, toPlain] = new RegExp(`command = ${KEY};`).exec(line) ?? [];
    if (ctrl ?? plain) open.push(codeOf(ctrl, plain));
    else if (toCtrl ?? toPlain) for (const key of open) translated.set(key, codeOf(toCtrl, toPlain));
    else if (/break;/.test(line)) {
      for (const key of open) if (!translated.has(key)) translated.set(key, key);
      open = [];
    }
  }
}
check(translated.size > 60, `Only ${translated.size} keys found in originalCommands().`);

const RUNS = new Set([...'BJNHLYKU'].map((key) => key.charCodeAt(0)));
const TUNNELS = new Set([...'BJNHLYKU'].map((key) => key.charCodeAt(0) & 31));
/** Keys of doCommand() that no button needs, and why. */
const LEFT_OUT = new Map([
  ['!'.charCodeAt(0), 'the shell, which upstream has taken out'],
  ['$'.charCodeAt(0), 'the shell, which upstream has taken out'],
  [' '.charCodeAt(0), 'does nothing'],
  ['M'.charCodeAt(0) & 31, 'Return, the same as Ctrl+J'],
]);
const COUNT = 'count';

const commands = new Set(cases(body('doCommand')));
check(commands.size > 60, `Only ${commands.size} commands found in doCommand().`);
const offered = new Map(TABLE.map((entry) => [entry.keys[1], entry.id]));
for (const key of commands)
  check(
    offered.has(key) || RUNS.has(key) || TUNNELS.has(key) || LEFT_OUT.has(key),
    `The command ${shown(key)} is not in the command list.`,
  );
for (const { id, keys } of TABLE) {
  const [original, roguelike] = keys;
  if (id === COUNT || id === 'no-pickup') continue;
  check(commands.has(roguelike), `${id} sends ${shown(roguelike)}, which is no command of the game.`);
  check(
    translated.get(original) === roguelike,
    `${id}: ${shown(original)} of the original keys is not ${shown(roguelike)}.`,
  );
}
check(/if \(cmd != '-'\)/.test(run), 'Step without picking up is not - any more.');
check(
  /use_roguelike_keys && last_input_command >= '0'.*!config::options::use_roguelike_keys && last_input_command == '#'/.test(
    run,
  ),
  'A count does not begin with # or a digit any more.',
);

const wizard = new Set(cases(body('doWizardCommands')));
const magic = new Map(WIZARD_TABLE.map((entry) => [entry.keys[1], entry.id]));
// One that the original keys cannot give: '%' is not among them, and '@' makes any object.
for (const key of wizard)
  check(magic.has(key) || shown(key) === '%', `The wizard's ${shown(key)} is not in the list.`);
for (const { id, keys } of WIZARD_TABLE) {
  check(wizard.has(keys[1]), `${id} sends ${shown(keys[1])}, which is no command of the wizard.`);
  check(
    translated.get(keys[0]) === keys[1],
    `${id}: ${shown(keys[0])} of the original keys is not ${shown(keys[1])}.`,
  );
}

const palette = new Set([...PALETTE, ...WIZARD_PALETTE]);
for (const { id } of [...TABLE, ...WIZARD_TABLE]) check(palette.has(id), `${id} cannot be chosen from More.`);
for (const id of [OWN.run, OWN.tunnel]) check(palette.has(id), `${id} cannot be chosen from More.`);

// Running and tunnelling: one key and a direction, or a key for each direction.
for (const direction of DIRECTIONS) {
  const letter = directionKey(direction, true);
  check(translated.get(48 + direction) === letter, `${direction} is not ${shown(letter)} any more.`);
  check(RUNS.has(directed(OWN.run, direction, true).keys[0]!), `Running to ${direction} has no key.`);
  check(
    TUNNELS.has(directed(OWN.tunnel, direction, true).keys[0]!),
    `Tunnelling to ${direction} has no key.`,
  );
}
for (const key of '.T')
  check(
    new RegExp(`case '${key.replace('.', '\\.')}':\\s+if \\(getDirectionWithMemory`).test(
      body('originalCommands'),
    ),
    `${key} does not ask for a direction any more.`,
  );
check(
  String(repeated(20, directed('open', 5 as Direction, false), false).keys) === String([35]),
  'A repeated command does not begin with #.',
);

// ---------------------------------------------------------------------------
// Numbers and names

const kinds = new Map(
  [...read('treasure.h').matchAll(/constexpr uint8_t TV_(\w+) = (\d+);/g)].map(([, name, value]) => [
    name!,
    Number(value),
  ]),
);
const EXPECTED: Record<keyof typeof SORT, string> = {
  shot: 'SLING_AMMO',
  bolt: 'BOLT',
  arrow: 'ARROW',
  spike: 'SPIKE',
  light: 'LIGHT',
  bow: 'BOW',
  digger: 'DIGGING',
  boots: 'BOOTS',
  softArmor: 'SOFT_ARMOR',
  amulet: 'AMULET',
  ring: 'RING',
  staff: 'STAFF',
  wand: 'WAND',
  scroll: 'SCROLL1',
  scroll2: 'SCROLL2',
  potion: 'POTION1',
  potion2: 'POTION2',
  flask: 'FLASK',
  food: 'FOOD',
  magicBook: 'MAGIC_BOOK',
  prayerBook: 'PRAYER_BOOK',
};
for (const [name, sort] of Object.entries(SORT) as [keyof typeof SORT, number][])
  check(kinds.get(EXPECTED[name]) === sort, `TV_${EXPECTED[name]} is not ${sort} any more.`);

const quoted = (text: string): string[] =>
  // (A sign can be a quotation mark, and comments have them.)
  [...text.replace(/'"'|\/\/.*/g, '').matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, name]) => name!);
const things = quoted(read('data_treasure.cpp'));
const players = read('data_player.cpp');
const spells = quoted(players.slice(players.indexOf('spell_names[')));
/** The names a pattern has: words that begin with a capital. */
const namesIn = (pattern: RegExp): string[] =>
  pattern.source
    .replace(/\\b/g, '')
    .split(/[|()^$]/)
    .filter((name) => /^[A-Z]/.test(name));
const patterns = (all: Record<string, RegExp | readonly RegExp[]>) => Object.values(all).flat();
for (const name of [...patterns(THINGS), ...LAUNCHERS.map(([, launcher]) => launcher), FREEDOM].flatMap(
  namesIn,
))
  check(
    things.some((thing) => thing.includes(name)),
    `Nothing is called ${name} any more.`,
  );
for (const name of patterns(SPELLS).flatMap(namesIn))
  check(spells.includes(name), `No spell is called ${name} any more.`);

const owners = quoted(read('data_store_owners.cpp')).filter((name) => name.includes('('));
SHOPS.forEach((shop, i) =>
  check(owners[i]?.endsWith(shop) ?? false, `Shop ${i + 1} is not the ${shop} any more.`),
);
for (const [names, list] of [
  [RACES, 'character_races['],
  [CLASSES, 'classes['],
] as const) {
  const found = quoted(players.slice(players.indexOf(list), players.indexOf('\n};', players.indexOf(list))));
  check(String(found) === String(names), `The names of ${list}] have changed: ${found.join(', ')}.`);
}

// Who paralyses: attacks of the kind 11 (playerDamage..., src/monster.cpp).
const creatures = read('data_creatures.cpp');
const table = (name: string) => {
  const at = creatures.search(new RegExp(`^\\w+ ${name}\\[`, 'm'));
  return creatures.slice(at, creatures.indexOf('\n};', at)).replace(/\/\/.*/g, '');
};
const attacks = [...table('monster_attacks').matchAll(/\{\s*(\d+)\s*,[^{}]*\{[^{}]*\}\s*\}/g)].map(
  ([, kind]) => Number(kind),
);
const paralysing = table('creatures_list')
  .split('\n')
  .flatMap((line) => {
    const name = /^\s*\{"([^"]+)"/.exec(line)?.[1];
    const own = /\{([^{}]*)\}[^{}]*\}[^{}]*$/.exec(line)?.[1]?.split(',').map(Number) ?? [];
    return name !== undefined && own.some((attack) => attack > 0 && attacks[attack] === 11) ? [name] : [];
  });
check(String(paralysing) === String(PARALYSING), `Who paralyses has changed: ${paralysing.join(', ')}.`);

// What a breath can take from someone: who breathes (the bits 0x00F80000 of the spells, with a
// chance in the lowest four), and a third of the highest hit points; a quarter for lightning.
const breath = Object.fromEntries(
  table('creatures_list')
    .split('\n')
    .flatMap((line): [string, number][] => {
      const [, name, spells, dice, sides] =
        /^\s*\{"([^"]+)",\s*\w+,\s*(0x[0-9A-F]+)L?,[^{]*\{\s*(\d+),\s*(\d+)\}/i.exec(line) ?? [];
      const kinds = Number(spells) & 0x00f80000;
      if (!name || kinds === 0 || (Number(spells) & 15) === 0) return [];
      return [[name, Math.floor((Number(dice) * Number(sides)) / (kinds === 0x00080000 ? 4 : 3))]];
    })
    .filter(([, most]) => most > 50),
);
check(
  JSON.stringify(breath) === JSON.stringify(BREATH),
  `What a breath can take has changed: ${JSON.stringify(breath)}`,
);

console.log(
  problems.length === 0
    ? `ok   keys: ${TABLE.length} commands and ${WIZARD_TABLE.length} of the wizard, in both sets; names and numbers`
    : problems.map((problem) => `FAIL ${problem}`).join('\n'),
);
process.exit(problems.length === 0 ? 0 : 1);
