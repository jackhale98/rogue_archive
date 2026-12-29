// SPDX-License-Identifier: GPL-2.0-only
/**
 * DRL's input, as its console mode reads it: keys from a terminal through
 * curses (FPC Valkyrie's vcursesio, port/ncurses.pas). Browser keys become
 * what a terminal with the keypad on sends (characters, control codes and
 * curses KEY_ codes); vcursesio's CursesToKeyCode then gives DRL its own key
 * codes, as on Linux. Like upstream's curses driver, the console reads no
 * modifiers: Shift+arrow (run) and Ctrl+arrow (move the target) do nothing,
 * as in a Linux terminal; capital letters are Shift+letter bindings.
 *
 * Commands carry the keys DRL binds by default (drlkeybindings.pas); the
 * key-coverage check compares the two (tests/conformance/key-coverage.ts).
 * A few have no key: they ask the engine itself (adapter/index.ts).
 *
 * The dock for a moment of the game follows what the engine says of it
 * (adapter/engine.ts): its layer on top, and on the map what stands under
 * and around the player.
 */
import type {
  GameCommandDescriptor,
  GameInput,
  TouchAction,
  TouchControlLayout,
} from '@rogue-archive/game-api';
import { SHELL_COMMAND } from '@rogue-archive/game-api';
import {
  canFire,
  healthPercent,
  plainText,
  type EngineFloorItem,
  type EnginePlayer,
  type EngineState,
} from './engine.ts';

/** curses key codes (FreePascal's ncurses unit, port/ncurses.pas). */
export const KEY = {
  DOWN: 258,
  UP: 259,
  LEFT: 260,
  RIGHT: 261,
  HOME: 262,
  BACKSPACE: 263,
  F0: 264,
  DC: 330,
  IC: 331,
  NPAGE: 338,
  PPAGE: 339,
  B2: 350,
  BTAB: 353,
  END: 360,
} as const;

const ENTER = 13;
const ESCAPE = 27;
const TAB = 9;
const SPACE = 32;

const NAMED: Record<string, number> = {
  ArrowUp: KEY.UP,
  ArrowDown: KEY.DOWN,
  ArrowLeft: KEY.LEFT,
  ArrowRight: KEY.RIGHT,
  Home: KEY.HOME,
  End: KEY.END,
  PageUp: KEY.PPAGE,
  PageDown: KEY.NPAGE,
  // The numpad's 5 without NumLock.
  Clear: KEY.B2,
  Insert: KEY.IC,
  Delete: KEY.DC,
  Backspace: KEY.BACKSPACE,
  Enter: ENTER,
  Escape: ESCAPE,
  Tab: TAB,
};

/**
 * The key a terminal sends for a browser key, or null. The numpad gives
 * digits with NumLock on, as in a terminal (DRL binds 1-9 to its quick
 * keys), and Home, Up, PgUp... with it off.
 */
export function keyToCurses(input: Extract<GameInput, { type: 'key' }>): number | null {
  const { key, modifiers } = input;
  if (modifiers.meta) return null;
  if (key === 'Tab' && modifiers.shift) return KEY.BTAB;
  const named = NAMED[key];
  if (named !== undefined) return named;
  const fn = /^F([1-9]|1[0-2])$/.exec(key);
  if (fn) return KEY.F0 + Number(fn[1]);
  if (key.length !== 1) return null;
  const code = key.charCodeAt(0);
  if (code < 32 || code > 126) return null;
  if (modifiers.ctrl) {
    const upper = key.toUpperCase().charCodeAt(0);
    return upper >= 64 && upper <= 95 ? upper & 31 : null;
  }
  return code;
}

export interface DrlCommand extends GameCommandDescriptor {
  /** Empty: a request to the engine, not a key. */
  keys: number[];
}

const ch = (c: string) => c.charCodeAt(0);

function command(
  id: string,
  label: string,
  shortLabel: string,
  keys: number[],
  shortcut: string,
  category: string,
  description?: string,
): DrlCommand {
  return { id, label, shortLabel, keys, shortcut, category, ...(description ? { description } : {}) };
}

export const DRL_COMMANDS: readonly DrlCommand[] = [
  command('move-nw', 'Move up-left', '↖', [KEY.HOME], 'Home', 'Movement'),
  command('move-n', 'Move up', '↑', [KEY.UP], '↑', 'Movement'),
  command('move-ne', 'Move up-right', '↗', [KEY.PPAGE], 'PgUp', 'Movement'),
  command('move-w', 'Move left', '←', [KEY.LEFT], '←', 'Movement'),
  command('move-e', 'Move right', '→', [KEY.RIGHT], '→', 'Movement'),
  command('move-sw', 'Move down-left', '↙', [KEY.END], 'End', 'Movement'),
  command('move-s', 'Move down', '↓', [KEY.DOWN], '↓', 'Movement'),
  command('move-se', 'Move down-right', '↘', [KEY.NPAGE], 'PgDn', 'Movement'),
  command('wait', 'Wait a turn', 'Wait', [ch('w')], 'w', 'Movement'),
  command(
    'multi-wait',
    'Wait several turns',
    'Rest',
    [ch('W')],
    'W',
    'Movement',
    'Until an enemy comes into view.',
  ),
  command(
    'run',
    'Repeat move (run)',
    'Run',
    [ch(',')],
    ',',
    'Movement',
    'Then a direction: move until something comes into view.',
  ),
  command(
    'action',
    'Action',
    'Action',
    [SPACE],
    'Space',
    'Actions',
    'Open or close a door, take the stairs, press a button.',
  ),
  command(
    'fire',
    'Fire',
    'Fire',
    [ch('f')],
    'f',
    'Actions',
    'Fire the wielded weapon at the current target.',
  ),
  command('alt-fire', 'Alternative fire', 'Alt fire', [ch('F')], 'F', 'Actions'),
  command('target', 'Target', 'Target', [ch('t')], 't', 'Actions', 'Pick a target, then fire.'),
  command('alt-target', 'Alternative target', 'Alt target', [ch('T')], 'T', 'Actions'),
  command('next-target', 'Next target', 'Next', [TAB], 'Tab', 'Actions'),
  command('reload', 'Reload', 'Reload', [ch('r')], 'r', 'Actions'),
  command('alt-reload', 'Alternative reload', 'Alt reload', [ch('R')], 'R', 'Actions'),
  command('pickup', 'Pick up', 'Pick up', [ch('g')], 'g', 'Actions'),
  command('alt-pickup', 'Use or wear from the ground', 'Use here', [ch('G')], 'G', 'Actions'),
  command('unload', 'Unload weapon', 'Unload', [ch('u')], 'u', 'Actions'),
  command('swap', 'Swap weapon', 'Swap', [ch('z')], 'z', 'Actions', 'Swap the wielded and prepared weapons.'),
  command(
    'active',
    'Use active skill',
    'Skill',
    [ch('x')],
    'x',
    'Actions',
    "Your class's own: a marine runs, for one. Not while tired or berserk.",
  ),
  command('look', 'Look', 'Look', [ch('l')], 'l', 'Actions'),
  command('more', 'More about the target', 'Info', [ch('m')], 'm', 'Actions'),
  command('more-self', 'More about yourself', 'Self', [ch('M')], 'M', 'Actions'),
  command('inventory', 'Inventory', 'Inventory', [ch('i')], 'i', 'Screens'),
  command('equipment', 'Equipment', 'Equip', [ch('e')], 'e', 'Screens'),
  command('traits', 'Traits', 'Traits', [ch('y')], 'y', 'Screens'),
  command('player', 'Player info', 'Player', [ch('p')], 'p', 'Screens'),
  command('messages', 'Message history', 'Messages', [ch('s')], 's', 'Screens'),
  command('assemblies', 'Known assemblies', 'Assemblies', [ch('a')], 'a', 'Screens'),
  command('help', 'Help', 'Help', [ch('h')], 'h', 'Screens'),
  command('menu', 'Game menu (save and quit)', 'Menu', [ESCAPE], 'Esc', 'Screens'),
  command(
    'heal',
    'Use a med-pack',
    'Med-pack',
    [],
    '',
    'Actions',
    'The smallest healing pack you carry, as from the inventory.',
  ),
  command('heal-large', 'Use a larger med-pack', 'Larger pack', [], '', 'Actions'),
  command(
    'phase',
    'Use a phase device',
    'Phase',
    [],
    '',
    'Actions',
    'Teleports you; a homing one takes you to the stairs, so it goes first.',
  ),
  command(
    'quick-slots',
    'Quick slots',
    'Quick',
    [],
    '1-9',
    'Quick slots',
    'The items in your quick slots; the inventory sets them.',
  ),
  ...Array.from({ length: 9 }, (_, i) =>
    command(
      `quick-${i + 1}`,
      `Quick slot ${i + 1}`,
      `Slot ${i + 1}`,
      [ch(String(i + 1))],
      String(i + 1),
      'Quick slots',
    ),
  ),
  command('ok', 'OK / select', 'OK', [ENTER], 'Enter', 'Keys'),
  command('escape', 'Escape / cancel', 'Esc', [ESCAPE], 'Esc', 'Keys'),
  command('up', 'Up', '↑', [KEY.UP], '↑', 'Keys'),
  command('down', 'Down', '↓', [KEY.DOWN], '↓', 'Keys'),
  command('left', 'Left (panel)', '←', [KEY.LEFT], '←', 'Keys'),
  command('right', 'Right (panel)', '→', [KEY.RIGHT], '→', 'Keys'),
  command('page-up', 'Page up', 'Up', [KEY.PPAGE], 'PgUp', 'Keys'),
  command('page-down', 'Page down', 'Down', [KEY.NPAGE], 'PgDn', 'Keys'),
  command('backspace', 'Backspace (drop, delete)', 'Back', [KEY.BACKSPACE], 'Backspace', 'Keys'),
  command('yes', 'Yes', 'Yes', [ch('y')], 'y', 'Keys'),
  command('no', 'No', 'No', [ch('n')], 'n', 'Keys'),
];

export function findCommand(id: string): DrlCommand | undefined {
  return DRL_COMMANDS.find((candidate) => candidate.id === id);
}

/**
 * What the game is waiting for, from the engine's layer on top: `title` its
 * main menu and the choices before a game, `menu` a list or question,
 * `read` a text, `pager` DRL's [more] prompt over the map.
 */
export type DrlContext =
  'title' | 'map' | 'look' | 'target' | 'direction' | 'menu' | 'read' | 'text' | 'pager' | 'busy';

export function contextOf(state: EngineState | null): DrlContext {
  const top = state?.top;
  if (!state) return 'busy';
  if (!top) return state.session === 'playing' && state.rest ? 'map' : 'busy';
  switch (top.kind) {
    case 'main':
      if (top.mode === 'name' || top.mode === 'seed') return 'text';
      return top.mode === 'text' || top.mode === 'badsave' ? 'read' : 'title';
    case 'more':
      return 'pager';
    case 'direction':
    case 'look':
    case 'target':
      return top.kind;
    case 'help':
      return top.items ? 'menu' : 'read';
    case 'character':
    case 'info':
    case 'messages':
    case 'assemblies':
    case 'pages':
    case 'rank':
    case 'plot':
      return 'read';
    case 'loading':
    case 'pending':
      return 'busy';
    default:
      return 'menu';
  }
}

const PAD = {
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  center: 'wait',
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
} as const;

/** Menus and the screens before a game: the arrows move, the centre selects (Enter). */
const MENU_PAD = { ...PAD, center: 'ok' } as const;

const PALETTE = [
  ...DRL_COMMANDS.filter((entry) => entry.category !== 'Keys').map((entry) => entry.id),
  SHELL_COMMAND.keyboard,
  SHELL_COMMAND.log,
];
const MORE: TouchAction = {
  command: SHELL_COMMAND.palette,
  label: 'More',
  alternates: ['menu', 'messages', 'help'],
};

export const DRL_TOUCH_LAYOUT: TouchControlLayout = {
  directionPad: PAD,
  actions: ['fire', 'action', 'reload', 'inventory', 'look', SHELL_COMMAND.palette],
  palette: PALETTE,
};

/** At this health (percent) or less, healing goes before everything else. */
export const LOW_HEALTH = 30;
/** At this health or less in a fight, healing is within reach. */
export const HURT = 50;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** A name for a button: without its numbers. */
const short = (name: string) =>
  plainText(name)
    .replace(/\s*[[(].*$/, '')
    .trim();

/** What the ground under the player offers. */
function floorAction(floor: EngineFloorItem): TouchAction | null {
  const name = short(floor.name);
  if (floor.lever) return { command: 'action', label: `Use ${name}` };
  const here = floor.use || floor.wear;
  if (floor.take)
    return { command: 'pickup', label: `Pick up ${name}`, ...(here ? { alternates: ['alt-pickup'] } : {}) };
  if (here) return { command: 'alt-pickup', label: `${floor.use ? 'Use' : 'Wear'} ${name}` };
  return null;
}

/**
 * DRL counts phase devices among its healing packs (IF_AIHEALPACK: what its
 * monsters use when they are hurt); they don't heal, they teleport.
 */
export const medkits = (player: EnginePlayer) => player.medkits.filter(({ id }) => !/phase$/.test(id));
/** Phase devices carried, a homing one (to the stairs) first. */
export const phaseDevices = (player: EnginePlayer) =>
  player.medkits
    .filter(({ id }) => /phase$/.test(id))
    .sort((one, other) => Number(other.id === 'hphase') - Number(one.id === 'hphase'));

/** The buttons of the map, the likeliest next action first. */
function mapActions(player: EnginePlayer): TouchAction[] {
  const actions: TouchAction[] = [];
  const add = (action: TouchAction | null | false | undefined) => {
    if (action && !actions.some((other) => other.command === action.command)) actions.push(action);
  };
  const { weapon, prepared } = player;
  const [kit, larger] = medkits(player);
  const [phase] = phaseDevices(player);
  const health = healthPercent(player);
  const busy = player.status.some((status) => /berserk|tired/i.test(status.name ?? status.label));
  const fight = player.foes > 0;
  const running = player.skill && !busy;
  const skill = running && !fight ? ['active'] : [];

  const loaded = canFire(weapon);
  const fire: TouchAction = {
    command: 'fire',
    alternates: ['target', ...(weapon?.altfire ? ['alt-fire', 'alt-target'] : []), 'next-target', ...skill],
  };
  const swap = prepared && !prepared.pack && { command: 'swap', label: `Swap to ${short(prepared.name)}` };
  const reload = weapon?.reload && {
    command: 'reload',
    alternates: [...(weapon.altreload ? ['alt-reload'] : []), 'swap', 'unload'],
  };

  const heal = kit && {
    command: 'heal',
    label: `Use ${short(kit.name)}`,
    alternates: [...(larger ? ['heal-large'] : []), ...(phase ? ['phase'] : []), 'inventory'],
  };
  const escape = phase && { command: 'phase', label: phase.id === 'hphase' ? 'Homing phase' : 'Phase away' };
  const down = player.stairs && { command: 'action', label: 'Go down' };

  // A bomb is ticking: off this level, by the stairs or to them.
  if (player.nuke) add(down || escape);
  if (health <= LOW_HEALTH) add(heal);
  if (fight) {
    if (loaded) add(fire);
    else if (reload) add(reload);
    else if (canFire(prepared)) add(swap);
    // Half the health gone in a fight: healing and a way out within reach.
    if (health <= HURT) {
      add(heal);
      add(escape);
    }
    // The class's skill (a marine runs) is for fights: it stays in sight.
    if (running) add({ command: 'active' });
  }
  add(down);
  // What lies here waits for the end of the fight.
  if (player.floor && !fight) add(floorAction(player.floor));
  if (player.closed) add({ command: 'action', label: 'Open' });
  else if (player.open) add({ command: 'action', label: 'Close' });
  if (!fight) add({ command: 'run', alternates: ['multi-wait', 'action', ...skill] });
  if (!fight && weapon?.ranged) add(fire);
  if (fight && loaded && weapon?.altfire) add({ command: 'alt-fire', label: capital(short(weapon.altfire)) });
  if (fight && player.quick.length) add({ command: 'quick-slots' });
  add(reload);
  if (fight || !reload) add(swap);
  add({
    command: 'inventory',
    label: 'Items',
    alternates: ['equipment', 'traits', 'player', 'assemblies'],
  });
  if (player.quick.length) add({ command: 'quick-slots' });
  add({ command: 'look', alternates: ['more', 'more-self'] });
  // One lead: the first (nothing stands out on a quiet map without a weapon).
  actions[0]!.emphasis = 'primary';
  // The dock stands over the map: no more than the thumb reaches, and always a way to the items.
  const shown = actions.slice(0, 6);
  if (!shown.some(({ command }) => command === 'inventory' || command === 'quick-slots'))
    shown[5] = actions.find(({ command }) => command === 'inventory')!;
  return [...shown, MORE];
}

/** The dock for a context: tap the main action; long-press fans its related actions. */
export function controlsFor(context: DrlContext, state: EngineState | null = null): TouchControlLayout {
  const palette = PALETTE;
  const top = state?.top ?? null;
  const back = (label: string): TouchAction => ({ command: 'escape', label });
  switch (context) {
    case 'map': {
      const player = state?.player;
      return { directionPad: PAD, actions: player ? mapActions(player) : DRL_TOUCH_LAYOUT.actions, palette };
    }
    case 'target':
      return {
        directionPad: { ...PAD, center: null },
        actions: [
          { command: 'ok', label: 'Fire', emphasis: 'primary' },
          { command: 'next-target', label: 'Next' },
          { command: 'more', label: 'Info' },
          back('Cancel'),
        ],
        palette,
      };
    case 'look':
      return {
        directionPad: { ...PAD, center: null },
        actions: [
          back('Done'),
          {
            command: 'more',
            label: 'Info',
            ...(top?.kind === 'look' && top.being ? { emphasis: 'primary' as const } : {}),
          },
          { command: 'more-self', label: 'Self' },
        ],
        palette,
      };
    case 'direction':
      return { directionPad: { ...PAD, center: null }, actions: [back('Cancel')], palette };
    case 'read': {
      const pages = top?.kind === 'pages' && (top.pages?.length ?? 0) > 1;
      const go = top && ['rank', 'plot', 'main'].includes(top.kind);
      if (go)
        return { actions: [{ command: 'ok', label: 'Continue', emphasis: 'primary', wide: true }], palette };
      return {
        actions: [
          { command: 'escape', label: top?.kind === 'help' ? 'Back' : 'Close', emphasis: 'primary' },
          { command: 'page-down' },
          { command: 'page-up' },
          ...(pages
            ? [
                { command: 'right', label: 'Next page' },
                { command: 'left', label: 'Last page' },
              ]
            : []),
          ...(top?.kind === 'character' ? [{ command: 'right', label: 'Traits' }] : []),
        ],
        palette,
      };
    }
    case 'menu':
    case 'title': {
      // The pad moves through the choices (up and down; left and right
      // between panels, as the arrow keys do), Select in its centre.
      const actions: TouchAction[] = [{ command: 'ok', label: 'Select', emphasis: 'primary' }];
      if (top?.kind === 'inventory') {
        const all = top.mode === 'all' || top.mode === 'use';
        actions[0]!.label = all
          ? 'Use'
          : top.mode === 'drop'
            ? 'Drop'
            : top.mode === 'unload'
              ? 'Unload'
              : 'Wear';
        if (all) actions.push({ command: 'backspace', label: 'Drop' });
        actions.push({ command: 'more', label: 'Info' });
      } else if (top?.kind === 'equipment') {
        actions[0]!.label = 'Take off';
        actions.push(
          { command: 'next-target', label: 'Swap' },
          { command: 'backspace', label: 'Drop' },
          { command: 'more', label: 'Info' },
        );
      } else if (top?.kind === 'traits') {
        if (top.choose) actions[0]!.label = 'Choose';
        else actions.shift();
      }
      const insists =
        (top?.kind === 'traits' && top.choose && !top.first) || (top?.kind === 'choice' && !top.escape);
      if (!insists) actions.push(back('Back'));
      return { directionPad: MENU_PAD, actions, palette };
    }
    case 'text':
      return {
        actions: [
          { command: 'ok', label: 'Done', emphasis: 'primary' },
          { command: SHELL_COMMAND.keyboard, label: 'Keyboard' },
          { command: 'backspace', label: 'Delete' },
          back('Cancel'),
        ],
        palette,
      };
    case 'pager':
      return { actions: [{ command: 'ok', label: 'Continue', emphasis: 'primary', wide: true }], palette };
    case 'busy':
      return { actions: [{ command: 'escape', label: 'Stop' }], palette };
  }
}
