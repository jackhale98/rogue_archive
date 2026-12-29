// SPDX-License-Identifier: GPL-3.0-or-later
/** What can be done with the things a character carries, by the game's own categories. */
import type { Ask, Item, Scene, Spell, Status, Worn } from './ask.ts';
import { code, directionKey, ESCAPE, keyOf, plan, type Direction, type Plan, type Step } from './input.ts';

/** src/treasure.h: TV_... */
export const SORT = {
  shot: 10,
  bolt: 11,
  arrow: 12,
  spike: 13,
  light: 15,
  bow: 20,
  digger: 25,
  boots: 30,
  softArmor: 36,
  amulet: 40,
  ring: 45,
  staff: 55,
  wand: 65,
  scroll: 70,
  scroll2: 71,
  potion: 75,
  potion2: 76,
  flask: 77,
  food: 80,
  magicBook: 90,
  prayerBook: 91,
} as const;

export const isScroll = ({ sort }: Item): boolean => sort === SORT.scroll || sort === SORT.scroll2;
export const isPotion = ({ sort }: Item): boolean => sort === SORT.potion || sort === SORT.potion2;
export const isBook = ({ sort }: Item): boolean => sort === SORT.magicBook || sort === SORT.prayerBook;
const isWearable = ({ sort }: Item): boolean =>
  sort === SORT.light || (sort >= SORT.bow && sort < SORT.staff);
/** Weapons and what shoots and digs; the rest that can be worn is put on. */
const isWielded = ({ sort }: Item): boolean => sort >= SORT.bow && sort <= SORT.digger;

export const LAUNCHERS: readonly [ammunition: number, launcher: RegExp][] = [
  [SORT.shot, /\bSling\b/],
  [SORT.bolt, /\bCrossbow\b/],
  [SORT.arrow, /\bBow\b/],
];
const WEAPON_SLOT = 0;
const SPARE_SLOT = 11;

/** What a thing can be used for: the command that asks for it. */
export interface Verb {
  id: string;
  label: string;
}

/** The likely one first. The game says what it thinks of it. */
export function verbsFor(item: Item, scene: Scene, status: Status): Verb[] {
  const has = (sort: number) => scene.pack.some((other) => other.sort === sort);
  const verbs: Verb[] = [];
  if (isScroll(item)) verbs.push({ id: 'read', label: 'Read' });
  else if (isPotion(item)) verbs.push({ id: 'quaff', label: 'Quaff' });
  else if (item.sort === SORT.food) verbs.push({ id: 'eat', label: 'Eat' });
  else if (item.sort === SORT.wand) verbs.push({ id: 'aim', label: 'Aim' });
  else if (item.sort === SORT.staff) verbs.push({ id: 'use-staff', label: 'Use' });
  else if (isBook(item)) {
    const index = scene.pack.indexOf(item);
    const book = scene.books.find((entry) => entry.item === index);
    if (book && book.spells.length > 0)
      verbs.push(status.casts === 'prayers' ? { id: 'pray', label: 'Pray' } : { id: 'cast', label: 'Cast' });
    if (status.is.includes('study') && status.casts) verbs.push({ id: 'learn', label: 'Learn' });
    if (book) verbs.push({ id: 'browse', label: 'Browse' });
  } else if (item.sort === SORT.flask) {
    if (scene.worn.some(({ sort }) => sort === SORT.light))
      verbs.push({ id: 'fill', label: 'Fill the lamp' });
  } else if (item.sort === SORT.spike) verbs.push({ id: 'jam', label: 'Jam a door' });
  else if (isWearable(item)) verbs.push({ id: 'wear', label: isWielded(item) ? 'Wield' : 'Wear' });
  const shoots = LAUNCHERS.some(([sort, launcher]) => sort === item.sort && wields(scene, launcher));
  const thrown = { id: 'throw', label: shoots ? 'Fire' : 'Throw' };
  if (item.sort <= SORT.arrow || (item.sort === SORT.flask && !has(SORT.light))) verbs.unshift(thrown);
  else verbs.push(thrown);
  return [...verbs, { id: 'drop', label: 'Drop' }, { id: 'inscribe', label: 'Inscribe' }];
}

export function verbsForWorn({ slot }: Worn): Verb[] {
  return [
    ...(slot === WEAPON_SLOT || slot === SPARE_SLOT ? [{ id: 'exchange', label: 'Swap weapons' }] : []),
    // The spare weapon is not worn, and cannot be taken off.
    ...(slot === SPARE_SLOT ? [] : [{ id: 'take-off', label: 'Take off' }]),
    { id: 'inscribe', label: 'Inscribe' },
  ];
}

export const wields = ({ worn }: Scene, what: RegExp): boolean =>
  worn.some(({ slot, text }) => slot === WEAPON_SLOT && what.test(text));

/** The letter of a thing in the game's lists, which count from the first. */
export const letter = (index: number): number => 97 + index;

/** Asked by the game before a command that wants no thing (`x`, `F`, `G`, `j`). */
const WITHOUT_ITEM = new Set(['exchange', 'fill', 'learn', 'jam']);

/** Answers "which one?" with this thing, whichever of the two lists the game shows first. */
const pick = (index: number, worn: boolean): Step & { worn: boolean } => ({
  on: ['item'],
  keys: [letter(index)],
  worn,
});

/** The keys of doing something with one thing, up to the question that only the player can answer. */
export function doWith(
  verb: string,
  index: number,
  worn: boolean,
  roguelike: boolean,
  direction: Direction | null = null,
): Plan {
  const key = keyOf(verb, roguelike)!;
  if (WITHOUT_ITEM.has(verb)) return plan(key);
  const aimed: Step[] =
    direction === null ? [] : [{ on: ['direction'], keys: [directionKey(direction, roguelike)] }];
  return plan(key, pick(index, worn), ...aimed);
}

/** The keys of casting a spell from a book of the pack. */
export function cast(book: number, spell: Spell, status: Status, direction: Direction | null = null): Plan {
  const roguelike = status.roguelike ?? false;
  return plan(
    keyOf(status.casts === 'prayers' ? 'pray' : 'cast', roguelike)!,
    pick(book, false),
    { on: ['spell'], keys: [code(spell.key)] },
    ...(direction === null
      ? []
      : [{ on: ['direction' as const], keys: [directionKey(direction, roguelike)] }]),
  );
}

/**
 * The next keys of a plan for what the game asks now; null if it asks for
 * something else, and the player has to see it. The step stays when the game's
 * list has to be changed first.
 */
export function advance(steps: Step[], { ask }: Ask): readonly number[] | null {
  const [step] = steps;
  if (!step || !step.on.includes(ask.kind)) return null;
  if (ask.kind === 'item') {
    const worn = (step as { worn?: boolean }).worn;
    if (worn !== undefined && worn !== (ask.list === 'worn')) return ask.both ? [code('/')] : null;
    if (worn !== undefined && !ask.choices.includes(step.keys[0]! - 97)) return null;
  }
  steps.shift();
  return step.keys;
}

/** Leaves the lists of the pack first, for a command they do not have. */
export const leaving = ({ keys, then }: Plan): Plan =>
  plan(ESCAPE, { on: ['command', 'store'], keys }, ...then);

/** "a Potion of Cure Light Wounds" is "Cure Light Wounds"; "5 Flasks of oil", "Flask of oil". */
export function shortName(text: string): string {
  const bare = text
    .replace(/^(?:an?|the|no more|\d+) /i, '')
    .replace(/\s*[([{].*$| with \d+ turns.*$/, '')
    .trim();
  const [, name] = /^(?:Scrolls?|Potions?|Wands?|Sta(?:ff|ves)|Rods?) of (.+)$/i.exec(bare) ?? [];
  return name ?? bare.replace(/^(Flask|Arrow|Bolt|Ration|Spike|Pebble|Shot)s\b/, '$1');
}

/** The first thing of the pack that this is, where the player knows what it is. */
export const findItem = ({ pack }: Scene, kind: (item: Item) => boolean, name?: RegExp): number =>
  pack.findIndex((item) => kind(item) && (name === undefined || name.test(item.text)));
