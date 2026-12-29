// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Game state and input context for context-aware controls.
 *
 * The platform layer sends a read-only snapshot of a few game values with
 * every frame (field order mirrors the ST_* enum in port/rogue-archive-
 * platform.c), and says what it asks or shows (screens.ts). Together they tell
 * what Brogue is waiting for, so touch controls can offer the right actions.
 * Nothing here changes the game: every control still sends Brogue's own keys.
 */
import { SHELL_COMMAND, type TouchAction, type TouchControlLayout } from '@rogue-archive/game-api';
import { CELL_BYTES, COLS, MAP_ORIGIN_X } from './constants.ts';
import { PLAYBACK_PALETTE } from './input.ts';
import {
  confirmation,
  itemCommands,
  likelyItemCommand,
  type BrogueScreen,
  type Situation,
} from './screens.ts';

export interface BrogueState {
  hp: number;
  maxHp: number;
  nutrition: number;
  strength: number;
  depth: number;
  deepest: number;
  gold: number;
  cursor: { x: number; y: number } | null;
  cursorMode: boolean;
  textInput: boolean;
  colorsDance: boolean;
  playback: boolean;
  waiting: boolean;
  /** Down/up stairs on this level (map coordinates), when known to the game. */
  down: { x: number; y: number } | null;
  up: { x: number; y: number } | null;
  /** An enemy `x` would attack (upstream adjacentFightingDir()). Only read at a command prompt. */
  enemyAdjacent: boolean;
  /** Hostile monsters in the line of sight. Only read at a command prompt. */
  enemiesVisible: number;
  /** `T` would throw the last thrown item again (it is still carried). */
  canRethrow: boolean;
  /** `Z` rests until better (hurt or affected), rather than 100 turns. */
  needsRest: boolean;
  /** Turns of the current search, 0 to 4 (the fifth is the stronger search). */
  searching: number;
  /** Inventory letter of the first food carried. */
  foodLetter: string | null;
  playbackPaused: boolean;
  omniscience: boolean;
}

export function parseState(raw: Int32Array): BrogueState {
  const at = (i: number) => raw[i] ?? 0;
  const cursorX = at(7);
  const cursorY = at(8);
  const food = at(23);
  // Stairs are only reported in game; (0, 0) is a wall corner, never stairs.
  const stairs = (x: number, y: number) => (x > 0 || y > 0 ? { x, y } : null);
  return {
    hp: at(0),
    maxHp: at(1),
    nutrition: at(2),
    strength: at(3),
    depth: at(4),
    deepest: at(5),
    gold: at(6),
    cursor: cursorX >= 0 && cursorY >= 0 ? { x: cursorX, y: cursorY } : null,
    cursorMode: at(9) !== 0,
    textInput: at(14) !== 0,
    colorsDance: at(15) !== 0,
    playback: at(16) !== 0,
    waiting: at(17) !== 0,
    up: stairs(at(10), at(11)),
    down: stairs(at(12), at(13)),
    enemyAdjacent: at(18) !== 0,
    enemiesVisible: at(19),
    canRethrow: at(20) !== 0,
    needsRest: at(21) !== 0,
    searching: at(22),
    foodLetter: food >= 97 && food <= 122 ? String.fromCharCode(food) : null,
    playbackPaused: at(24) !== 0,
    omniscience: at(25) !== 0,
  };
}

/** Upstream Rogue.h: STOMACH_SIZE 2150, HUNGER_THRESHOLD 350, WEAK 150, FAINT 50. */
export function hungerLabel(nutrition: number): string | null {
  if (nutrition <= 0) return 'Starving';
  if (nutrition < 50) return 'Faint';
  if (nutrition < 150) return 'Weak';
  if (nutrition < 350) return 'Hungry';
  return null;
}

export type BrogueContext =
  'title' | 'busy' | 'more' | 'yesno' | 'menu' | 'item' | 'text' | 'page' | 'targeting' | 'map' | 'playback';

/** What each of Brogue's questions and pages (screens.ts) means for the controls. */
const CONTEXTS: Record<BrogueScreen['kind'], BrogueContext> = {
  map: 'map',
  target: 'targeting',
  more: 'more',
  notice: 'more',
  scores: 'more',
  death: 'more',
  grave: 'more',
  victory: 'more',
  confirm: 'yesno',
  inventory: 'menu',
  choice: 'menu',
  letter: 'menu',
  files: 'menu',
  item: 'item',
  text: 'text',
  alert: 'page',
  page: 'page',
  help: 'page',
  discoveries: 'page',
  feats: 'page',
  stats: 'page',
  archive: 'page',
};

/**
 * What Brogue is waiting for, from its own account of it. `waiting` false
 * means the engine is busy (animating, auto-exploring, travelling); callers
 * debounce that so brief animations don't flicker the controls.
 */
export function detectContext(
  inGame: boolean,
  state: BrogueState,
  screen: BrogueScreen | null,
): BrogueContext {
  const context = screen ? CONTEXTS[screen.kind] : null;
  // (The title screen animates: it is never "waiting".)
  if (!inGame) return context && context !== 'map' && state.waiting ? context : 'title';
  // A recording plays back: its own controls, whether running (busy) or paused.
  if (state.playback && (!state.waiting || context === null || context === 'map')) return 'playback';
  if (!state.waiting) return 'busy';
  if (context === null) return state.textInput ? 'menu' : 'map';
  // The keyboard cursor for looking around is a command prompt too.
  return context === 'map' && state.cursorMode ? 'targeting' : context;
}

/** The targeting prompt: throwing, zapping a staff or wand, or looking (keyboard cursor). */
export type Aim = 'throw' | 'zap' | 'look';

/** Reads what is aimed from Brogue's message lines (rows 0-2). */
export function readAim(cells: Uint8Array): Aim | undefined {
  let messages = '';
  for (let y = 0; y < 3; y++) {
    // Messages start right of the sidebar (upstream mapToWindowX(0)).
    for (let x = MAP_ORIGIN_X; x < COLS; x++) {
      const offset = (y * COLS + x) * CELL_BYTES;
      const sprite = cells[offset]! | (cells[offset + 1]! << 8);
      messages += sprite >= 32 && sprite < 127 ? String.fromCharCode(sprite) : ' ';
    }
    messages += '\n';
  }
  // Items.c throwCommand: "Throw <item> where?"; useStaffOrWand: "Zapping your <item>:".
  if (/\bThrow\b.* where\?/.test(messages)) return 'throw';
  if (/\bZapping your\b/.test(messages)) return 'zap';
  return !messages.includes('<tab>') || /Examine what\?/.test(messages) ? 'look' : undefined;
}

const PAD = {
  nw: 'move-nw',
  n: 'move-n',
  ne: 'move-ne',
  w: 'move-w',
  center: 'rest',
  e: 'move-e',
  sw: 'move-sw',
  s: 'move-s',
  se: 'move-se',
} as const;

function a(command: string, extra: Omit<TouchAction, 'command'> = {}): TouchAction {
  return { command, ...extra };
}

/**
 * The details panel's actions for the dock: the main ones as buttons (the
 * likely one emphasized), naming items (Relabel, Call) as long-press options
 * on the last of them, to keep the dock short.
 */
function itemDock(item: Extract<BrogueScreen, { kind: 'item' }>): TouchAction[] {
  const ids = itemCommands(item);
  const naming: string[] = ids.filter((id) => id === 'relabel' || id === 'call');
  const main = ids.filter((id) => !naming.includes(id));
  const primary = likelyItemCommand(item, main);
  return main.map((id, index) =>
    a(id, {
      ...(id === primary ? { emphasis: 'primary' as const } : {}),
      ...(index === main.length - 1 && naming.length ? { alternates: naming } : {}),
    }),
  );
}

/** Brogue's directions (GlobalsBase.c nbDirs) as moves. */
const DIRECTIONS = ['move-n', 'move-s', 'move-w', 'move-e', 'move-nw', 'move-sw', 'move-ne', 'move-se'];

const same = (a: { x: number; y: number } | null, b: { x: number; y: number } | null) =>
  !!a && !!b && a.x === b.x && a.y === b.y;

/** The dock on the map: quiet (exploring) or in danger (an enemy in view or adjacent). */
function mapDock(state: BrogueState, shift: boolean, now: Situation): TouchAction[] {
  const danger = state.enemyAdjacent || state.enemiesVisible > 0;
  const hungry = hungerLabel(state.nutrition) !== null && state.foodLetter !== null;
  const wounded = state.maxHp > 0 && state.hp < state.maxHp * 0.5;
  // `>` shows the route to the stairs (the cursor moves onto them); a second `>` goes.
  const route = same(state.cursor, state.down) ? 'descend' : same(state.cursor, state.up) ? 'ascend' : null;
  const restLong = state.needsRest ? 'auto-rest' : 'rest-100';
  // Brogue won't explore in the dark, confused or trapped, and has nothing to do once all is explored.
  const explore = now.explore ?? 'more';
  // The way on: down, or with the Amulet back up; only stairs the player knows of.
  const stairs = [...(state.down ? ['descend'] : []), ...(state.up ? ['ascend'] : [])];
  if (now.amulet) stairs.reverse();
  const onwards = (now.amulet ? state.up : state.down) ? stairs[0]! : null;
  const usable = Boolean(now.usable);
  // "Hungry" can wait for the end of a fight; fainting can't.
  const eating = hungry && (!danger || state.nutrition < 50);
  // One button leads, in order of urgency: the stairs route shown, then hunger,
  // then in danger what gets a wounded hero out (the pack's magic, else the
  // stairs), fighting or throwing, or (quiet) resting when badly hurt, or the
  // stairs once the level is explored (a long search when none are known).
  const lead = route
    ? 'route'
    : eating
      ? 'eat'
      : danger
        ? wounded && usable
          ? 'apply'
          : wounded && stairs.length
            ? 'escape'
            : state.enemyAdjacent
              ? 'fight'
              : now.harmful
                ? 'throw-harmful'
                : state.canRethrow
                  ? 'rethrow'
                  : null
        : wounded
          ? 'rest'
          : explore === 'done'
            ? onwards
              ? 'stairs'
              : 'search'
            : null;
  const primary = (is: boolean) => (is ? { emphasis: 'primary' as const } : {});
  const actions: TouchAction[] = [];

  if (route) {
    actions.push(
      a(route, {
        label: route === 'descend' ? 'Go ↓' : 'Go ↑',
        emphasis: 'primary',
        alternates: [
          ...(explore === 'more' ? ['explore'] : []),
          ...stairs.filter((id) => id !== route),
          'shift',
        ],
      }),
    );
  }
  if (eating) actions.push(a('eat', primary(lead === 'eat')));
  const captive =
    now.captive && now.captiveDir !== undefined
      ? a(DIRECTIONS[now.captiveDir]!, { label: `Free ${now.captive}` })
      : null;

  // Shift + a move runs until something interesting happens; while latched, show it.
  const run = a('shift', { label: 'Run ⇧', active: shift });
  if (danger) {
    // `x` fights an adjacent enemy (and explores otherwise). Resting and searching
    // stay reachable on a long-press, never as the main button.
    const quiet = ['search', 'rest', ...(route ? [] : stairs), 'shift'];
    const step = shift
      ? run
      : state.enemyAdjacent
        ? a('explore', { label: 'Fight', ...primary(lead === 'fight'), alternates: quiet })
        : explore === 'more'
          ? a('explore', { alternates: quiet })
          : explore === 'done' && onwards && !route
            ? a(onwards, { alternates: ['search', 'rest', ...stairs.slice(1), 'shift'] })
            : a('rest', { alternates: quiet.filter((id) => id !== 'rest') });
    // Throwing in one tap: a potion known to be harmful, the same item again (at the
    // nearest target), or choose one.
    const throwing = now.harmful
      ? a('throw-harmful', {
          ...primary(lead === 'throw-harmful'),
          alternates: ['throw', ...(state.canRethrow ? ['rethrow'] : [])],
        })
      : state.canRethrow
        ? a('rethrow', { ...primary(lead === 'rethrow'), alternates: ['throw'] })
        : a('throw');
    // Staffs, wands, charms, potions and scrolls are all used with Apply.
    const apply = usable ? [a('apply', primary(lead === 'apply'))] : [];
    // The way out: badly hurt, or with the Amulet (and the Warden behind).
    const out =
      (wounded || now.amulet) && stairs.length && !route
        ? [a(stairs[0]!, { ...primary(lead === 'escape'), alternates: stairs.slice(1) })]
        : [];
    const steps = out.length && step.command === stairs[0] ? [] : [step];
    if (wounded) actions.push(...apply, ...out, ...steps, throwing);
    // Next to an enemy, fight; an enemy further off is met with a throw or the
    // pack's magic before walking on.
    else if (state.enemyAdjacent || shift) actions.push(...steps, throwing, ...apply, ...out);
    else actions.push(throwing, ...apply, ...out, ...steps);
    if (now.swap) actions.push(a('swap', { label: `Swap: ${now.swap}` }));
  } else {
    if (shift) actions.push(run);
    else if (lead === 'stairs')
      actions.push(
        a(stairs[0]!, { emphasis: 'primary', alternates: [...stairs.slice(1), 'explore', 'shift'] }),
      );
    else if (!route && explore === 'more') actions.push(a('explore', { alternates: [...stairs, 'shift'] }));
    actions.push(
      lead === 'rest'
        ? a(restLong, { label: 'Rest', emphasis: 'primary', alternates: ['search', 'long-search', 'rest'] })
        : lead === 'search'
          ? a('long-search', { emphasis: 'primary', alternates: ['search', 'rest', restLong, 'shift'] })
          : a('search', {
              ...(state.searching > 0 ? { label: `Search ${state.searching}/5` } : {}),
              alternates: ['long-search', 'rest', restLong],
            }),
    );
    // Nothing to explore, or leaving with the Amulet: the way out, unless it leads already.
    const leaving = explore !== 'more' || (now.amulet && state.up);
    if (!shift && !route && lead !== 'stairs' && leaving && stairs.length)
      actions.push(a(stairs[0]!, { alternates: [...stairs.slice(1), 'shift'] }));
    if (now.lock) actions.push(a('use-key'));
  }
  if (captive) actions.push(captive);
  actions.push(
    a('inventory', {
      label: 'Pack',
      alternates: [
        ...(danger && usable ? [] : ['apply']),
        'throw',
        'equip',
        'unequip',
        'drop',
        ...(now.swap ? ['swap'] : []),
        ...(state.foodLetter && !eating ? ['eat'] : []),
      ],
    }),
  );
  actions.push(a('look', { alternates: ['stealth-range'] }));
  actions.push(a(SHELL_COMMAND.palette, { label: 'More' }));
  return actions;
}

/** Watching a recording: Brogue's playback keys (Recordings.c executePlaybackInput). */
function playbackDock(state: BrogueState): TouchAction[] {
  return [
    a('playback-pause', { label: state.playbackPaused ? 'Play' : 'Pause', emphasis: 'primary' }),
    a('playback-slower'),
    a('playback-faster'),
    a('playback-next-turn', {
      alternates: ['playback-previous-turn', 'playback-next-level', 'playback-previous-level'],
    }),
    a('playback-omniscience', { active: state.omniscience }),
    a(SHELL_COMMAND.palette, { label: 'More' }),
  ];
}

/** The targeting dock's confirm button, named for what confirming does. */
const AIM_LABEL: Record<Aim, string> = { throw: 'Throw', zap: 'Zap', look: 'Go' };

export interface ControlOptions {
  /** What Brogue asks or shows (screens.ts). */
  screen?: BrogueScreen | null;
  /** Shift is latched. */
  shift?: boolean;
  aim?: Aim;
}

/** Touch controls for each context. Long-press alternates fan out from their button. */
export function controlsFor(
  context: BrogueContext,
  state: BrogueState,
  palette: string[],
  { screen = null, shift = false, aim }: ControlOptions = {},
): TouchControlLayout {
  switch (context) {
    case 'title':
      // Phones show the title menu as large buttons (title.ts).
      return { actions: [a('cancel', { label: 'Back' }), a('confirm', { label: 'OK' })], palette };
    case 'busy':
      return { actions: [a('cancel', { label: 'Stop', emphasis: 'primary' })], palette };
    case 'more':
      return {
        actions: [
          a('acknowledge', { label: 'Continue', emphasis: 'primary', wide: true }),
          // "You die... (press 'i' to view your inventory)".
          ...(screen?.kind === 'death' ? [a('inventory', { label: 'Inventory' })] : []),
        ],
        palette,
      };
    case 'page':
      return {
        actions: [
          ...(screen?.kind === 'archive'
            ? [a('previous-item', { label: '▲ Older' }), a('next-item', { label: '▼ Newer' })]
            : []),
          screen?.kind === 'alert'
            ? a('confirm', { label: 'OK', emphasis: 'primary', wide: true })
            : a('acknowledge', { label: 'Close', emphasis: 'primary', wide: screen?.kind !== 'archive' }),
        ],
        reading: true,
        palette,
      };
    case 'yesno': {
      const { yes, no, danger } = confirmation(screen?.kind === 'confirm' ? screen.text : '');
      const safe = { emphasis: 'primary' as const };
      return {
        actions: [
          a('confirm', { label: yes, ...(danger ? {} : safe) }),
          a('cancel', { label: no, ...(danger ? safe : {}) }),
        ],
        palette,
      };
    }
    case 'text': {
      const prompt = screen?.kind === 'text' ? screen.prompt : '';
      // After a game, Brogue offers to keep its recording under a suggested name.
      const recording = prompt.startsWith('Save recording as');
      const named = recording || prompt.startsWith('Save game as');
      return {
        actions: [
          a('confirm', {
            label: recording ? 'Save recording' : named ? 'Save' : 'Done',
            ...(named ? { emphasis: 'primary' as const } : {}),
          }),
          a('cancel', { label: recording ? "Don't save" : 'Cancel' }),
          a(SHELL_COMMAND.keyboard, {
            label: named ? 'Rename' : 'Type',
            ...(named ? {} : { emphasis: 'primary' as const }),
          }),
        ],
        palette,
      };
    }
    case 'menu': {
      const asked = screen?.kind === 'inventory' && screen.prompt !== undefined;
      // A scroll already read insists on an item: there is no way back.
      const insists = asked && !screen.actions;
      return {
        actions: [
          ...(insists ? [] : [a('cancel', { label: 'Back' })]),
          // Shift + choosing an item shows its details instead of using it.
          ...(asked ? [a('shift', { label: 'Shift ⓘ', active: shift })] : []),
          ...(screen?.kind === 'letter' ? [] : [a('confirm', { label: 'OK' })]),
          a(SHELL_COMMAND.keyboard, { label: 'Type' }),
        ],
        palette,
      };
    }
    case 'item':
      // Stepping through the inventory (Previous above Next), Back, then the
      // panel's own buttons nearest the thumb.
      return {
        actions: [
          a('previous-item', { alternates: ['next-item'] }),
          a('next-item'),
          a('cancel', { label: 'Back' }),
          ...(screen?.kind === 'item' ? itemDock(screen) : []),
        ],
        reading: true,
        palette,
      };
    case 'targeting':
      return {
        directionPad: PAD,
        actions: [
          a('confirm', { label: aim ? AIM_LABEL[aim] : 'Confirm', emphasis: 'primary' }),
          a('next-target', { label: 'Next', alternates: ['shift'] }),
          a('cancel', { label: 'Cancel' }),
        ],
        palette,
      };
    case 'map':
      return {
        directionPad: PAD,
        actions: mapDock(state, shift, screen?.kind === 'map' ? screen : {}),
        palette,
      };
    case 'playback':
      return { actions: playbackDock(state), palette: PLAYBACK_PALETTE };
  }
}
