// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The buttons under the map: what fits the moment, from what the game itself
 * says of it (Scene in ask.ts). Which of them lead follows how the game is
 * played: docs/design/mobile-play.md, "IVAN", names the sources.
 */
import { SHELL_COMMAND, type TouchAction, type TouchControlLayout } from '@rogue-archive/game-api';
import type { Ask, Scene, Status } from './ask.ts';
import { OWN, PALETTE } from './input.ts';
import { isGo, overviewKeys } from './sheets.ts';

/** Players wait about three hours between two prayers to the same god. */
export const PRAYER_MINUTES = 180;
/** As many as stand beside the pad without covering the map. */
const MOST = 9;

type Pad = NonNullable<TouchControlLayout['directionPad']>;
const PAD: Omit<Pad, 'center'> = {
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
};
const pad = (center: string | null): Pad => ({ ...PAD, center });

const MORE: TouchAction = { command: SHELL_COMMAND.palette, label: 'More' };
const TYPE: TouchAction = { command: SHELL_COMMAND.keyboard, label: 'Type' };
const CANCEL: TouchAction = { command: 'escape', label: 'Cancel' };
const lead = (action: TouchAction): TouchAction => ({ ...action, emphasis: 'primary' });

export interface Dock {
  /** What the player is at; the tests' names for it (docs/contributing/late-game-testing.md). */
  context: string;
  layout: TouchControlLayout;
}

/** A god who may listen: known, not asked too lately, and not known to be angry. */
export const mayPray = ({ gods }: Scene): boolean =>
  gods.some(({ prayed, mood }) => (prayed === undefined || prayed >= PRAYER_MINUTES) && (mood ?? 0) >= 0);

const lostLimb = ({ body }: Status): boolean => body.some(({ hp }) => hp === undefined);

const BAG = (scene: Scene): TouchAction => {
  const { carried } = scene;
  return {
    command: 'inventory',
    label: 'Bag',
    alternates: [
      'equipment',
      ...(carried.eat || scene.here.edible ? ['eat'] : []),
      ...(carried.drink ? ['drink'] : []),
      ...(carried.read ? ['read'] : []),
      ...(carried.apply ? ['apply'] : []),
      ...(carried.zap ? ['zap'] : []),
      ...(carried.items > 0 ? ['drop'] : []),
    ].slice(0, 6),
  };
};
const LOOK: TouchAction = {
  command: 'look',
  label: 'Look',
  alternates: [OWN.character, 'map-notes', 'search', SHELL_COMMAND.log],
};

/** What stands on this very square, the most useful first. */
function here({ here: at, carried, hunger }: Scene): TouchAction[] {
  const found: TouchAction[] = [];
  if (at.down) found.push({ command: 'descend', label: 'Down' });
  if (at.up) found.push({ command: 'ascend', label: 'Up' });
  if (at.items) found.push({ command: 'pick-up', label: at.shop ? 'Buy' : 'Pick up' });
  if (at.shop && carried.items > 0) found.push({ command: 'drop', label: 'Sell' });
  if (at.altar) {
    found.push({ command: 'pray', label: 'Pray' });
    if (carried.items > 0) found.push({ command: 'offer', label: 'Offer' });
  }
  if (at.fountain) found.push({ command: 'drink', label: 'Drink', alternates: ['dip'] });
  if (at.throne) found.push({ command: 'sit', label: 'Sit' });
  if (at.edible && hunger < 0) found.push({ command: 'eat', label: 'Eat' });
  return found;
}

const RUN: TouchAction = { command: 'run', label: 'Run' };

/** Ways out of a fight that goes badly: things that take the character away, stairs, a god, their legs. */
function ways(status: Status, scene: Scene): TouchAction[] {
  const { here: at, carried } = scene;
  const LABELS = { read: 'Read', zap: 'Zap', apply: 'Use' };
  const things = [...new Set((carried.escape ?? []).map(({ how }) => how))];
  return [
    ...things.map((how) => ({ command: how, label: `Escape: ${LABELS[how]}` })),
    ...(at.down ? [{ command: 'descend', label: 'Down' }] : []),
    ...(at.up ? [{ command: 'ascend', label: 'Up' }] : []),
    ...(mayPray(scene) ? [{ command: 'pray', label: 'Pray' }] : []),
    ...(status.running ? [] : [RUN]),
  ];
}

/** Water for what burns, or a god who may send some. */
function quench(scene: Scene): TouchAction[] {
  if (!scene.burning && !scene.carried.burning) return [];
  return [
    ...(scene.near?.water ? [{ command: 'dip', label: 'Dip' }] : []),
    ...(mayPray(scene) ? [{ command: 'pray', label: 'Pray' }] : []),
  ];
}

/** `bad` is the game's own word: a vital limb, or all of them together, at a third of its health. */
function fighting(status: Status, scene: Scene): TouchAction[] {
  const { foes, carried } = scene;
  const near = foes[0]!.distance <= 1;
  const attack: TouchAction[] = near ? [{ command: OWN.attack, label: 'Attack' }] : [];
  const far: TouchAction[] = [
    ...(carried.zap ? [{ command: 'zap', label: 'Zap' }] : []),
    ...(carried.weapon ? [{ command: 'throw', label: 'Throw' }] : []),
  ];
  const drink: TouchAction[] = carried.drink
    ? [{ command: 'drink', label: 'Drink', alternates: ['taste'] }]
    : [];
  const swap: TouchAction[] = scene.pairs ? [{ command: 'swap', label: 'Swap' }] : [];
  const kick: TouchAction[] = near ? [{ command: 'kick', label: 'Kick' }] : [];
  // It is a switch: while it is on, the button says so and turns it off.
  const running: TouchAction[] = status.running ? [{ ...RUN, active: true }] : [];
  const out = ways(status, scene);
  // Out first when it goes badly; the game's own warning puts the ways out beside the attack.
  if (status.bad) return [...out, ...attack, ...drink, ...far, ...swap, ...running];
  if (scene.danger)
    return [
      ...attack,
      ...quench(scene),
      ...(near ? [] : far),
      ...out,
      ...(near ? far : []),
      ...swap,
      ...kick,
      ...running,
    ];
  return [...attack, ...quench(scene), ...far, ...swap, ...kick, ...(near ? [] : drink), ...running];
}

const EAT: TouchAction = { command: 'eat', label: 'Eat' };
const REST: TouchAction = { command: 'rest', label: 'Rest' };
const DROP: TouchAction = { command: 'drop', label: 'Drop' };

/** What cannot wait, though nobody is near. */
function pressing(status: Status, scene: Scene): TouchAction[] {
  const { carried, hunger, load, here: at } = scene;
  const pray: TouchAction[] = mayPray(scene) ? [{ command: 'pray', label: 'Pray' }] : [];
  return [
    ...quench(scene),
    ...(hunger <= -2 ? (carried.eat || at.edible ? [EAT] : pray) : []),
    ...(load >= 3 ? [DROP] : []),
    ...(status.bad || lostLimb(status) ? pray : []),
    ...(status.bad ? [REST] : []),
  ];
}

function quiet(status: Status, scene: Scene): TouchAction[] {
  const { near = {}, carried, hunger, load, here: at } = scene;
  const strangers = near.people?.some(({ team }) => !team) ?? false;
  const found: TouchAction[] = here(scene);
  if (strangers) found.push({ command: 'chat', label: 'Chat' });
  if (near.chest) found.push({ command: 'open', label: 'Open' });
  if (near.shut && !near.chest) found.push({ command: 'open', label: 'Open', alternates: ['kick'] });
  if (hunger === -1 && (carried.eat || at.edible)) found.push(EAT);
  if (status.hp < status.maxHp || scene.tired > 0) found.push(REST);
  if (load === 2) found.push(DROP);
  return found;
}

/** On over the level; once all of it is known, to the stairs that lead deeper. */
const ONWARD = ({ ways: known, here: at }: Scene): TouchAction[] =>
  known.unknown
    ? [{ command: 'explore', label: 'Explore' }]
    : known.down && !at.down
      ? [{ command: 'to-down', label: 'Stairs down' }]
      : [];
const GO = ({ ways: known, team }: Scene): TouchAction => ({
  command: 'go',
  label: 'Go',
  alternates: [
    ...(known.on ? ['go-on'] : []),
    ...(known.down ? ['to-down'] : []),
    ...(known.up ? ['to-up'] : []),
    'to-place',
    'run',
    ...(team ? ['issue-commands'] : []),
  ].slice(0, 6),
});

/**
 * Offered in peace, but no better than walking on: who comes down stairs stands
 * on stairs up, and a god is not to be asked for nothing. Nor is buying.
 */
const CHOICES = new Set(['ascend', 'rest', 'drop', 'sit', 'chat', 'pray', 'offer', 'drink']);

function onMap(status: Status, scene: Scene): TouchAction[] {
  const foes = scene.foes.length > 0;
  const now = foes ? fighting(status, scene) : pressing(status, scene);
  const found = [...now, ...(foes ? [] : quiet(status, scene))];
  const seen = new Set<string>();
  const first = found.filter(({ command }) => !seen.has(command) && seen.add(command));
  // (From an enemy who is still far away there is a way to the stairs.)
  const near = foes && scene.foes[0]!.distance <= 1;
  const always = [...(foes ? [] : ONWARD(scene)), ...(near ? [] : [GO(scene)]), BAG(scene), LOOK, MORE];
  const chosen = first.slice(0, MOST - always.length);
  const [one, ...others] = chosen;
  if (!one) return always;
  // Without anything better to do nothing leads: exploring is a choice of its own.
  const leads = !one.active && (now.includes(one) || !(CHOICES.has(one.command) || scene.here.shop));
  return [leads ? lead(one) : one, ...others, ...always];
}

function outside(status: Status, scene: Scene): TouchAction[] {
  const { here: at, carried, hunger } = scene;
  const eat: TouchAction[] = hunger < 0 && carried.eat ? [{ command: 'eat', label: 'Eat' }] : [];
  return [
    ...(at.place ? [lead({ command: 'descend', label: 'Enter' })] : []),
    ...eat,
    ...(status.hp < status.maxHp ? [{ command: 'rest', label: 'Rest' }] : []),
    ...(mayPray(scene) && (status.bad || lostLimb(status)) ? [{ command: 'pray', label: 'Pray' }] : []),
    BAG(scene),
    LOOK,
    MORE,
  ];
}

const DIRECTIONS = ['north-west', 'north', 'north-east', 'west', 'east', 'south-west', 'south', 'south-east'];

export function dockFor({ ask, status, scene, view }: Ask): Dock {
  const plain = (context: string, actions: TouchAction[], center: string | null = null): Dock => ({
    context,
    layout: { directionPad: pad(center), actions, palette: [] },
  });
  switch (ask.kind) {
    case 'command':
      if (!status || !scene) break;
      return {
        context: 'map',
        layout: {
          directionPad: pad('wait'),
          actions: view?.wilderness ? outside(status, scene) : onMap(status, scene),
          palette: PALETTE,
        },
      };
    case 'direction': {
      const same: TouchAction[] =
        ask.again !== undefined && ask.last !== undefined && DIRECTIONS[ask.last]
          ? [{ command: `key:${ask.again}`, label: `Again ${DIRECTIONS[ask.last]}` }]
          : [];
      return plain('direction', [...same, ...(ask.required ? [] : [CANCEL])], ask.self ? 'self' : null);
    }
    case 'position':
      return ask.look
        ? plain('look', [
            { command: 'escape', label: 'Done' },
            { command: 'who' },
            ...(view?.wilderness ? [] : [{ command: 'items' }]),
          ])
        : plain('place', [lead({ command: 'space', label: 'Here' }), CANCEL]);
    case 'any':
      return {
        context: 'more',
        layout: {
          actions: [{ command: 'space', label: 'Continue', emphasis: 'primary', wide: true }],
          reading: true,
          palette: [],
        },
      };
    case 'keys':
      if (!ask.overview) break;
      return {
        context: 'overview',
        layout: {
          reading: true,
          actions: [
            ...overviewKeys(ask).map(({ key, label }) => ({ command: `key:${key.charCodeAt(0)}`, label })),
            lead({ command: 'escape', label: 'Close' }),
          ],
          palette: [],
        },
      };
    case 'key':
      if (isGo(ask))
        return plain('go', [
          ...(scene?.ways.unknown ? [{ command: 'key:120', label: 'Explore' }] : []),
          ...(scene?.ways.on ? [{ command: 'key:103', label: 'Go on' }] : []),
          ...(scene?.ways.down ? [{ command: 'key:62', label: 'Stairs down' }] : []),
          ...(scene?.ways.up ? [{ command: 'key:60', label: 'Stairs up' }] : []),
          { command: 'key:46', label: 'To a place' },
          CANCEL,
        ]);
      break;
    default:
  }
  // A dialog is open, or the game draws its own screen: its own keys.
  return plain('other', [lead({ command: 'enter' }), { command: 'space' }, { command: 'escape' }, TYPE]);
}
