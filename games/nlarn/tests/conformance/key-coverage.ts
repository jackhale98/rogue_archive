// SPDX-License-Identifier: GPL-3.0-or-later
//
// node --experimental-strip-types key-coverage.ts <upstream source>: every
// command of the game can be given on a page without a keyboard, with the
// game's own key; and the names and numbers the adapter goes by are still in the
// source. A new version of the game that adds a command, renames a potion or
// makes a monster stronger fails here, before a player finds out.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATTACK_SPELLS, PARALYSING } from '../../adapter/dock.ts';
import { SAVE_VERSION } from '../../adapter/files.ts';
import { OWN, PALETTE, TABLE, WIZARD_PALETTE, WIZARD_TABLE } from '../../adapter/input.ts';
import { EVENT } from '../../adapter/protocol.ts';
import { RESISTS, THREAT } from '../../adapter/things.ts';

const root = process.argv[2];
if (!root) {
  console.error('usage: node --experimental-strip-types key-coverage.ts <upstream source>');
  process.exit(2);
}
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const problems: string[] = [];
const check = (fine: boolean, problem: string) => void (fine || problems.push(problem));

// ---------------------------------------------------------------------------
// Keys: the main loop, from "get key and analyse it" on.

const program = read('src/nlarn.c');
const loop = program.slice(program.indexOf('static void mainloop()'));
const analysed = loop.slice(loop.indexOf('/* get key and analyse it */'), loop.indexOf('\n}\n'));
check(analysed.length > 10_000, 'mainloop() does not look as it did.');

/** The numbers of the characters in a group of `case`s, and whether only a wizard gets something. */
const commands = new Map<number, boolean>();
const others = new Set<string>();
for (const [, labels, body] of analysed.matchAll(
  /((?:^ {8}case [^\n]*\n(?:^#[^\n]*\n)*)+)([^]*?)(?=^ {8}(?:case|default)|^#ifdef|^ {4,8}(?:\/\*|\})|$(?![^]))/gm,
)) {
  const wizard = /^\s*(?:\{\s*)?if \(game_wizardmode\(nlarn\)/.test(body!);
  for (const [, code, character, name] of labels!.matchAll(/case (?:(\d+)|'(\\?.)'|(KEY_[\w()]+))/g)) {
    if (name) others.add(name);
    else commands.set(code ? Number(code) : character!.at(-1)!.charCodeAt(0), wizard);
  }
}
check(commands.size > 60, `Only ${commands.size} keys found in mainloop().`);

const shown = (key: number) =>
  key < 32 ? `Ctrl+${String.fromCharCode(key + 64)}` : String.fromCharCode(key);
/** Keys that no button needs, and why. */
const LEFT_OUT = new Map<number, string>([
  ...[...'hjklyubn5'].map((key): [number, string] => [
    key.charCodeAt(0),
    'the same as a digit or the full stop',
  ]),
  [13, 'full screen, of the SDL version'],
]);
const SAME = new Set([
  'KEY_LEFT',
  'KEY_RIGHT',
  'KEY_UP',
  'KEY_DOWN',
  'KEY_HOME',
  'KEY_END',
  'KEY_PPAGE',
  'KEY_NPAGE',
]);
const KNOWN = new Set([
  ...SAME,
  ...['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'].map((key) => `KEY_${key}`),
  'KEY_F(1)',
  'KEY_MOUSE',
  'KEY_RESIZE',
  'KEY_TAB',
]);
for (const name of others) check(KNOWN.has(name), `The game has a use for ${name}.`);
if (others.has('KEY_TAB')) commands.set(9, false);
// Resting is a run on the spot, which the loop begins before.
if (/case 'w': \/\* rest up to 1 mobul \*\//.test(loop)) commands.set('w'.charCodeAt(0), false);

const keyOf = ({ event }: (typeof TABLE)[number]): number => {
  check(event[0] === EVENT.key && event.length === 2, 'A command is more than a key.');
  return Number(event[1]);
};
const offered = new Map(TABLE.map((entry) => [keyOf(entry), entry.id]));
const magic = new Map(WIZARD_TABLE.map((entry) => [keyOf(entry), entry.id]));
for (const [key, wizard] of commands)
  check(
    (wizard ? magic : offered).has(key) || LEFT_OUT.has(key),
    `${wizard ? "The wizard's" : 'The command'} ${shown(key)} is not in the command list.`,
  );
for (const [key, id] of offered)
  check(commands.get(key) === false, `${id} sends ${shown(key)}, which is no command of the game.`);
for (const [key, id] of magic)
  check(commands.get(key) === true, `${id} sends ${shown(key)}, which is no command of the wizard.`);

const palette = new Set([...PALETTE, ...WIZARD_PALETTE]);
for (const { id } of [...TABLE, ...WIZARD_TABLE]) check(palette.has(id), `${id} cannot be chosen from More.`);
for (const id of Object.values(OWN)) check(palette.has(id), `${id} cannot be chosen from More.`);
check(/if \(ch == '\/' \|\| ch == 'g'\)/.test(loop), 'Running does not begin with / any more.');

// ---------------------------------------------------------------------------
// Names and numbers

const headers = readdirSync(path.join(root, 'inc'))
  .filter((file) => file.endsWith('.h'))
  .map((file) => read(`inc/${file}`))
  .join('\n');
const spells = new Map(
  [...read('src/spells.c').matchAll(/^ {8}(SP_\w+), "(\w+)",/gm)].map(([, id, code]) => [code!, id!]),
);
check(spells.size > 30, `Only ${spells.size} spells found.`);

const adapter = fileURLToPath(new URL('../../adapter/', import.meta.url));
const names = new Set<string>();
for (const file of readdirSync(adapter)) {
  const text = readFileSync(path.join(adapter, file), 'utf8');
  for (const [name] of text.matchAll(/\b(?:ET|IT|LS|MT|PO|ST|WT)_[A-Z_0-9]*[A-Z0-9]\b/g)) names.add(name);
  // The spells of the dock by their short names.
  for (const [, code] of text.matchAll(/\.spell\('(\w+)'/g))
    check(spells.has(code!), `No spell is called ${code} any more.`);
}
check(names.size > 60, `Only ${names.size} names found in the adapter.`);
for (const name of names)
  check(new RegExp(`\\(${name}\\b`).test(headers), `The game has no ${name} any more.`);
for (const code of [...ATTACK_SPELLS, ...Object.keys(RESISTS)])
  check(spells.has(code), `No spell is called ${code} any more.`);

check(
  read('inc/game.h').includes(`#define SAVEFILE_VERSION    ${SAVE_VERSION}\n`),
  `Saved games are not version ${SAVE_VERSION} any more.`,
);

interface Monster {
  name: string;
  level: number;
  fast: boolean;
  flags: string[];
  attacks: { type: string; base: number; rand: number; damage: string }[];
}
const file = read('src/monsters.c');
const table = file.slice(file.indexOf('monster_data_t monster_data[]'));
const monsters = [
  ...table
    .slice(0, table.indexOf('\n};'))
    .matchAll(
      /\{ \/\* (MT_\w+)[^]*?\.level = (\d+)[^]*?\.speed = (\w+)[^]*?(?:\.flags = ([^,]*),[^]*?)?\.attacks = \{([^]*?)\n {8}\}/g,
    ),
].map(([, name, level, speed, flags = '', attacks]): Monster => ({
  name: name!,
  level: Number(level),
  fast: ['FAST', 'VFAST', 'XFAST', 'DOUBLE'].includes(speed!),
  flags: flags.split('|').map((flag) => flag.trim()),
  attacks: attacks!
    .split('},')
    .filter((attack) => attack.includes('.type'))
    .map((attack) => ({
      type: /\.type = (\w+)/.exec(attack)![1]!,
      base: Number(/\.base = (\d+)/.exec(attack)?.[1] ?? 0),
      rand: Number(/\.rand = (\d+)/.exec(attack)?.[1] ?? 0),
      damage: /\.damage = (\w+)/.exec(attack)?.[1] ?? '',
    })),
}));
check(monsters.length === 65, `${monsters.length} kinds of monsters found, not 65.`);

/** What takes the harm out of a spell. */
const AGAINST: Record<string, readonly string[]> = {
  mle: ['RES_MAGIC'],
  bal: ['RES_FIRE'],
  cld: ['RES_COLD'],
  lit: ['RES_ELEC'],
  dry: ['RES_MAGIC', 'DEMON', 'UNDEAD', 'SPIRIT'],
  fgr: ['RES_MAGIC', 'UNDEAD', 'SPIRIT'],
  sle: ['RES_SLEEP'],
};
const sorted = (list: readonly string[]) => [...new Set(list)].sort().join(', ');
check(sorted(Object.keys(AGAINST)) === sorted(Object.keys(RESISTS)), 'RESISTS has other spells.');
for (const [code, flags] of Object.entries(AGAINST)) {
  const immune = monsters.filter((monster) => monster.flags.some((flag) => flags.includes(flag)));
  const found = sorted(immune.map(({ name }) => name));
  check(found === sorted(RESISTS[code] ?? []), `Who resists ${code} has changed: ${found}`);
}

/** The spirit naga's blow of any kind takes up to 35 (monster_player_attack()). */
const RANDOM = 35;
check(file.includes('dam->amount = rand_m_n(15, 35);'), `A random blow does not take ${RANDOM} any more.`);
const worst = ({ level, fast, attacks }: Monster): number =>
  Math.max(
    ...attacks.map(({ type, base, rand, damage }) => {
      if (type === 'ATT_BREATH') return base + rand;
      if (damage === 'DAM_RANDOM') return RANDOM;
      return type !== 'ATT_WEAPON' && damage === 'DAM_PHYSICAL' ? (base + level) * (fast ? 2 : 1) : 0;
    }),
  );
const threats = Object.fromEntries(
  monsters
    .map((monster): [string, number] => [monster.name, worst(monster)])
    .filter(([, most]) => most >= 20),
);
check(
  JSON.stringify(threats) === JSON.stringify(THREAT),
  `What the strongest monsters take has changed: ${JSON.stringify(threats)}`,
);
const paralysing = monsters.filter(({ attacks }) =>
  attacks.some(({ type, damage }) => type === 'ATT_GAZE' && damage === 'DAM_PARALYSIS'),
);
check(
  sorted(paralysing.map(({ name }) => name)) === sorted(PARALYSING),
  `Whose look paralyses has changed: ${paralysing.map(({ name }) => name).join(', ')}`,
);

console.log(
  problems.length === 0
    ? `ok keys: ${TABLE.length} commands and ${WIZARD_TABLE.length} of the wizard; ${names.size} names and ${monsters.length} monsters`
    : problems.map((problem) => `FAILED ${problem}`).join('\n'),
);
process.exit(problems.length === 0 ? 0 : 1);
