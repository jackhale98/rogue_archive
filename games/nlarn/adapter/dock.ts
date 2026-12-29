// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The buttons under the map: what fits the moment, from what the game itself
 * says of it (Scene in ask.ts) and what the player knows of their things. Which
 * of them lead follows how the game is played: docs/design/mobile-play.md,
 * "NLarn", names the sources.
 */
import { SHELL_COMMAND, type TouchAction, type TouchControlLayout } from '@rogue-archive/game-api';
import type { Ask, Monster, Scene, Spell, Status } from './ask.ts';
import {
  ARROWS,
  directionKey,
  eventOf,
  OWN,
  PALETTE,
  plan,
  towards,
  WIZARD_PALETTE,
  type Direction,
  type Plan,
} from './input.ts';
import type { View } from './sheets.ts';
import { capital, plain, shortName } from './text.ts';
import {
  aimAt,
  canCast,
  cast,
  CURE,
  distance,
  GREAT,
  has,
  isCarried,
  LATE,
  nearest,
  PLACES,
  POTIONS,
  RESISTS,
  SCROLLS,
  THREAT,
  THROWN,
  travelTo,
  doWith,
} from './things.ts';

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
const BACK: TouchAction = { command: 'escape', label: 'Back' };
const CANCEL: TouchAction = { command: 'escape', label: 'Cancel' };
const ENTER: TouchAction = { command: 'enter', label: 'Enter' };
const SCROLL: TouchAction[] = [
  { command: 'cursor-up', label: '▲' },
  { command: 'cursor-down', label: '▼' },
];
/** Beside a map that is held sideways a word has room for twelve letters. */
const SHORTER: Record<string, string> = { Teleportation: 'Teleport', Invulnerability: 'Invulnerable' };
const named = (text: string): string => SHORTER[shortName(text)] ?? shortName(text);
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

/** What the game itself takes for a danger, the nearest first. */
export const foes = ({ monsters }: Scene): Monster[] => monsters.filter(({ foe }) => foe);

/** What the monsters in view can take in two turns is all there is left. */
export const outmatched = (scene: Scene, { hp }: Status): boolean =>
  foes(scene).reduce((sum, { what }) => sum + (THREAT[what] ?? 0), 0) * 2 >= hp;

/** The dock while it is put together: buttons, and what those made for the moment do. */
class Builder {
  readonly plans: Record<string, Plan> = {};
  readonly #actions = new Map<string, TouchAction>();
  readonly status: Status;
  readonly scene: Scene;

  constructor(status: Status, scene: Scene) {
    this.status = status;
    this.scene = scene;
  }

  is(...effects: string[]): boolean {
    return has(this.status, ...effects);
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

  /** Uses the first of these the player has; false if there is none. */
  item(verb: 'quaff' | 'read', kinds: readonly string[]): boolean {
    if (verb === 'read' && this.is('ET_BLINDNESS')) return false;
    for (const kind of kinds) {
      const found = this.scene.pack.find(({ what, text }) => what === kind && !/\bcursed\b/.test(text));
      if (!found) continue;
      this.do(`${verb}:${kind}`, named(found.text), doWith(verb, found));
      return true;
    }
    return false;
  }

  /** A spell that can be cast now and mostly works. */
  known(code: string): Spell | undefined {
    if (this.is('ET_CONFUSION')) return undefined;
    return this.scene.spells.find((spell) => spell.code === code && works(spell, this.status));
  }

  spell(code: string, target?: Monster): boolean {
    const spell = this.known(code);
    if (!spell || (target && resists(code, target))) return false;
    this.do(`spell:${code}`, `${named(spell.name)}${this.arrow(target)}`, cast(spell, target));
    return true;
  }

  arrow(target?: Monster): string {
    return target ? ` ${ARROWS[towards(this.scene.at, [target.x, target.y]) - 1]}` : '';
  }
}

/** It fails half of the time or more otherwise (spell_cast() in src/spells.c: chance of 15). */
const works = (spell: Spell, status: Status): boolean =>
  canCast(spell, status) && status.intelligence[0] - 2 * (spell.level - spell.knowledge) >= 8;
const resists = (code: string, { what }: Monster): boolean => (RESISTS[code] ?? []).includes(what);

function cures(dock: Builder): void {
  const { status } = dock;
  if (dock.is('ET_BLINDNESS') && !dock.item('quaff', POTIONS.sight)) dock.spell('cbl');
  if (isHurt(status)) {
    dock.item('quaff', isBad(status) ? POTIONS.healing : [...POTIONS.healing].reverse());
    dock.spell('hel');
  }
  if (dock.is('ET_POISON') && !dock.spell('cpo')) dock.item('quaff', POTIONS.poison);
}

/** Ways out of a fight. Nobody follows over the stairs; the scroll leads to another level. */
function waysOut(dock: Builder): void {
  const { scene, status } = dock;
  stairs(dock);
  if (status.map > 0) dock.item('read', SCROLLS.away);
  const [first] = foes(scene);
  if (first && dock.spell('tel', first)) return;
  if (dock.spell('stp') || dock.item('read', SCROLLS.hold)) return;
  // One that is held or asleep does not count any more.
  if (first && (dock.spell('hld', first) || dock.spell('sle', first))) return;
  dock.spell('sca');
}

function stairs(dock: Builder): void {
  const { what } = dock.scene.here;
  if (what === undefined) return;
  if ((PLACES.up as readonly string[]).includes(what)) dock.add({ command: 'up', label: 'Up' });
  if ((PLACES.down as readonly string[]).includes(what)) dock.add({ command: 'down', label: 'Down' });
  if (what === PLACES.volcano) dock.add({ command: 'down', label: 'Volcano' });
}

/**
 * What a spell does to one monster, on average (spell_type_ray(), _point() and _blast()
 * in src/spells.c). A blast of fire or cold is as wide as two squares on each side.
 */
const DAMAGE: Record<string, (knowledge: number, level: number) => number> = {
  mle: (knowledge, level) => 3.5 * knowledge + level,
  ssp: (knowledge, level) => 13.5 * knowledge + 2 * level,
  bal: (knowledge, level) => 11 * knowledge + level,
  cld: (knowledge, level) => 11 * knowledge + level,
  lit: (knowledge, level) => 14.5 * knowledge + level,
  dry: (knowledge, level) => 32 + 8 * knowledge + level,
  fgr: (knowledge) => 60 + 15 * knowledge,
};
export const ATTACK_SPELLS: readonly string[] = Object.keys(DAMAGE);
const BLASTS = ['bal', 'cld'];

/** The one that does most, but no more than a fifth of the mana for it unless it matters. */
function attackSpell(dock: Builder, target: Monster): string | undefined {
  const { scene, status } = dock;
  const matters = isHurt(status) || (THREAT[target.what] ?? 0) > 0;
  const does = (code: string): number => {
    const { knowledge } = dock.known(code)!;
    const many = BLASTS.includes(code) ? foes(scene).filter((foe) => near(foe, target)).length : 1;
    return DAMAGE[code]!(knowledge, status.level) * many;
  };
  const known = ATTACK_SPELLS.filter(
    (code) =>
      dock.known(code) &&
      !resists(code, target) &&
      // It would burn the character, too.
      !(BLASTS.includes(code) && distance(scene.at, target) <= 2),
  ).sort((a, b) => does(b) - does(a));
  const worth = known.filter((code) => matters || dock.known(code)!.level * 5 <= status.mp);
  return worth[0];
}
const near = (one: Monster, other: Monster): boolean => distance([one.x, one.y], other) <= 2;

/** Ammunition for the weapon that is wielded is ready. */
export const canFire = ({ pack }: Scene): boolean =>
  pack.some(({ worn, ranged }) => worn && ranged) &&
  pack.some(({ worn, sort }) => worn && sort === 'IT_AMMO');

/** Attacks from a distance, the strongest means of the game. */
function shots(dock: Builder): void {
  const { scene } = dock;
  const [target] = foes(scene);
  if (!target || dock.is('ET_BLINDNESS')) return;
  if (canFire(scene))
    dock.do('fire-at', `Fire${dock.arrow(target)}`, plan([eventOf('fire')!], aimAt(target)));
  const code = attackSpell(dock, target);
  if (code !== undefined) dock.spell(code, target);
  const thrown = scene.pack.find(
    ({ what = '', worn, text }) => !worn && THROWN.includes(what) && !/\bcursed\b/.test(text),
  );
  if (thrown)
    dock.do(
      `throw:${thrown.what}`,
      `Throw ${shortName(thrown.text).toLowerCase()}${dock.arrow(target)}`,
      doWith('throw', thrown, { target }),
    );
}
/** Whether what comes first is clearly the thing to do. */
function fight(dock: Builder): boolean {
  const { scene, status } = dock;
  const [first] = foes(scene);
  if (!first) return false;
  const beside = distance(scene.at, first) <= 1;
  const attack = () => {
    if (beside) dock.add({ command: OWN.attack, label: `Attack${dock.arrow(first)}` });
  };
  if (isBad(status) || outmatched(scene, status)) {
    if (dock.is('ET_BLINDNESS')) cures(dock);
    waysOut(dock);
    cures(dock);
    // With nothing better to do, from as far away as possible.
    if (beside) attack();
    shots(dock);
    return dock.actions.length > 0;
  }
  if (dock.is('ET_BLINDNESS')) cures(dock);
  // Who stands beside what paralyses with its look had better not.
  const still = PARALYSING.includes(first.what);
  const strong = foes(scene).some(({ what }) => (THREAT[what] ?? 0) >= GREAT);
  if (strong && !beside) prepare(dock);
  if (!still) attack();
  shots(dock);
  attack();
  const strikes = dock.actions.length > 0;
  if (strong) prepare(dock);
  if (isHurt(status)) {
    waysOut(dock);
    cures(dock);
  } else {
    stairs(dock);
    if (strong) waysOut(dock);
  }
  return strikes;
}

/** Whose look paralyses; it hardly moves, so it is left alone or killed from afar. */
export const PARALYSING = ['MT_FLOATING_EYE'];

function prepare(dock: Builder): void {
  if (!dock.is('ET_SPEED') && !dock.item('read', SCROLLS.speed)) dock.spell('has');
  if (!dock.is('ET_INVULNERABILITY', 'ET_PROTECTION') && !dock.spell('glo')) dock.spell('pro');
}

const DRAINED = ['ET_DEC_CON', 'ET_DEC_DEX', 'ET_DEC_INT', 'ET_DEC_STR', 'ET_DEC_WIS', 'ET_DEC_RND'];

/** What cannot wait, though nobody is near. */
function pressing(dock: Builder): void {
  cures(dock);
  if (dock.is('ET_DIZZINESS', ...DRAINED)) dock.item('quaff', POTIONS.recovery);
}

/** Furniture one can do several things with: the game's own menu for the square has them. */
const FURNITURE: Record<string, string> = {
  LS_ALTAR: 'Altar',
  LS_FOUNTAIN: 'Fountain',
  LS_THRONE: 'Throne',
};

function quiet(dock: Builder, been: boolean): void {
  const { scene, status } = dock;
  const { what = '', items = [] } = scene.here;
  if (items.length > 0) dock.add({ command: 'pick-up', label: 'Pick up' });
  if (items.some(({ sort }) => sort === 'IT_CONTAINER')) dock.add({ command: 'open', label: 'Open' });
  stairs(dock);
  if ((PLACES.buildings as readonly string[]).includes(what) && !been)
    dock.add({ command: 'down', label: 'Enter' });
  if (FURNITURE[what]) dock.add({ command: OWN.here, label: FURNITURE[what] });
  const door = scene.near.find((beside) => beside.what === 'LS_CLOSEDDOOR');
  if (door) beside(dock, 'open', 'Open', door.dir as Direction);
  if (tired(status)) dock.add({ command: 'rest', label: 'Rest' });
}

/** They have just come out of it: the way on comes first. */
function again(dock: Builder): void {
  if ((PLACES.buildings as readonly string[]).includes(dock.scene.here.what ?? ''))
    dock.add({ command: 'down', label: 'Enter' });
}

function beside(dock: Builder, command: string, label: string, direction: Direction): void {
  dock.do(
    `${command}:${direction}`,
    `${label} ${ARROWS[direction - 1]}`,
    // With only one door there the game does not ask.
    plan([eventOf(command)!], { on: ['direction'], give: () => [directionKey(direction)] }),
  );
}

const tired = (status: Status): boolean =>
  status.hp < status.maxHp ||
  status.mp < status.maxMp ||
  has(status, 'ET_BLINDNESS', 'ET_CONFUSION', 'ET_DIZZINESS', 'ET_SICKNESS');

/** The way on: home with the cure, to known stairs, and in the town to its buildings. */
function onward(dock: Builder, tripping: boolean): void {
  const { scene, status } = dock;
  if (tripping) dock.add({ command: 'travel-on', label: 'Go on' });
  const home = scene.pack.some(isCarried(CURE));
  if (status.map === 0) {
    const house = scene.landmarks.find(({ what }) => what === PLACES.home);
    if (home && house && scene.here.what !== PLACES.home) dock.do('home', 'Home', travelTo(house));
    dock.add({ command: OWN.places, label: 'Places' });
  }
  if (status.left < LATE) dock.item('read', SCROLLS.time);
  const ways = home && status.map > 0 ? [OWN.toUp, OWN.toDown] : [OWN.toDown, OWN.toUp];
  for (const way of ways) {
    const down = way === OWN.toDown;
    const kinds = down ? PLACES.down : PLACES.up;
    if ((kinds as readonly string[]).includes(scene.here.what ?? '') || !nearest(scene, kinds)) continue;
    const label = status.map === 0 ? 'To the caverns' : down ? 'To stairs down' : 'To stairs up';
    dock.add({ command: way, label, alternates: ways.filter((other) => other !== way) });
    break;
  }
  const trap = scene.near.find((beside) => beside.trap);
  if (trap) beside(dock, 'disarm', 'Disarm', trap.dir as Direction);
}

function always({ scene }: Builder): TouchAction[] {
  const any = (...sorts: string[]) => scene.pack.some(({ sort }) => sorts.includes(sort));
  const bag: TouchAction = {
    command: 'inventory',
    label: 'Bag',
    alternates: [
      ...(any('IT_POTION') ? ['quaff'] : []),
      ...(any('IT_SCROLL', 'IT_BOOK') ? ['read'] : []),
      'equip',
      'take-off',
      'drop',
      'throw',
      'swap',
    ].slice(0, 6),
  };
  return [
    ...(scene.spells.length > 0
      ? [{ command: 'cast', label: 'Cast', ...(scene.lastSpell ? { alternates: ['cast-again'] } : {}) }]
      : []),
    bag,
    {
      command: 'look',
      label: 'Look',
      alternates: [OWN.character, 'look-here', OWN.places, 'worn', 'search', 'history'],
    },
    MORE,
  ];
}

const RUN: TouchAction = {
  command: OWN.run,
  label: 'Run',
  alternates: [OWN.here, 'travel', 'open', 'close', 'search', 'disarm'],
};

/** Offered, but no better than walking on: who comes down stairs stands on stairs up. */
const CHOICES = new Set<string>(['up', 'rest', OWN.places, OWN.toDown, OWN.toUp, OWN.here]);

function onMap(dock: Builder, { tripping = false, been = false }: Moment): TouchAction[] {
  const { scene } = dock;
  const fighting = foes(scene).length > 0;
  let urgent: boolean;
  if (fighting) urgent = fight(dock);
  else {
    pressing(dock);
    urgent = dock.actions.length > 0;
    quiet(dock, been);
    onward(dock, tripping);
    again(dock);
  }
  const rest = [...(fighting ? [] : [RUN]), ...always(dock)];
  const chosen = dock.actions.slice(0, MOST - rest.length);
  const [one, ...others] = chosen;
  if (!one) return rest;
  const leads = fighting ? urgent : urgent || !(CHOICES.has(one.command) || one.command.startsWith('disarm'));
  return [leads ? lead(one) : one, ...others, ...rest];
}

/** The game's own screen is shown: a button for each answer, or the keys to move about in a long list. */
function answers({ ask }: Ask, view: View): TouchAction[] {
  const reply = (id: string, label: string, key?: string): TouchAction => ({
    command: `reply:${id}`,
    label: `${key ? `${key} ` : ''}${label}`,
  });
  switch (ask.kind) {
    case 'yesno':
      return ask.options.map(({ text }, i) => reply(['yes', 'no'][i]!, text));
    case 'menu':
      if (ask.options.length > 12) return [...SCROLL, BACK, ENTER];
      return [
        ...ask.options.flatMap(({ text, key, off }, i) => (off ? [] : [reply(String(i), plain(text), key)])),
        ...(view.cancel ? [BACK] : []),
      ];
    case 'pickup':
      return [...ask.sorts.map(({ text, key }, i) => reply(String(i), capital(text), key)), BACK];
    case 'list': {
      // For the thing that is selected on the game's screen: "u" takes off what is worn, and uses what is not.
      const keys = new Map<string, string[]>();
      for (const { key, text, for: things } of ask.actions ?? [])
        if (things.length > 0) keys.set(key, [...(keys.get(key) ?? []), plain(text)]);
      return [
        ...[...keys].map(([key, does]) => ({ command: `key:${key}`, label: `${key} ${does.join(' / ')}` })),
        ...SCROLL,
        BACK,
        ...(ask.actions ? [] : [ENTER]),
      ];
    }
    case 'spells':
    case 'monsters':
      return [...SCROLL, BACK, ENTER];
    case 'count':
      return [
        { command: 'cursor-down', label: '−' },
        { command: 'cursor-up', label: '+' },
        TYPE,
        BACK,
        ENTER,
      ];
    case 'text':
      return [TYPE, BACK, ENTER];
    case 'history':
      return [
        ...SCROLL,
        { command: 'page-up', label: 'Page up' },
        { command: 'page-down', label: 'Page down' },
        { command: 'escape', label: 'Close' },
      ];
    default:
      return [...SCROLL, lead({ command: 'enter', label: 'Continue' })];
  }
}

/** The names of what a target is wanted for. */
const confirmation = ({ ask }: Ask): string =>
  ask.kind !== 'position' ? '' : ask.travel ? 'Travel here' : ask.radius || ask.ray ? 'Here' : 'Select';

/** What the game does not say, but the page knows. */
export interface Moment {
  /** Run was chosen, and the direction is still to come. */
  latch?: boolean;
  /** A journey was broken off. */
  tripping?: boolean;
  /** The player has just been in the building here. */
  been?: boolean;
}

export function dockFor(asked: Ask, moment: Moment, view: View | null): Dock {
  const { ask, status, scene } = asked;
  const onPad = (context: string, actions: TouchAction[], center: string | null = null): Dock => ({
    context,
    layout: { directionPad: pad(center), actions, palette: [] },
    plans: {},
  });
  switch (ask.kind) {
    case 'run':
      return onPad('direction', [CANCEL]);
    case 'direction':
      return onPad('direction', [CANCEL], ask.directions.includes(5) ? 'stay' : null);
    case 'position': {
      const looks = /examine/.test(ask.text);
      const some = scene !== null && scene.monsters.length > 0;
      const next: TouchAction = { command: 'next', label: 'Next' };
      return onPad(looks ? 'look' : 'target', [
        ...(looks ? [] : [lead({ command: 'enter', label: confirmation(asked) })]),
        ...(some ? [looks ? lead(next) : next] : []),
        looks ? { command: 'escape', label: 'Done' } : CANCEL,
      ]);
    }
    case 'command': {
      if (moment.latch) return onPad('direction', [CANCEL]);
      if (!status || !scene) break;
      const dock = new Builder(status, scene);
      const actions = onMap(dock, moment);
      const palette = [...PALETTE, ...(status.wizard ? WIZARD_PALETTE : [])];
      return { context: 'map', layout: { directionPad: pad('stay'), actions, palette }, plans: dock.plans };
    }
    default:
  }
  // A dialog is open; or the game draws its own screen, with its own keys.
  return {
    context: ask.kind,
    layout: { reading: true, actions: view ? answers(asked, view) : [BACK, ENTER], palette: [] },
    plans: {},
  };
}
