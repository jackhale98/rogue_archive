// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The buttons under the map: what fits the moment, from what the game itself
 * says of it (Scene in ask.ts) and what the names of known things tell. Which
 * of them lead follows how the game is played: docs/design/mobile-play.md,
 * "Umoria", names the sources.
 */
import { SHELL_COMMAND, type TouchAction, type TouchControlLayout } from '@rogue-archive/game-api';
import { isStore, type Ask, type Creature, type Item, type Scene, type Spell, type Status } from './ask.ts';
import {
  ARROWS,
  directed,
  type Direction,
  keyOf,
  OWN,
  PALETTE,
  plan,
  repeated,
  RETURN,
  WIZARD_PALETTE,
  type Plan,
  code,
} from './input.ts';
import { cast, findItem, isPotion, isScroll, LAUNCHERS, shortName, SORT, doWith, wields } from './items.ts';
import type { View } from './sheets.ts';
import { aimAt, nearest, type Level } from './travel.ts';

/** As many as stand beside the pad without covering the map. */
const MOST = 9;

type Pad = NonNullable<TouchControlLayout['directionPad']>;
const pad = (center: string | null): Pad => ({
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
  center,
});

const MORE: TouchAction = { command: SHELL_COMMAND.palette, label: 'More' };
const TYPE: TouchAction = { command: SHELL_COMMAND.keyboard, label: 'Type' };
const CANCEL: TouchAction = { command: 'escape', label: 'Cancel' };
const lead = (action: TouchAction): TouchAction => ({ ...action, emphasis: 'primary' });

export interface Dock {
  /** What the player is at; the tests' names for it (docs/contributing/late-game-testing.md). */
  context: string;
  layout: TouchControlLayout;
  /** What the buttons made for this moment do, by their command. */
  plans: Record<string, Plan>;
}

/** Below a half the ways out are offered; below a third they lead. */
export const isHurt = ({ hp, maxHp }: Status): boolean => hp * 2 < maxHp;
export const isBad = ({ hp, maxHp }: Status): boolean => hp * 3 < maxHp;

export const distance = ([x, y]: readonly [number, number], to: { x: number; y: number }): number =>
  Math.max(Math.abs(to.x - x), Math.abs(to.y - y));

/** The creatures in view, the nearest first. */
export const foes = ({ at, monsters }: Scene): Creature[] =>
  [...monsters].sort((a, b) => distance(at, a) - distance(at, b));

/** A spell that fails more often than this, in percent, is no help in need. */
const WORTH_TRYING = 60;

/** The dock while it is put together: buttons, and what those made for the moment do. */
class Builder {
  readonly plans: Record<string, Plan> = {};
  readonly #actions = new Map<string, TouchAction>();
  readonly status: Status;
  readonly scene: Scene;
  readonly level: Level | null;

  constructor(status: Status, scene: Scene, level: Level | null) {
    this.status = status;
    this.scene = scene;
    this.level = level;
  }

  get roguelike(): boolean {
    return this.status.roguelike ?? false;
  }

  is(...states: Status['is']): boolean {
    return states.some((state) => this.status.is.includes(state));
  }

  /** Neither scrolls nor books can be read blind, confused or in the dark. */
  get reads(): boolean {
    return !this.is('blind', 'confused') && !this.status.dark;
  }

  get actions(): TouchAction[] {
    return [...this.#actions.values()];
  }

  add(action: TouchAction): void {
    if (!this.#actions.has(action.command)) this.#actions.set(action.command, action);
  }

  /** A button that does several things at once. */
  do(command: string, label: string, what: Plan): void {
    this.plans[command] = what;
    this.add({ command, label });
  }

  /** Uses the first thing of the pack that is known to be this; false if there is none. */
  item(verb: string, kind: (item: Item) => boolean, name: RegExp, label?: string): boolean {
    const index = findItem(this.scene, kind, name);
    if (index < 0) return false;
    const item = this.scene.pack[index]!;
    this.do(`${verb}:${index}`, label ?? shortName(item.text), doWith(verb, index, false, this.roguelike));
    return true;
  }

  /** The spells that can be cast now, with their books. */
  get spells(): { book: number; spell: Spell }[] {
    if (!this.reads) return [];
    return this.scene.books.flatMap(({ item, spells }) =>
      spells.filter(({ mana }) => mana <= this.status.mana).map((spell) => ({ book: item, spell })),
    );
  }

  spell(name: RegExp, direction: Direction | null = null): boolean {
    const found = this.spells.find(({ spell }) => name.test(spell.name) && spell.fail < WORTH_TRYING);
    if (!found) return false;
    const { book, spell } = found;
    const label = direction === null ? spell.name : `${spell.name} ${ARROWS[direction - 1]}`;
    this.do(`spell:${book}:${spell.key}`, label, cast(book, spell, this.status, direction));
    return true;
  }
}

/** (The game says "(0 charges)" of an identified one, and notes {empty} on one that was tried.) */
const isCharged = ({ text, note }: Item): boolean => !/\bempty\b|\(0 charges/.test(`${text} ${note}`);
const isStaff = (item: Item): boolean => item.sort === SORT.staff && isCharged(item);
const isWand = (item: Item): boolean => item.sort === SORT.wand && isCharged(item);
const isFood = ({ sort }: Item): boolean => sort === SORT.food;

/**
 * Names in the game's lists, which it shows once a thing is known
 * (tests/conformance/key-coverage.ts looks for each in src/data_treasure.cpp and
 * src/data_player.cpp). What cures what is in their flags there.
 */
export const THINGS = {
  /** The stronger ones first: a light cure is a waste of a turn when much is missing. */
  healing: [/\bHealing\b/, /Cure Critical Wounds/, /Cure Serious Wounds/, /Cure Light Wounds/],
  forConfusion: /Cure Critical Wounds|Cure Serious Wounds|\bHealing\b/,
  forBlindness: /Cure Light Wounds|Cure Serious Wounds|Cure Critical Wounds|\bHealing\b/,
  forPoison: /Neutralize Poison|Slow Poison|Cure Critical Wounds|\bHealing\b/,
  curing: /Curing/,
  haste: /Haste Self/,
  speed: /Speed/,
  phase: /Phase Door/,
  teleport: /Teleport/,
  teleportation: /Teleportation/,
  teleportAway: /Teleport Away/,
  recall: /Word-of-Recall/,
  lamp: /Brass Lantern/,
  /** What a wand is aimed at an enemy for. */
  wands:
    /Magic Missile|Stinking Cloud|Lightning Bolts|Frost Bolts|Fire Bolts|Lightning Balls|Cold Balls|Fire Balls|Acid Balls|Drain Life|Slow Monster|Sleep Monster|Confuse Monster/,
} as const;

export const SPELLS = {
  cures: [
    /^Heal$/,
    /^Cure Critical Wounds$/,
    /^Cure Serious Wounds$/,
    /^Cure Medium Wounds$/,
    /^Cure Light Wounds$/,
  ],
  forPoison: /^(Cure Poison|Neutralize Poison|Slow Poison)$/,
  food: /^Create Food$/,
  near: /^(Phase Door|Portal)$/,
  far: /^Teleport Self$/,
  away: /^Teleport Other$/,
  haste: /^Haste Self$/,
  attacks:
    /^(Magic Missile|Stinking Cloud|Lightning Bolt|Frost Bolt|Orb of Draining|Fire Bolt|Frost Ball|Fire Ball)$/,
  strong: /^(Lightning Bolt|Frost Bolt|Orb of Draining|Fire Bolt|Frost Ball|Fire Ball)$/,
} as const;

function cures(dock: Builder): void {
  const { status } = dock;
  if (dock.is('confused')) dock.item('quaff', isPotion, THINGS.forConfusion);
  if (dock.is('blind')) dock.item('quaff', isPotion, THINGS.forBlindness);
  if (dock.is('confused', 'blind')) dock.item('use-staff', isStaff, THINGS.curing);
  if (isHurt(status)) {
    THINGS.healing.some((name) => dock.item('quaff', isPotion, name));
    SPELLS.cures.some((name) => dock.spell(name));
  }
  if (dock.is('poisoned') && !dock.item('quaff', isPotion, THINGS.forPoison)) dock.spell(SPELLS.forPoison);
}

/** Ways out of a fight: stairs first, since a new level is the surest. Word of recall takes too long. */
function waysOut(dock: Builder): void {
  const { scene, status } = dock;
  if (scene.here?.kind === 'down') dock.add({ command: 'down', label: 'Down' });
  if (scene.here?.kind === 'up') dock.add({ command: 'up', label: 'Up' });
  const far = () =>
    (dock.reads && dock.item('read', isScroll, THINGS.teleport)) ||
    dock.spell(SPELLS.far) ||
    dock.item('use-staff', isStaff, THINGS.teleportation);
  const near = () => (dock.reads && dock.item('read', isScroll, THINGS.phase)) || dock.spell(SPELLS.near);
  // One jump away and one out of sight: the farther one first when it is bad.
  for (const way of isBad(status) || outmatched(scene, status) ? [far, near] : [near, far]) way();
  // Or the enemy goes.
  const target = dock.is('blind', 'confused') ? null : aimed(dock, BOLT_RANGE);
  if (target === null || dock.spell(SPELLS.away, target)) return;
  const wand = findItem(scene, isWand, THINGS.teleportAway);
  if (wand >= 0)
    dock.do(
      `aim:${wand}`,
      `Wand: ${shortName(scene.pack[wand]!.text)} ${ARROWS[target - 1]}`,
      doWith('aim', wand, false, dock.roguelike, target),
    );
}

/** Whose touch or gaze paralyses (src/data_creatures.cpp): one bad roll beside them can be the end. */
export const PARALYSING = ['Floating Eye', 'White Mushroom patch', 'Violet Mold', 'Iridescent Beetle'];
export const FREEDOM = /Free Action/;
const paralysing = (creature: Creature | undefined, { worn }: Scene): boolean =>
  PARALYSING.includes(creature?.name ?? '') && !worn.some(({ text }) => FREEDOM.test(text));

/**
 * The most that one breath can take: a third of the creature's highest hit points, or a quarter
 * where it is lightning (src/monster.cpp, src/data_creatures.cpp). Who has no more than that left
 * does not stay to find out.
 */
export const BREATH: Readonly<Record<string, number>> = {
  'Young Blue Dragon': 66,
  'Young White Dragon': 85,
  'Young Green Dragon': 85,
  'Young Black Dragon': 85,
  'Young Red Dragon': 96,
  'Mature White Dragon': 128,
  'Young Multi-Hued Dragon': 106,
  'Mature Blue Dragon': 96,
  'Mature Green Dragon': 128,
  'Mature Red Dragon': 160,
  'Mature Black Dragon': 154,
  'Mature Multi-Hued Dragon': 213,
  'Ancient White Dragon': 234,
  'Ancient Blue Dragon': 174,
  'Ancient Green Dragon': 240,
  'Ancient Black Dragon': 240,
  'Ancient Red Dragon': 280,
  'Ancient Multi-Hued Dragon': 693,
  Balrog: 1000,
};
const outmatched = ({ monsters }: Scene, { hp }: Status): boolean =>
  monsters.some(({ name }) => (BREATH[name ?? ''] ?? 0) >= hp);

/** Where speed decides a fight (the FAQ: the big dragons and the Emperor Lich), and one is ready to leave. */
const DEEP = 15;

/** Bolts fly 18 squares (src/config.cpp); a light thing is thrown at most ten. */
const BOLT_RANGE = 18;
const THROW_RANGE = 10;

/** Towards the nearest creature that stands in one of the eight directions. */
function aimed({ scene, level }: Builder, range: number): Direction | null {
  const creatures = foes(scene);
  for (const foe of level ? creatures : []) {
    const direction = aimAt(level!, scene.at, foe, creatures, range);
    if (direction !== null) return direction;
  }
  return null;
}

/** A cheap one if a strong one would take much of the mana; the strongest when it matters. */
function attackSpell(dock: Builder): Builder['spells'][number] | undefined {
  const { status } = dock;
  const known = dock.spells
    .filter(({ spell }) => SPELLS.attacks.test(spell.name) && spell.fail < WORTH_TRYING)
    .sort((a, b) => a.spell.mana - b.spell.mana);
  const worth = isHurt(status) ? known : known.filter(({ spell }) => spell.mana * 6 <= status.maxMana);
  return worth.at(-1) ?? known[0];
}

/** Attacks from a distance. */
function shots(dock: Builder): void {
  const { scene, status } = dock;
  if (dock.is('blind', 'confused')) return;
  const target = aimed(dock, BOLT_RANGE);
  if (target) {
    const arrow = ARROWS[target - 1];
    const chosen = attackSpell(dock);
    if (chosen)
      dock.do(
        `spell:${chosen.book}:${chosen.spell.key}`,
        `${chosen.spell.name} ${arrow}`,
        cast(chosen.book, chosen.spell, status, target),
      );
    const near = aimed(dock, THROW_RANGE);
    if (near) {
      const at = ARROWS[near - 1];
      const ammunition = LAUNCHERS.find(([, launcher]) => wields(scene, launcher))?.[0];
      const missile = [
        ...(ammunition === undefined ? [] : [findItem(scene, ({ sort }) => sort === ammunition)]),
        findItem(scene, ({ sort }) => sort === SORT.flask),
        findItem(scene, ({ sort }) => sort >= SORT.shot && sort <= SORT.arrow),
      ].find((index) => index >= 0);
      if (missile !== undefined)
        dock.do(
          `throw:${missile}`,
          `${shortName(scene.pack[missile]!.text)} ${at}`,
          doWith('throw', missile, false, dock.roguelike, near),
        );
    }
    const wand = findItem(scene, isWand, THINGS.wands);
    if (wand >= 0)
      dock.do(
        `aim:${wand}`,
        `Wand: ${shortName(scene.pack[wand]!.text)} ${arrow}`,
        doWith('aim', wand, false, dock.roguelike, target),
      );
  }
}

/** Whether what comes first is clearly the thing to do. */
function fight(dock: Builder): boolean {
  const { scene, status } = dock;
  const [first] = foes(scene);
  const beside = first !== undefined && distance(scene.at, first) <= 1;
  // Who is afraid cannot strike.
  const attack = () => {
    if (beside && !dock.is('afraid')) dock.add({ command: OWN.attack, label: 'Attack' });
  };
  const blinded = dock.is('blind', 'confused');
  if (isBad(status) || outmatched(scene, status)) {
    if (blinded) cures(dock);
    waysOut(dock);
    cures(dock);
    attack();
    shots(dock);
    return true;
  }
  if (blinded) cures(dock);
  // Beside the character a blow is worth more than a throw, but not to who lives by spells,
  // and not beside what paralyses.
  const deadly = paralysing(first, scene);
  if (status.class !== 'Mage' && !deadly) attack();
  shots(dock);
  attack();
  const strikes = dock.actions.length > 0 && !(dock.actions[0]?.command === OWN.attack && deadly);
  // Without light nobody can be seen coming, and nothing can be read.
  if (scene.light === 0) light(dock);
  if (isHurt(status)) {
    waysOut(dock);
    cures(dock);
  }
  const deep = status.depth >= DEEP;
  if (deep && !/fast/i.test(status.speed ?? '')) {
    if (!dock.item('quaff', isPotion, THINGS.haste) && !dock.spell(SPELLS.haste))
      dock.item('use-staff', isStaff, THINGS.speed);
  }
  if (deep || scene.here?.kind === 'down' || scene.here?.kind === 'up') waysOut(dock);
  return strikes || isHurt(status);
}

const NEAR: Partial<
  Record<Scene['near'][number]['kind'], { command: string; label: string; times: number }>
> = {
  door: { command: 'open', label: 'Open', times: 20 },
  chest: { command: 'open', label: 'Open chest', times: 20 },
  trap: { command: 'disarm', label: 'Disarm', times: 10 },
  rubble: { command: OWN.tunnel, label: 'Clear rubble', times: 99 },
  ore: { command: OWN.tunnel, label: 'Dig', times: 99 },
};

/** Turns of light at which it is time to do something: the game warns below 40. */
export const LOW_LIGHT = 200;

/** What cannot wait, though nobody is near. */
function pressing(dock: Builder): void {
  cures(dock);
  if (dock.is('weak', 'hungry')) {
    if (!dock.item('eat', isFood, /./, 'Eat')) dock.spell(SPELLS.food);
  }
  if (dock.status.depth > 0 || dock.status.dark) light(dock);
}

function light(dock: Builder): void {
  const { scene } = dock;
  if (scene.light < LOW_LIGHT) {
    const lamp = scene.worn.some(({ sort, text }) => sort === SORT.light && THINGS.lamp.test(text));
    if (lamp && findItem(scene, ({ sort }) => sort === SORT.flask) >= 0)
      dock.add({ command: 'fill', label: 'Fill lamp' });
    else dock.item('wear', ({ sort }) => sort === SORT.light, /./, 'Light');
  }
}

function quiet(dock: Builder): void {
  const { scene, status } = dock;
  const { here } = scene;
  if (here?.kind === 'down') dock.add({ command: 'down', label: 'Down' });
  if (here?.kind === 'up') dock.add({ command: 'up', label: 'Up' });
  if (here?.kind === 'shop') dock.add({ command: 'stay', label: 'Enter' });
  if (here?.kind === 'item' || here?.kind === 'gold') dock.add({ command: 'stay', label: 'Pick up' });
  for (const { kind, dir } of scene.near) {
    const entry = NEAR[kind];
    if (!entry) continue;
    const { command, label, times } = entry;
    dock.do(
      `${command}:${dir}`,
      `${label} ${ARROWS[dir - 1]}`,
      repeated(times, directed(command, dir as Direction, dock.roguelike), dock.roguelike),
    );
    break;
  }
  if (dock.is('study') && status.casts) dock.add({ command: 'learn', label: 'Learn' });
  // Not needed in the town by day, but it is where one gets ready.
  light(dock);
  if (status.hp < status.maxHp || status.mana < status.maxMana || dock.is('blind', 'confused', 'afraid'))
    dock.do('rest-whole', 'Rest', restUntilWhole(dock.roguelike));
}

/** `R`, and `*` for "how long?": until all is well or something happens. */
export const restUntilWhole = (roguelike: boolean): Plan =>
  plan(keyOf('rest', roguelike)!, { on: ['text'], keys: [code('*'), RETURN] });

/** The way on: to known stairs, and in the town to the shops. */
function onward(dock: Builder): void {
  const { scene, status, level } = dock;
  if (status.depth === 0) {
    if (status.deepest > 0 && !dock.is('recall') && dock.reads)
      dock.item('read', isScroll, THINGS.recall, 'Recall');
    dock.add({ command: OWN.toShop, label: 'Shops' });
  }
  if (level && scene.here?.kind !== 'down' && nearest(level, scene.at, '>'))
    dock.add({ command: OWN.toDown, label: 'To stairs', alternates: [OWN.toUp] });
  else if (level && status.depth > 0 && scene.here?.kind !== 'up' && nearest(level, scene.at, '<'))
    dock.add({ command: OWN.toUp, label: 'To stairs up' });
}

function always(dock: Builder): TouchAction[] {
  const { scene, status } = dock;
  const has = (kind: (item: Item) => boolean) => scene.pack.some(kind);
  const bag: TouchAction = {
    command: 'inventory',
    label: 'Bag',
    alternates: [
      ...(has(isPotion) ? ['quaff'] : []),
      ...(has(isScroll) ? ['read'] : []),
      ...(has(isFood) ? ['eat'] : []),
      ...(has(isWand) ? ['aim'] : []),
      ...(has(isStaff) ? ['use-staff'] : []),
      'throw',
      'wear',
      'drop',
    ].slice(0, 6),
  };
  const magic = status.casts === 'prayers' ? 'pray' : 'cast';
  const spells = scene.books.some((book) => book.spells.length > 0);
  return [
    ...(status.casts && spells ? [{ command: magic, alternates: ['browse', 'learn'] }] : []),
    bag,
    {
      command: AROUND,
      label: 'Look',
      alternates: ['look', 'character', 'map', 'identify', 'search', 'search-mode', SHELL_COMMAND.log],
    },
    MORE,
  ];
}

/** The game's look in all directions at once; `look` itself asks for one. */
const AROUND = 'look-around';

const RUN: TouchAction = {
  command: OWN.run,
  label: 'Run',
  alternates: [OWN.tunnel, 'open', 'close', 'disarm', 'bash', 'search'],
};

/** Offered, but no better than walking on: who comes down stairs stands on stairs up. */
const CHOICES = new Set(['up', 'rest-whole', 'stay', OWN.toShop, OWN.toDown, OWN.toUp]);

function onMap(dock: Builder): TouchAction[] {
  const { scene, status } = dock;
  const [first] = foes(scene);
  // In the town most people only pass by.
  const fighting = first !== undefined && (status.depth > 0 || distance(scene.at, first) <= 1);
  let urgent: boolean;
  if (fighting) urgent = fight(dock);
  else {
    pressing(dock);
    urgent = dock.actions.length > 0;
    quiet(dock);
    onward(dock);
  }
  const rest = [...(fighting ? [] : [RUN]), ...always(dock)];
  const chosen = dock.actions.slice(0, MOST - rest.length);
  const [one, ...others] = chosen;
  if (!one) return rest;
  const leads =
    urgent || (!fighting && !CHOICES.has(one.command)) || (one.command === 'stay' && status.depth > 0);
  return [leads ? lead(one) : one, ...others, ...rest];
}

/** The game's own screen is shown: a button for each answer its lists have. */
function answers(view: View, things: boolean): TouchAction[] {
  const short = (label: unknown) =>
    typeof label !== 'string'
      ? ''
      : things
        ? shortName(label) || label
        : label.replace(/(.{24}\S*).*/s, '$1');
  const rows = (view.sheet.items ?? []).filter(({ id, disabled }) => view.replies[id] && !disabled);
  return [
    ...rows.map(({ id, key, label }) => ({
      command: `reply:${id}`,
      label: `${key ? `${key} ` : ''}${short(label)}`,
    })),
    ...(view.sheet.actions ?? []).map(({ id, label }) => ({ command: `reply:${id}`, label })),
  ];
}

/** `latch`: Run or Tunnel was chosen, and the direction is still to come. */
export function dockFor(
  { ask, status, scene }: Ask,
  level: Level | null,
  latch: string | null,
  view: View | null,
): Dock {
  const plain = (context: string, actions: TouchAction[], center: string | null = null): Dock => ({
    context,
    layout: { directionPad: pad(center), actions, palette: [] },
    plans: {},
  });
  const palette = [...PALETTE, ...(status?.wizard ? WIZARD_PALETTE : [])];
  const reading = (context: string, actions: TouchAction[]): Dock => ({
    context,
    layout: { reading: true, actions, palette: [] },
    plans: {},
  });
  if (latch && ask.kind === 'command') return plain('direction', [CANCEL]);
  switch (ask.kind) {
    case 'command': {
      if (!status || !scene) break;
      const dock = new Builder(status, scene, level);
      const actions = onMap(dock);
      return {
        context: 'map',
        layout: { directionPad: pad('stay'), actions, palette },
        plans: { ...dock.plans, [AROUND]: directed('look', 5, dock.roguelike) },
      };
    }
    case 'count':
      if (!ask.command) break;
      return {
        context: 'count',
        layout: {
          directionPad: pad('stay'),
          actions: [
            { command: 'search' },
            { command: OWN.tunnel },
            { command: 'open' },
            { command: 'disarm' },
            { command: 'bash' },
            CANCEL,
            MORE,
          ],
          palette,
        },
        plans: {},
      };
    case 'direction':
      return ask.map
        ? plain('locate', [{ command: 'escape', label: 'Done' }])
        : plain('direction', [CANCEL], ask.self ? 'stay' : null);
    case 'look':
      return reading('look', [
        ...(ask.recall ? [{ command: 'recall', label: 'Recall' }] : []),
        { command: 'escape', label: 'Done' },
        lead({ command: 'space', label: 'Next' }),
      ]);
    case 'more':
    case 'notice':
      return reading('more', [{ command: 'space', label: 'Continue', emphasis: 'primary', wide: true }]);
    case 'map':
      return reading('level', [{ command: 'space', label: 'Close', emphasis: 'primary', wide: true }]);
    default:
  }
  // The game's list of the pack or of what is worn has its own keys, the same in both sets.
  if (ask.kind === 'gear' && view) {
    const pack = ask.shows !== 'worn';
    const keys: [string, string][] = [
      pack ? ['e', 'What you wear'] : ['i', 'Pack'],
      ...((scene?.worn.length ?? 0) > 0 ? [['t', 'Take off'] as [string, string]] : []),
      ['w', 'Wear'],
      ['x', 'Swap weapons'],
      ['d', 'Drop'],
    ];
    const dock = reading('gear', [
      ...keys.map(([key, label]) => ({ command: `gear:${key}`, label: `${key} ${label}` })),
      { command: 'escape', label: 'Back' },
    ]);
    return {
      ...dock,
      plans: Object.fromEntries(keys.map(([key]) => [`gear:${key}`, plan(code(key))])),
    };
  }
  // A dialog is open; or the game draws its own screen, with its own keys.
  const things = isStore(ask) || ask.kind === 'item' || ask.kind === 'ring';
  const own = view ? answers(view, things) : [];
  const typed = view?.sheet.input !== undefined || own.length === 0;
  return {
    ...reading(isStore(ask) ? 'store' : ask.kind, [
      ...own,
      ...(typed ? [TYPE, { command: 'enter' }] : []),
      ...(own.length === 0 ? [{ command: 'space' }] : []),
      // (While someone is made, Escape only says yes.)
      ...(ask.kind === 'create' || ask.kind === 'splash' ? [] : [{ command: 'escape', label: 'Back' }]),
    ]),
  };
}
