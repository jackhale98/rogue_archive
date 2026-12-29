// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What the player knows of things, spells and places, by the game's own names
 * for them (tests/conformance/key-coverage.ts looks for each in the source),
 * and how one of them is used with one press.
 */
import type { Ask, Effect, Item, Landmark, Scene, Spell, Status } from './ask.ts';
import { ESCAPE, eventOf, plan, press, type Plan, type Step } from './input.ts';
import { EVENT, type Event } from './protocol.ts';

/** Headings for the lists, by the game's names of the sorts. */
export const SORTS: Record<string, string> = {
  IT_AMULET: 'Amulets',
  IT_AMMO: 'Ammunition',
  IT_ARMOUR: 'Armour',
  IT_BOOK: 'Books',
  IT_CONTAINER: 'Containers',
  IT_GEM: 'Gems',
  IT_GOLD: 'Gold',
  IT_POTION: 'Potions',
  IT_RING: 'Rings',
  IT_SCROLL: 'Scrolls',
  IT_WEAPON: 'Weapons',
};

/** What a town and the caverns have to travel to. */
export const PLACES = {
  down: ['LS_STAIRSDOWN', 'LS_CAVERNS_ENTRY'],
  up: ['LS_STAIRSUP', 'LS_CAVERNS_EXIT', 'LS_ELEVATORUP'],
  volcano: 'LS_ELEVATORDOWN',
  home: 'LS_HOME',
  buildings: ['LS_HOME', 'LS_DNDSTORE', 'LS_TRADEPOST', 'LS_LRS', 'LS_SCHOOL', 'LS_BANK', 'LS_MONASTERY'],
} as const;

export const distance = ([x, y]: readonly [number, number], to: { x: number; y: number }): number =>
  Math.max(Math.abs(to.x - x), Math.abs(to.y - y));

export const has = ({ effects }: Pick<Status, 'effects'>, ...what: string[]): boolean =>
  effects.some((effect: Effect) => what.includes(effect.what));

/** The nearest place of these kinds the player has seen, but not the one the character is on. */
export function nearest(scene: Scene, what: readonly string[]): Landmark | undefined {
  return scene.landmarks
    .filter((mark) => what.includes(mark.what) && distance(scene.at, mark) > 0)
    .sort((a, b) => distance(scene.at, a) - distance(scene.at, b))[0];
}

/** What it is all about. */
export const CURE = 'PO_CURE_DIANTHR';
export const isCarried =
  (kind: string) =>
  ({ what }: Item): boolean =>
    what === kind;

/** Potions by what they are drunk for, the strongest first (src/potions.c). */
export const POTIONS = {
  healing: ['PO_MAX_HP', 'PO_HEAL'],
  sight: ['PO_SEE_INVISIBLE'],
  poison: ['PO_MAX_HP'],
  recovery: ['PO_RECOVERY'],
} as const;

export const SCROLLS = {
  /** To another level of the same place; from the town it does nothing. */
  away: ['ST_TELEPORT'],
  hold: ['ST_HOLD_MONSTER'],
  speed: ['ST_SPEED'],
  /** Mostly turns the clock back. */
  time: ['ST_TIMEWARP'],
} as const;

/** So little time (60 mobuls) that the scroll is worth it. */
export const LATE = 6000;

/** What is thrown at a monster: weapons made for it, and potions that harm. */
export const THROWN: readonly string[] = [
  'WT_ESPEAR',
  'WT_SPEAR',
  'WT_OSPEAR',
  'WT_DAGGER',
  'WT_ODAGGER',
  'PO_SLEEP',
  'PO_CONFUSION',
  'PO_BLINDNESS',
];

const DEMONS = [
  'MT_DEMONLORD_I',
  'MT_DEMONLORD_II',
  'MT_DEMONLORD_III',
  'MT_DEMONLORD_IV',
  'MT_DEMONLORD_V',
  'MT_DEMONLORD_VI',
  'MT_DEMONLORD_VII',
  'MT_DEMON_PRINCE',
];
const DEAD = ['MT_ZOMBIE', 'MT_WRAITH', 'MT_FORVALAKA', 'MT_VAMPIRE', 'MT_POLTERGEIST', 'MT_SPIRIT_NAGA'];

/** Monsters a spell does little or nothing to, by its code: their flags in src/monsters.c. */
export const RESISTS: Record<string, readonly string[]> = {
  mle: ['MT_HELLHOUND', 'MT_SPIRIT_NAGA', ...DEMONS],
  bal: ['MT_HELLHOUND', 'MT_XORN', 'MT_RED_DRAGON', 'MT_DEMON_PRINCE'],
  cld: ['MT_ICE_LIZARD', 'MT_YETI', 'MT_WHITE_DRAGON', 'MT_XORN'],
  lit: ['MT_VORTEX', 'MT_SHAMBLINGMOUND'],
  dry: ['MT_QUASIT', 'MT_HELLHOUND', ...DEAD, ...DEMONS],
  fgr: ['MT_HELLHOUND', ...DEAD, ...DEMONS],
  sle: [
    'MT_ZOMBIE',
    'MT_GELATINOUSCUBE',
    'MT_VORTEX',
    'MT_VIOLET_FUNGUS',
    'MT_WRAITH',
    'MT_VAMPIRE',
    'MT_POLTERGEIST',
    'MT_SHAMBLINGMOUND',
    'MT_YELLOW_MOLD',
    'MT_GNOME_KING',
    'MT_WATER_LORD',
    'MT_SPIRIT_NAGA',
    ...DEMONS,
  ],
};

/**
 * What one turn of the strongest monsters can cost: their hardest blow or breath with
 * their level (src/monsters.c), a blow twice for those who are faster than the character.
 */
export const THREAT: Readonly<Record<string, number>> = {
  MT_HELLHOUND: 23,
  MT_CENTAUR: 20,
  MT_ELF: 20,
  MT_FORVALAKA: 22,
  MT_ROTHE: 24,
  MT_STALKER: 26,
  MT_PURPLE_WORM: 20,
  MT_GREEN_DRAGON: 34,
  MT_SILVER_DRAGON: 22,
  MT_PLATINUM_DRAGON: 45,
  MT_RED_DRAGON: 45,
  MT_SPIRIT_NAGA: 46,
  MT_GREEN_URCHIN: 22,
  MT_DEMONLORD_I: 60,
  MT_DEMONLORD_II: 62,
  MT_DEMONLORD_III: 64,
  MT_DEMONLORD_IV: 70,
  MT_DEMONLORD_V: 76,
  MT_DEMONLORD_VI: 82,
  MT_DEMONLORD_VII: 90,
  MT_DEMON_PRINCE: 110,
};
/** From here on a monster is one of the great dragons, a spirit naga or a demon. */
export const GREAT = 40;

// ---------------------------------------------------------------------------
// Answers

export const choose = (index: number): Event => [EVENT.choose, index];
export const act = (index: number, key: string): Event => [EVENT.act, index, key.codePointAt(0)!];

/** The list the game shows for a command: this thing in it. */
const theItem = ({ text }: Item): Step => ({
  on: ['list'],
  give: ({ ask }) => {
    const index = ask.kind === 'list' ? ask.items.findIndex((item) => item.text === text) : -1;
    return index < 0 ? null : [choose(index)];
  },
});

/** "There is a fountain here, drink from it?": it is the potion that was meant. */
const notTheFountain: Step = { on: ['yesno'], give: () => [choose(1)] };

export const aimAt = (target: { x: number; y: number }): Step => ({
  on: ['position'],
  give: () => [[EVENT.aim, target.x, target.y]],
});

/** To drink, read, throw or put on something from the pack. `list`: the pack is open and has to be closed first. */
export function doWith(
  verb: 'quaff' | 'read' | 'throw' | 'equip',
  item: Item,
  { target, list }: { target?: { x: number; y: number }; list?: boolean } = {},
): Plan {
  const then = [
    ...(verb === 'quaff' ? [notTheFountain] : []),
    theItem(item),
    ...(target ? [aimAt(target)] : []),
  ];
  const first = eventOf(verb)!;
  return list
    ? plan([press(ESCAPE)], { on: ['command'], give: () => [first] }, ...then)
    : plan([first], ...then);
}

export function cast({ code }: Spell, target?: { x: number; y: number }): Plan {
  return plan(
    [eventOf('cast')!],
    {
      on: ['spells'],
      give: ({ ask }) => {
        const index = ask.kind === 'spells' ? ask.spells.findIndex((spell) => spell.code === code) : -1;
        return index < 0 ? null : [choose(index)];
      },
    },
    ...(target ? [aimAt(target)] : []),
  );
}

export const travelTo = (to: { x: number; y: number }): Plan => ({
  ...plan([eventOf('travel')!], aimAt(to)),
  to: [to.x, to.y],
});

/** What a plan says to the question that has come; null: nothing, it is over. */
export function advance(steps: Step[], ask: Ask): readonly Event[] | null {
  for (;;) {
    const step = steps[0];
    if (!step) return null;
    if (step.on.includes(ask.ask.kind)) {
      steps.shift();
      return step.give(ask);
    }
    // Only the question about the fountain may be left out.
    if (step !== notTheFountain) return null;
    steps.shift();
  }
}

/** The game refuses to cast above this (spell_success_value() in src/spells.c). */
export const needed = ({ level }: Spell): number => 3 * level;
export const canCast = (spell: Spell, { mp, intelligence }: Status): boolean =>
  spell.level <= mp && needed(spell) <= intelligence[0];
