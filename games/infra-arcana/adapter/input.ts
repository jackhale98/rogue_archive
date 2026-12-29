// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Infra Arcana's commands and keys (src/game_commands.cpp), and what the touch
 * dock and pad show for each thing the game waits for.
 *
 * Buttons send a command by its number (GameCmd), so they work whatever keys
 * the player's input mode has for it; the keys shown are those of the standard
 * mode. tests/conformance/key-coverage.ts checks both against the source.
 */
import {
  SHELL_COMMAND,
  type GameCommandDescriptor,
  type GameInput,
  type TouchAction,
  type TouchControlLayout,
} from '@rogue-archive/game-api';
import type { Ask } from './ask.ts';

/** enum class GameCmd (include/game_commands.hpp), in its order. */
export const GAME_CMDS = [
  'undefined',
  'none',
  'right',
  'down',
  'left',
  'up',
  'up_right',
  'down_right',
  'down_left',
  'up_left',
  'auto_move_right',
  'auto_move_down',
  'auto_move_left',
  'auto_move_up',
  'auto_move_up_right',
  'auto_move_down_right',
  'auto_move_down_left',
  'auto_move_up_left',
  'wait',
  'wait_long',
  'reload',
  'kick',
  'close',
  'unload',
  'fire',
  'get',
  'inventory',
  'apply_item',
  'drop_item',
  'swap_weapon',
  'throw_item',
  'toggle_lantern',
  'use_medical_bag',
  'look',
  'auto_interact',
  'cast_spell',
  'make_noise',
  'disarm',
  'char_descr',
  'minimap',
  'msg_history',
  'manual',
  'options',
  'game_menu',
  'quit',
] as const;
export type GameCmd = (typeof GAME_CMDS)[number];

/** An event for the engine: [type, a, b] (port/host.hpp EventType). */
export type EngineEvent = readonly [type: number, a: number, b: number];
export const EVENT = { key: 1, cmd: 2, pick: 3, mark: 4, redraw: 5, resize: 6 } as const;

export const MOD = { shift: 1, ctrl: 2, alt: 4 } as const;

const SCANCODE = 1 << 30;
/** SDL's names for the keys that are not characters. */
export const SDLK = {
  BACKSPACE: 8,
  TAB: 9,
  RETURN: 13,
  ESCAPE: 27,
  SPACE: 32,
  DELETE: 127,
  F1: SCANCODE | 58,
  F2: SCANCODE | 59,
  F3: SCANCODE | 60,
  F4: SCANCODE | 61,
  F5: SCANCODE | 62,
  F6: SCANCODE | 63,
  F7: SCANCODE | 64,
  F8: SCANCODE | 65,
  F9: SCANCODE | 66,
  F10: SCANCODE | 67,
  INSERT: SCANCODE | 73,
  HOME: SCANCODE | 74,
  PAGEUP: SCANCODE | 75,
  END: SCANCODE | 77,
  PAGEDOWN: SCANCODE | 78,
  RIGHT: SCANCODE | 79,
  LEFT: SCANCODE | 80,
  DOWN: SCANCODE | 81,
  UP: SCANCODE | 82,
  KP_1: SCANCODE | 89,
  KP_2: SCANCODE | 90,
  KP_3: SCANCODE | 91,
  KP_4: SCANCODE | 92,
  KP_5: SCANCODE | 93,
  KP_6: SCANCODE | 94,
  KP_7: SCANCODE | 95,
  KP_8: SCANCODE | 96,
  KP_9: SCANCODE | 97,
  KP_0: SCANCODE | 98,
} as const;

export const keyEvent = (key: number | string, mods = 0): EngineEvent => [
  EVENT.key,
  typeof key === 'string' ? key.charCodeAt(0) : key,
  mods,
];
export const cmdEvent = (cmd: GameCmd): EngineEvent => [EVENT.cmd, GAME_CMDS.indexOf(cmd), 0];
export const pickEvent = (index: number, key: number = SDLK.RETURN): EngineEvent => [EVENT.pick, index, key];
export const markEvent = (x: number, y: number): EngineEvent => [EVENT.mark, x, y];

/** A key as upstream's switch has it. */
export interface KeySpec {
  key: number;
  shift?: boolean;
  ctrl?: boolean;
}

export interface IaCommand extends GameCommandDescriptor {
  /** The game's own command; the others are answers to a question. */
  cmd?: GameCmd;
  /** Every key of the standard mode for it, the one shown first. */
  keys: readonly KeySpec[];
}

const char = (keys: string): KeySpec[] => [...keys].map((key) => ({ key: key.charCodeAt(0) }));

const command = (
  id: string,
  cmd: GameCmd,
  label: string,
  category: string,
  shortcut: string,
  keys: readonly KeySpec[],
  extra: Partial<IaCommand> = {},
): IaCommand => ({ id, cmd, label, category, shortcut, keys, ...extra });

const answer = (id: string, label: string, shortcut: string, key: number | string): IaCommand => ({
  id,
  label,
  shortcut,
  category: 'Keys',
  keys: [{ key: typeof key === 'string' ? key.charCodeAt(0) : key }],
});

export const COMMANDS: readonly IaCommand[] = [
  command('move-nw', 'up_left', 'Up and left', 'Moving', 'Shift ←', [
    { key: SDLK.LEFT, shift: true },
    { key: SDLK.KP_7 },
  ]),
  command('move-n', 'up', 'Up', 'Moving', '↑', [{ key: SDLK.UP }, { key: SDLK.KP_8 }]),
  command('move-ne', 'up_right', 'Up and right', 'Moving', 'Shift →', [
    { key: SDLK.RIGHT, shift: true },
    { key: SDLK.KP_9 },
  ]),
  command('move-w', 'left', 'Left', 'Moving', '←', [{ key: SDLK.LEFT }, { key: SDLK.KP_4 }]),
  command('move-e', 'right', 'Right', 'Moving', '→', [{ key: SDLK.RIGHT }, { key: SDLK.KP_6 }]),
  command('move-sw', 'down_left', 'Down and left', 'Moving', 'Ctrl ←', [
    { key: SDLK.LEFT, ctrl: true },
    { key: SDLK.KP_1 },
  ]),
  command('move-s', 'down', 'Down', 'Moving', '↓', [{ key: SDLK.DOWN }, { key: SDLK.KP_2 }]),
  command('move-se', 'down_right', 'Down and right', 'Moving', 'Ctrl →', [
    { key: SDLK.RIGHT, ctrl: true },
    { key: SDLK.KP_3 },
  ]),
  command('run-nw', 'auto_move_up_left', 'Run up and left', 'Moving', 'Shift 7', [
    { key: SDLK.KP_7, shift: true },
  ]),
  command('run-n', 'auto_move_up', 'Run up', 'Moving', 'Shift 8', [{ key: SDLK.KP_8, shift: true }]),
  command('run-ne', 'auto_move_up_right', 'Run up and right', 'Moving', 'Shift 9', [
    { key: SDLK.KP_9, shift: true },
  ]),
  command('run-w', 'auto_move_left', 'Run left', 'Moving', 'Shift 4', [{ key: SDLK.KP_4, shift: true }]),
  command('run-e', 'auto_move_right', 'Run right', 'Moving', 'Shift 6', [{ key: SDLK.KP_6, shift: true }]),
  command('run-sw', 'auto_move_down_left', 'Run down and left', 'Moving', 'Shift 1', [
    { key: SDLK.KP_1, shift: true },
  ]),
  command('run-s', 'auto_move_down', 'Run down', 'Moving', 'Shift 2', [{ key: SDLK.KP_2, shift: true }]),
  command('run-se', 'auto_move_down_right', 'Run down and right', 'Moving', 'Shift 3', [
    { key: SDLK.KP_3, shift: true },
  ]),
  command('wait', 'wait', 'Wait a turn', 'Moving', '.', [...char('.'), { key: SDLK.KP_5 }], {
    shortLabel: 'Wait',
  }),
  command('wait-long', 'wait_long', 'Wait five turns', 'Moving', 's', char('s'), { shortLabel: 'Wait 5' }),

  command('auto-interact', 'auto_interact', 'Attack or disarm', 'Fighting', 'Tab', [{ key: SDLK.TAB }], {
    shortLabel: 'Attack',
    description: 'Attacks the nearest creature in reach. With none, disarms a trap beside you.',
  }),
  command('fire', 'fire', 'Fire or aim an attack', 'Fighting', 'f', char('f'), { shortLabel: 'Fire' }),
  command('reload', 'reload', 'Reload', 'Fighting', 'r', char('r')),
  command('throw', 'throw_item', 'Throw an item', 'Fighting', 't', char('t'), { shortLabel: 'Throw' }),
  command('swap', 'swap_weapon', 'Swap to the prepared weapon', 'Fighting', 'z', char('z'), {
    shortLabel: 'Swap',
  }),
  command('kick', 'kick', 'Kick or strike an object', 'Fighting', 'w', char('wk'), { shortLabel: 'Kick' }),
  command('cast', 'cast_spell', 'Cast a spell', 'Fighting', 'x', char('x'), { shortLabel: 'Cast' }),

  command('inventory', 'inventory', 'Inventory', 'Items', 'i', char('i'), { shortLabel: 'Pack' }),
  command('get', 'get', 'Pick up', 'Items', 'g', char('g,'), { shortLabel: 'Pick up' }),
  command('apply', 'apply_item', 'Use an item', 'Items', 'a', char('a'), { shortLabel: 'Use' }),
  command('drop', 'drop_item', 'Drop an item', 'Items', 'd', char('d'), { shortLabel: 'Drop' }),
  command('unload', 'unload', 'Unload a weapon on the ground', 'Items', 'G', char('Gu'), {
    shortLabel: 'Unload',
  }),
  command('lantern', 'toggle_lantern', 'Lantern on or off', 'Items', 'e', char('el'), {
    shortLabel: 'Lantern',
  }),
  command('medical', 'use_medical_bag', 'Use the medical bag', 'Items', 'b', char('b'), {
    shortLabel: 'Heal',
  }),

  command('look', 'look', 'Look around', 'Surroundings', 'v', char('v'), { shortLabel: 'Look' }),
  command('minimap', 'minimap', 'Map of the level', 'Surroundings', 'm', [...char('m'), { key: SDLK.KP_0 }], {
    shortLabel: 'Map',
  }),
  command('close', 'close', 'Close or jam a door', 'Surroundings', 'c', char('c'), {
    shortLabel: 'Close door',
  }),
  command('disarm', 'disarm', 'Disarm a trap', 'Surroundings', 'p', char('p'), { shortLabel: 'Disarm' }),
  command('noise', 'make_noise', 'Make a noise', 'Surroundings', 'o', char('on'), { shortLabel: 'Noise' }),

  command('character', 'char_descr', 'Character', 'Game', '@', char('@C'), { shortLabel: 'Character' }),
  command('messages', 'msg_history', 'Message history', 'Game', 'M', char('Mh'), { shortLabel: 'Messages' }),
  command('manual', 'manual', 'Tome of Wisdom', 'Game', '?', [...char('?'), { key: SDLK.F1 }], {
    shortLabel: 'Manual',
    description: 'The game’s manual.',
  }),
  command('options', 'options', 'Options', 'Game', '=', char('=')),
  command('game-menu', 'game_menu', 'Game menu', 'Game', 'Esc', [{ key: SDLK.ESCAPE }]),
  command('quit', 'quit', 'Give up this character', 'Game', 'Q', char('Q'), {
    description: 'Ends the game without a score. The game asks first.',
  }),

  answer('confirm', 'OK', 'Enter', SDLK.RETURN),
  answer('continue', 'Continue', 'Space', SDLK.SPACE),
  answer('cancel', 'Back', 'Esc', SDLK.ESCAPE),
  answer('yes', 'Yes', 'y', 'y'),
  answer('no', 'No', 'n', 'n'),
  answer('menu-up', 'Up', '↑', SDLK.UP),
  answer('menu-down', 'Down', '↓', SDLK.DOWN),
  answer('menu-left', 'Left', '←', SDLK.LEFT),
  answer('menu-right', 'Right', '→', SDLK.RIGHT),
  answer('page-up', 'Page up', 'PgUp', SDLK.PAGEUP),
  answer('page-down', 'Page down', 'PgDn', SDLK.PAGEDOWN),
  answer('describe', 'Describe', 'v', 'v'),
  { id: 'next-target', label: 'Next creature', shortLabel: 'Next', category: 'Keys', keys: [] },
  { id: 'run', label: 'Run', category: 'Keys', keys: [], description: 'The next direction runs.' },
];

const BY_ID = new Map(COMMANDS.map((entry) => [entry.id, entry]));
export const findCommand = (id: string): IaCommand | undefined => BY_ID.get(id);

/** Directions, as the pad has them, with their offsets on the map. */
export const DIRECTIONS = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  w: [-1, 0],
  e: [1, 0],
  sw: [-1, 1],
  s: [0, 1],
  se: [1, 1],
} as const;

export function directionId(dx: number, dy: number): string | null {
  const [x, y] = [Math.sign(dx), Math.sign(dy)];
  const entry = Object.entries(DIRECTIONS).find(([, offset]) => offset[0] === x && offset[1] === y);
  return entry ? entry[0] : null;
}

const PAD = {
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  center: 'wait' as string | null,
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
};
const DIRECTION_PAD = { ...PAD, center: null };
/** Menus as the game draws them: arrows, and the choice in the middle. */
const MENU_PAD = {
  nw: 'page-up',
  n: 'menu-up',
  ne: 'page-up',
  w: 'menu-left',
  center: 'confirm',
  e: 'menu-right',
  sw: 'page-down',
  s: 'menu-down',
  se: 'page-down',
};

const PALETTE = COMMANDS.filter(
  (entry) => entry.cmd && entry.category !== 'Moving' && entry.id !== 'game-menu',
)
  .map((entry) => entry.id)
  .concat('wait', 'wait-long');

/** A key named on the screen: this and the character. */
export const CHOOSE = 'choose:';

export type IaContext =
  | 'busy'
  | 'main'
  | 'map'
  | 'direction'
  | 'yes-no'
  | 'more'
  | 'look'
  | 'aim'
  | 'menu'
  | 'text'
  | 'read'
  | 'minimap';

const a = (id: string, extra: Partial<TouchAction> = {}): TouchAction => ({ command: id, ...extra });
const PRIMARY = { emphasis: 'primary' as const };
const MORE = a(SHELL_COMMAND.palette, { label: 'More' });

export interface DockState {
  /** The Run button is on: the next direction runs. */
  run: boolean;
}

/** The dock on the map, from what is around the character. */
function mapControls(ask: Ask, state: DockState): TouchControlLayout {
  const hud = ask.hud;
  const run = state.run ? a('run', { active: true }) : null;
  if (!hud) return { directionPad: PAD, actions: [MORE], palette: PALETTE };
  const foes = ask.foes ?? 0;
  const wpn = hud.wpn;
  const gun = wpn?.ranged ? wpn : null;
  const empty = !!gun && gun.max !== undefined && (gun.loaded ?? 0) <= 0;
  const canReload = !!gun && gun.max !== undefined && (gun.loaded ?? 0) < gun.max && (gun.spare ?? 0) > 0;
  const alt = hud.alt ?? null;
  const hurt = hud.hp * 2 < hud.hpMax;

  const reload = a('reload', { alternates: ['swap', 'fire'] });
  const fire = a('fire', {
    label: gun ? 'Fire' : 'Aim attack',
    alternates: ['throw', ...(canReload ? ['reload'] : []), 'swap', 'kick'],
  });
  const throwing = a('throw', { alternates: ['fire', 'swap'] });
  const swap = a('swap', { label: alt ? `Swap: ${alt.name}` : 'Put away' });
  const pack = a('inventory', { alternates: ['apply', 'drop', 'swap', 'lantern', 'character'] });
  const use = a('apply', { alternates: ['medical', 'lantern', 'throw', 'drop'] });
  const look = a('look', { alternates: ['minimap', SHELL_COMMAND.log, 'character'] });
  const cast = hud.spells > 0 ? [a('cast')] : [];
  const more = { ...MORE, alternates: ['kick', 'close', 'noise', 'manual', 'options'] };

  let actions: TouchAction[];
  if (hud.lit) {
    // A lit explosive in hand: throw it, before anything else.
    actions = [a('throw', { label: `Throw ${hud.lit.replace(/^Lit /i, '')}`, ...PRIMARY }), look, pack, more];
  } else if (foes > 0) {
    const inReach = (ask.inReach ?? 0) > 0;
    const melee = inReach ? [a('auto-interact', { label: 'Attack' })] : [];
    // With a gun: fire it, or reload it when it is empty; else what can be thrown.
    const shoot = gun
      ? [empty && canReload ? reload : fire]
      : hud.throwable > 0
        ? [throwing]
        : inReach
          ? []
          : [fire];
    actions = [
      ...(inReach ? [...melee, ...shoot] : [...shoot, ...melee]),
      ...(gun && empty && !canReload && alt ? [swap] : []),
      ...cast,
      ...(gun ? [] : alt?.ranged ? [swap] : []),
      // Dynamite and the like are lit with Use, then thrown.
      ...((hud.explosive ?? 0) > 0 ? [use] : []),
      pack,
      look,
      more,
    ].slice(0, 7);
    // Nobody has noticed the character yet: nothing to rush into.
    if (ask.aware !== 0) actions[0] = { ...actions[0]!, ...PRIMARY };
  } else {
    // Quiet: what is here, then the ways to get about.
    const here = [
      ...(ask.item ? [a('get', { alternates: ['unload'], ...PRIMARY })] : []),
      // A corpse that will rise again: kick it to pieces first.
      ...((ask.rising ?? 0) > 0 ? [a('kick', { label: 'Kick corpse' })] : []),
      ...((ask.traps ?? 0) > 0 ? [a('disarm')] : []),
      ...((ask.doors ?? 0) > 0 ? [a('close')] : []),
    ].slice(0, 2);
    const supplies = (hud.medical ?? 0) > 0;
    const heal = hud.hp < hud.hpMax && supplies;
    // An infection turns into a disease, and a wound goes on hurting, whatever
    // the hit points: the medical bag treats them first (item_misc.cpp).
    const ill = supplies && hud.props.some(([text]) => /^(infected|wounded)\b/i.test(text));
    // The dark is frightening (src/property_data.cpp): it raises the shock.
    const dark = !!hud.lantern && !hud.lantern.on && hud.props.some(([text]) => /^dark area$/i.test(text));
    actions = [
      ...here,
      ...(canReload && !here.length ? [reload] : []),
      ...(ill || (heal && hurt) ? [a('medical')] : []),
      ...(dark ? [a('lantern')] : []),
      run ?? a('run', { alternates: ['wait-long', 'wait'] }),
      use,
      ...cast,
      pack,
      look,
      more,
    ].slice(0, 7);
    if (!ask.item) {
      const isLow = !!gun && (gun.loaded ?? 0) * 2 <= (gun.max ?? 0);
      const lead = actions.findIndex(
        (entry) =>
          entry.command === 'medical' || entry.command === 'kick' || (entry.command === 'reload' && isLow),
      );
      if (lead >= 0) actions[lead] = { ...actions[lead]!, ...PRIMARY };
    }
  }
  if (actions[actions.length - 1] !== more) actions.push(more);
  if (run && !actions.includes(run)) actions.unshift(run);
  return { directionPad: PAD, actions, palette: PALETTE };
}

/** The dock for a marker on the map: what it is for, and the ways to use it. */
function markerControls(ask: Ask): TouchControlLayout {
  const isElsewhere = ask.targets?.some(([x, y]) => x !== ask.mark?.[0] || y !== ask.mark[1]);
  const next = isElsewhere ? [a('next-target')] : [];
  const describe = ask.creature ? [a('describe')] : [];
  const cancel = a('cancel', { label: 'Cancel' });
  const actions: Record<string, TouchAction[]> = {
    look: [
      ...describe.map((entry) => ({ ...entry, ...PRIMARY })),
      ...next,
      a('cancel', { label: 'Done', ...(describe.length ? {} : PRIMARY) }),
    ],
    fire: [a('fire', { label: 'Fire', ...PRIMARY }), ...next, a('throw'), cancel],
    attack: [a('fire', { label: 'Attack', ...PRIMARY }), ...next, a('throw'), cancel],
    throw: [a('throw', { label: 'Throw', ...PRIMARY }), ...next, a('fire', { label: 'Aim weapon' }), cancel],
    explosive: [a('throw', { label: 'Throw', ...PRIMARY }), ...next, cancel],
    teleport: [a('confirm', { label: 'Teleport', ...PRIMARY })],
    control: [a('confirm', { label: 'Choose', ...PRIMARY }), cancel],
  };
  return {
    directionPad: DIRECTION_PAD,
    actions: actions[ask.kind ?? ''] ?? [a('confirm', PRIMARY), cancel],
    palette: PALETTE,
  };
}

/** What the game waits for, as a name for the controls. */
export function contextOf(ask: Ask | null): IaContext {
  if (!ask?.screen) return 'busy';
  switch (ask.query) {
    case 'yes-no':
      return 'yes-no';
    case 'dir':
      return 'direction';
    case 'more':
    case 'key':
      return 'more';
    case 'letter':
      return 'menu';
  }
  switch (ask.screen) {
    case 'main':
      return 'main';
    case 'map':
      return 'map';
    case 'marker':
      return ask.kind === 'look' ? 'look' : 'aim';
    case 'name':
    case 'number':
      return 'text';
    case 'note':
    case 'page':
      return 'read';
    case 'minimap':
      return 'minimap';
    default:
      return 'menu';
  }
}

export function controlsFor(
  context: IaContext,
  ask: Ask | null,
  state: DockState = { run: false },
): TouchControlLayout {
  const keyed = (ask?.items ?? [])
    .filter((item) => item.key)
    .slice(0, 6)
    .map((item) =>
      a(`${CHOOSE}${item.key}`, { label: `${item.key}) ${plainLabel(item.label ?? item.slot)}` }),
    );
  const back = a('cancel');
  switch (context) {
    case 'busy':
      return { directionPad: PAD, actions: [MORE], palette: PALETTE };
    case 'main':
      return {
        directionPad: MENU_PAD,
        actions: [
          ...(ask?.saved ? [a(`${CHOOSE}r`, { label: 'Resurrect' })] : []),
          a(`${CHOOSE}n`, { label: 'New journey' }),
          a(`${CHOOSE}t`, { label: 'Tome of Wisdom' }),
          a(`${CHOOSE}o`, { label: 'Options' }),
          a(`${CHOOSE}g`, { label: 'Graveyard' }),
        ].map((entry, index) => (index === 0 ? { ...entry, ...PRIMARY } : entry)),
        reading: true,
        palette: [],
      };
    case 'map':
      return ask ? mapControls(ask, state) : { actions: [MORE], palette: PALETTE };
    case 'direction':
      return {
        directionPad: ask?.center ? PAD : DIRECTION_PAD,
        actions: [a('cancel', { label: 'Cancel' })],
        palette: [],
      };
    case 'yes-no':
      return {
        actions: [
          a('yes', PRIMARY),
          a('no'),
          ...(ask?.special ? [a(`${CHOOSE}${ask.special}`, { label: specialLabel(ask.special) })] : []),
        ],
        palette: [],
      };
    case 'more':
      return { actions: [a('continue', { wide: true, ...PRIMARY })], palette: [] };
    case 'look':
    case 'aim':
      return ask ? markerControls(ask) : { actions: [back], palette: PALETTE };
    case 'text':
      return {
        actions: [
          a(SHELL_COMMAND.keyboard, { label: 'Type' }),
          a('confirm', PRIMARY),
          ...(ask?.cancel === false ? [] : [back]),
        ],
        palette: [],
      };
    case 'read':
      return {
        actions: [a('page-up'), a('page-down'), a('cancel', { label: 'Close', ...PRIMARY })],
        reading: true,
        palette: [],
      };
    case 'minimap':
      return { actions: [a('cancel', { label: 'Close', wide: true, ...PRIMARY })], palette: [] };
    case 'menu':
      return {
        directionPad: MENU_PAD,
        actions: [
          ...(keyed.length <= 6 ? keyed : []),
          ...(ask?.cancel === false ? [] : [back]),
          a('confirm', { label: 'Select', ...PRIMARY }),
        ],
        reading: true,
        palette: [],
      };
  }
}

/** The third answer some questions have: only unloading a weapon (src/pickup.cpp). */
export const specialLabel = (key: string): string => (key === 'u' ? 'Unload' : key.toUpperCase());

/** "(N)o" → "No", "(w) Treat wound" → "Treat wound": the game marks the key of a choice in its words. */
export function plainLabel(label: string | undefined): string {
  return (label ?? '')
    .replace(/^\(.\) +/, '')
    .replace(/^\((.)\)/, '$1')
    .trim();
}

const NAMED: Record<string, number> = {
  Enter: SDLK.RETURN,
  Escape: SDLK.ESCAPE,
  Backspace: SDLK.BACKSPACE,
  Tab: SDLK.TAB,
  ' ': SDLK.SPACE,
  Delete: SDLK.DELETE,
  Insert: SDLK.INSERT,
  Home: SDLK.HOME,
  End: SDLK.END,
  PageUp: SDLK.PAGEUP,
  PageDown: SDLK.PAGEDOWN,
  ArrowRight: SDLK.RIGHT,
  ArrowLeft: SDLK.LEFT,
  ArrowDown: SDLK.DOWN,
  ArrowUp: SDLK.UP,
  F1: SDLK.F1,
  F2: SDLK.F2,
  F3: SDLK.F3,
  F4: SDLK.F4,
  F5: SDLK.F5,
  F6: SDLK.F6,
  F7: SDLK.F7,
  F8: SDLK.F8,
  F9: SDLK.F9,
  F10: SDLK.F10,
};
const NUMPAD = [
  SDLK.KP_0,
  SDLK.KP_1,
  SDLK.KP_2,
  SDLK.KP_3,
  SDLK.KP_4,
  SDLK.KP_5,
  SDLK.KP_6,
  SDLK.KP_7,
  SDLK.KP_8,
  SDLK.KP_9,
];

/**
 * A key of the page as the game reads it from SDL (src/io_input.cpp): special
 * keys by name, the numeric pad by its own keys whatever Num Lock says, and
 * everything else as the character typed. Null: not a key of the game.
 */
export function keyToEvent(input: Extract<GameInput, { type: 'key' }>, typing = false): EngineEvent | null {
  const { key, code, modifiers } = input;
  if (modifiers.meta) return null;
  const mods =
    (modifiers.shift ? MOD.shift : 0) | (modifiers.ctrl ? MOD.ctrl : 0) | (modifiers.alt ? MOD.alt : 0);
  const pad = /^Numpad(\d)$/.exec(code);
  // Where a number or a name is typed, the pad's digits are digits.
  if (pad && !(typing && /^\d$/.test(key))) return keyEvent(NUMPAD[Number(pad[1])]!, mods);
  const named = NAMED[key];
  if (named !== undefined) return keyEvent(named, mods);
  // Upstream takes characters from SDL's text input, which Ctrl does not give.
  if (modifiers.ctrl && !modifiers.alt) return null;
  if (key.length === 1 && key >= ' ' && key <= '~') return keyEvent(key, mods);
  return null;
}

/** Typed text, a character at a time. */
export function textToEvents(text: string): EngineEvent[] {
  return [...text].flatMap((c) =>
    c === '\n' ? [keyEvent(SDLK.RETURN)] : c >= ' ' && c <= '~' ? [keyEvent(c)] : [],
  );
}

export const TOUCH_LAYOUT: TouchControlLayout = { directionPad: PAD, actions: [MORE], palette: PALETTE };
