import { describe, expect, it } from 'vitest';
import { SHELL_COMMAND, type TouchAction } from '@rogue-archive/game-api';
import { COLS, EventType, ROWS } from '../adapter/constants.ts';
import {
  BROGUE_COMMANDS,
  BROGUE_TOUCH_LAYOUT,
  PLAYBACK_PALETTE,
  commandEvents,
  commandToBrogue,
} from '../adapter/input.ts';
import { controlsFor, detectContext, parseState, readAim, type BrogueState } from '../adapter/state.ts';
import type { BrogueScreen, Situation } from '../adapter/screens.ts';

/** Snapshot fields in ST_* order (port/rogue-archive-platform.c). */
const ST = {
  hp: 0,
  maxHp: 1,
  nutrition: 2,
  cursorX: 7,
  cursorY: 8,
  cursorMode: 9,
  upX: 10,
  upY: 11,
  downX: 12,
  downY: 13,
  textInput: 14,
  playback: 16,
  waiting: 17,
  enemyAdjacent: 18,
  enemiesVisible: 19,
  canRethrow: 20,
  needsRest: 21,
  searching: 22,
  foodLetter: 23,
  playbackPaused: 24,
  omniscience: 25,
} as const;

function snapshot(fields: Partial<Record<keyof typeof ST, number>> = {}): BrogueState {
  const raw = new Int32Array(26);
  const values = {
    hp: 30,
    maxHp: 30,
    nutrition: 1800,
    cursorX: -1,
    cursorY: -1,
    upX: 10,
    upY: 5,
    downX: 60,
    downY: 20,
    waiting: 1,
    foodLetter: 'a'.charCodeAt(0),
    ...fields,
  };
  for (const [name, value] of Object.entries(values)) raw[ST[name as keyof typeof ST]] = value;
  return parseState(raw);
}

function screen(rows: Record<number, string>): Uint8Array {
  const cells = new Uint8Array(COLS * ROWS * 8);
  for (const [row, text] of Object.entries(rows)) {
    for (let i = 0; i < text.length; i++) cells[(Number(row) * COLS + 21 + i) * 8] = text.charCodeAt(i);
  }
  return cells;
}

const mapActions = (state: BrogueState, now: Partial<Situation> = {}, shift = false) =>
  controlsFor('map', state, [], { screen: { kind: 'map', effects: [], ...now } as BrogueScreen, shift })
    .actions as TouchAction[];
const dock = (context: Parameters<typeof controlsFor>[0], screen: BrogueScreen) =>
  controlsFor(context, snapshot(), [], { screen }).actions as TouchAction[];
const commands = (actions: TouchAction[]) => actions.map((action) => action.command);
const primaries = (actions: TouchAction[]) => actions.filter((action) => action.emphasis === 'primary');
const find = (actions: TouchAction[], command: string) =>
  actions.find((action) => action.command === command);

describe('state snapshot', () => {
  it('reads the new read-only fields after the original ones', () => {
    const state = snapshot({
      enemyAdjacent: 1,
      enemiesVisible: 3,
      canRethrow: 1,
      needsRest: 1,
      searching: 2,
      playbackPaused: 1,
      omniscience: 1,
    });
    expect(state).toMatchObject({
      enemyAdjacent: true,
      enemiesVisible: 3,
      canRethrow: true,
      needsRest: true,
      searching: 2,
      foodLetter: 'a',
      playbackPaused: true,
      omniscience: true,
      down: { x: 60, y: 20 },
      up: { x: 10, y: 5 },
    });
    expect(snapshot({ foodLetter: 0 }).foodLetter).toBeNull();
  });

  it('still reads an older, shorter snapshot', () => {
    const state = parseState(new Int32Array([20, 30, 1800, 12, 1, 1, 0, -1, -1, 0, 0, 0, 0, 0, 0, 1, 0, 1]));
    expect(state).toMatchObject({ enemyAdjacent: false, canRethrow: false, foodLetter: null, down: null });
  });
});

describe('what is aimed', () => {
  it('tells throwing, zapping and looking apart from the prompt text', () => {
    expect(readAim(screen({ 0: 'Throw your dart where? (<hjklyubn>, mouse, or <tab>)' }))).toBe('throw');
    expect(
      readAim(
        screen({
          0: 'Direction? (<hjklyubn>, mouse, or <tab>; <return> to confirm)',
          1: 'Zapping your staff of firebolt [2/2]:',
        }),
      ),
    ).toBe('zap');
    expect(readAim(screen({ 0: 'you see a goblin.' }))).toBe('look');
    expect(readAim(screen({ 0: 'Choose a target (<tab>)' }))).toBeUndefined();
  });
});

describe("Brogue's own account of what it waits for", () => {
  const at = (kind: string, fields: Parameters<typeof snapshot>[0] = {}, inGame = true) =>
    detectContext(inGame, snapshot(fields), { kind, effects: [] } as unknown as BrogueScreen);

  it('gives every question and page its own controls, never the map buttons', () => {
    expect(at('map')).toBe('map');
    expect(at('map', { cursorMode: 1 })).toBe('targeting');
    expect(at('target')).toBe('targeting');
    expect(at('confirm')).toBe('yesno');
    for (const kind of ['more', 'notice', 'death', 'grave', 'scores', 'victory'])
      expect(at(kind)).toBe('more');
    for (const kind of ['inventory', 'choice', 'letter', 'files']) expect(at(kind)).toBe('menu');
    for (const kind of ['help', 'feats', 'discoveries', 'archive', 'stats', 'alert', 'page'])
      expect(at(kind)).toBe('page');
    expect(at('item')).toBe('item');
    expect(at('text', { textInput: 1 })).toBe('text');
  });

  it('is busy while the engine works, and at the title before and after a game', () => {
    expect(at('map', { waiting: 0 })).toBe('busy');
    expect(detectContext(false, snapshot({ waiting: 0 }), null)).toBe('title');
    expect(at('files', {}, false)).toBe('menu');
    expect(at('scores', {}, false)).toBe('more');
    // The title menu animates and is never waiting.
    expect(at('map', { waiting: 0 }, false)).toBe('title');
  });
});

describe('quiet dock', () => {
  it('offers Explore, Search, Pack, Look and More, with nothing pressing', () => {
    const actions = mapActions(snapshot());
    expect(commands(actions)).toEqual(['explore', 'search', 'inventory', 'look', SHELL_COMMAND.palette]);
    expect(primaries(actions)).toEqual([]);
    expect(find(actions, 'explore')?.alternates).toEqual(['descend', 'ascend', 'shift']);
    expect(find(actions, 'inventory')?.alternates).toEqual([
      'apply',
      'throw',
      'equip',
      'unequip',
      'drop',
      'eat',
    ]);
    // Swapping back to the last weapon, when there is one.
    expect(find(mapActions(snapshot(), { swap: 'axe' }), 'inventory')?.alternates).toContain('swap');
  });

  it('names the long rest by what it will do', () => {
    expect(find(mapActions(snapshot()), 'search')?.alternates).toEqual(['long-search', 'rest', 'rest-100']);
    expect(find(mapActions(snapshot({ needsRest: 1 })), 'search')?.alternates).toEqual([
      'long-search',
      'rest',
      'auto-rest',
    ]);
  });

  it("shows the search's progress towards the fifth, stronger search", () => {
    expect(find(mapActions(snapshot({ searching: 3 })), 'search')?.label).toBe('Search 3/5');
    expect(find(mapActions(snapshot()), 'search')?.label).toBeUndefined();
  });

  it('leads with Rest when badly hurt and nothing is in view', () => {
    const actions = mapActions(snapshot({ hp: 10, needsRest: 1 }));
    expect(primaries(actions)).toEqual([expect.objectContaining({ command: 'auto-rest', label: 'Rest' })]);
  });

  it('leads with Eat when hungry, eating the food by its letter', () => {
    const actions = mapActions(snapshot({ nutrition: 300, foodLetter: 'c'.charCodeAt(0) }));
    expect(actions[0]).toMatchObject({ command: 'eat', emphasis: 'primary' });
    expect(primaries(actions)).toHaveLength(1);
    expect(commandEvents('eat', { food: 'c' }).map((event) => event[1])).toEqual([
      'a'.charCodeAt(0),
      'c'.charCodeAt(0),
    ]);
    // Without food there is nothing to eat: no button.
    expect(commands(mapActions(snapshot({ nutrition: 300, foodLetter: 0 })))).not.toContain('eat');
  });

  it('makes "Go ↓" the main button once the route to the stairs is shown', () => {
    const actions = mapActions(snapshot({ cursorX: 60, cursorY: 20 }));
    expect(actions[0]).toMatchObject({ command: 'descend', label: 'Go ↓', emphasis: 'primary' });
    expect(actions[0]!.alternates).toContain('explore');
    expect(primaries(actions)).toHaveLength(1);
    expect(mapActions(snapshot({ cursorX: 10, cursorY: 5 }))[0]).toMatchObject({
      command: 'ascend',
      label: 'Go ↑',
    });
    // The cursor elsewhere is just a preview.
    expect(mapActions(snapshot({ cursorX: 61, cursorY: 20 }))[0]).toMatchObject({ command: 'explore' });
  });

  it('leads with the stairs once Brogue says there is nothing left to explore', () => {
    const actions = mapActions(snapshot(), { explore: 'done' });
    expect(actions[0]).toMatchObject({ command: 'descend', emphasis: 'primary' });
    expect(actions[0]!.alternates).toContain('explore');
    expect(commands(actions)).not.toContain('explore');
  });

  it('leads up the stairs with the Amulet', () => {
    const actions = mapActions(snapshot(), { explore: 'done', amulet: true });
    expect(actions[0]).toMatchObject({ command: 'ascend', emphasis: 'primary' });
    expect(actions[0]!.alternates![0]).toBe('descend');
  });

  it('leads with a long search when all is explored and no way on is known', () => {
    const actions = mapActions(snapshot({ downX: 0, downY: 0 }), { explore: 'done' });
    expect(actions[0]).toMatchObject({ command: 'long-search', emphasis: 'primary' });
    expect(actions[1]).toMatchObject({ command: 'ascend' });
    expect(commands(actions)).not.toContain('descend');
  });

  it('offers no stairs the player has not found', () => {
    const actions = mapActions(snapshot({ downX: 0, downY: 0 }));
    expect(find(actions, 'explore')?.alternates).toEqual(['ascend', 'shift']);
  });

  it('does not offer to explore while Brogue would refuse (confused, in the dark)', () => {
    const actions = mapActions(snapshot(), { explore: 'dark' });
    expect(commands(actions)).not.toContain('explore');
    expect(actions[0]).toMatchObject({ command: 'search' });
  });

  it('offers to free a captive beside the player, by moving into it', () => {
    const actions = mapActions(snapshot(), { captive: 'monkey', captiveDir: 5 });
    expect(find(actions, 'move-sw')).toMatchObject({ label: 'Free monkey' });
    // Also while its captors are around.
    expect(
      find(mapActions(snapshot({ enemiesVisible: 1 }), { captive: 'ogre', captiveDir: 0 }), 'move-n'),
    ).toMatchObject({ label: 'Free ogre' });
  });

  it('takes a carried key to the known place it fits, by a click there', () => {
    const lock = { x: 41, y: 10 };
    expect(commands(mapActions(snapshot(), { lock }))).toContain('use-key');
    expect(commands(mapActions(snapshot()))).not.toContain('use-key');
    const events = commandEvents('use-key', { lock });
    // The map starts 21 columns right and 3 rows down (Rogue.h mapToWindowX/Y).
    expect(events.map((event) => event.slice(0, 3))).toEqual([
      [EventType.MOUSE_ENTERED_CELL, 62, 13],
      [EventType.MOUSE_DOWN, 62, 13],
      [EventType.MOUSE_UP, 62, 13],
    ]);
    expect(commandEvents('use-key', {})).toEqual([]);
  });

  it('keeps Run in place of Explore while Shift is latched', () => {
    expect(mapActions(snapshot(), {}, true)[0]).toMatchObject({
      command: 'shift',
      label: 'Run ⇧',
      active: true,
    });
  });
});

describe('danger dock', () => {
  it('fights an adjacent enemy with x; no Rest or Search as a main button, even when hurt', () => {
    const actions = mapActions(snapshot({ enemyAdjacent: 1, enemiesVisible: 1 }));
    expect(commands(actions)).toEqual(['explore', 'throw', 'inventory', 'look', SHELL_COMMAND.palette]);
    expect(actions[0]).toMatchObject({ label: 'Fight', emphasis: 'primary' });
    expect(actions[0]!.alternates).toEqual(['search', 'rest', 'descend', 'ascend', 'shift']);
    expect(primaries(actions)).toHaveLength(1);
    // The pack's magic is one button away.
    const armed = mapActions(snapshot({ enemyAdjacent: 1, enemiesVisible: 1 }), { usable: true });
    expect(commands(armed).slice(0, 3)).toEqual(['explore', 'throw', 'apply']);
    expect(find(armed, 'inventory')!.alternates).not.toContain('apply');
  });

  it('badly hurt, leads with the pack’s magic, then the stairs', () => {
    const hurt = snapshot({ hp: 5, needsRest: 1, enemyAdjacent: 1, enemiesVisible: 1 });
    const armed = mapActions(hurt, { usable: true });
    expect(commands(armed).slice(0, 4)).toEqual(['apply', 'descend', 'explore', 'throw']);
    expect(armed[0]).toMatchObject({ emphasis: 'primary' });
    expect(primaries(armed)).toHaveLength(1);
    // Nothing to use: the stairs, if any are known; else the fight.
    expect(mapActions(hurt)[0]).toMatchObject({ command: 'descend', emphasis: 'primary' });
    const lost = mapActions({ ...hurt, down: null, up: null });
    expect(lost[0]).toMatchObject({ command: 'explore', label: 'Fight', emphasis: 'primary' });
    for (const dock of [armed, lost]) {
      expect(commands(dock)).not.toContain('rest');
      expect(commands(dock)).not.toContain('search');
    }
  });

  it('with the Amulet, keeps the way up at hand', () => {
    const chased = mapActions(snapshot({ enemiesVisible: 1 }), { amulet: true, usable: true });
    expect(commands(chased).slice(0, 4)).toEqual(['throw', 'apply', 'ascend', 'explore']);
    const quiet = mapActions(snapshot(), { explore: 'more', amulet: true });
    expect(commands(quiet)).toContain('ascend');
    expect(quiet[0]).toMatchObject({ command: 'explore' });
  });

  it('offers a potion known to be harmful, and the last weapon by name', () => {
    const actions = mapActions(snapshot({ enemiesVisible: 1, canRethrow: 1 }), {
      harmful: 'f',
      swap: 'war axe',
    });
    expect(find(actions, 'throw-harmful')).toMatchObject({
      emphasis: 'primary',
      alternates: ['throw', 'rethrow'],
    });
    expect(find(actions, 'swap')).toMatchObject({ label: 'Swap: war axe' });
    expect(commandEvents('throw-harmful', { harmful: 'f' }).map((event) => event[1])).toEqual([
      't'.charCodeAt(0),
      'f'.charCodeAt(0),
    ]);
  });

  it('offers the way out instead of Explore once the level is explored', () => {
    const actions = mapActions(snapshot({ enemiesVisible: 1 }), { explore: 'done' });
    expect(commands(actions).slice(0, 2)).toEqual(['throw', 'descend']);
    expect(actions[1]!.emphasis).toBeUndefined();
  });

  it('throws again in one tap when the last thrown item is still carried', () => {
    const inView = mapActions(snapshot({ enemiesVisible: 2, canRethrow: 1 }));
    expect(find(inView, 'rethrow')).toMatchObject({ emphasis: 'primary', alternates: ['throw'] });
    // (Not "Fight": nothing is adjacent.)
    expect(find(inView, 'explore')?.label).toBeUndefined();
    expect(find(inView, 'explore')?.emphasis).toBeUndefined();
    const adjacent = mapActions(snapshot({ enemyAdjacent: 1, enemiesVisible: 1, canRethrow: 1 }));
    expect(find(adjacent, 'rethrow')?.emphasis).toBeUndefined();
    expect(commands(mapActions(snapshot({ enemiesVisible: 1 })))).toContain('throw');
  });

  it('still offers the stairs route first, and food when fainting', () => {
    const route = mapActions(snapshot({ enemiesVisible: 1, cursorX: 60, cursorY: 20 }));
    expect(route[0]).toMatchObject({ command: 'descend', emphasis: 'primary' });
    // (Merely hungry, the fight comes first.)
    const peckish = mapActions(snapshot({ enemyAdjacent: 1, enemiesVisible: 1, nutrition: 300 }));
    expect(peckish[0]).toMatchObject({ label: 'Fight', emphasis: 'primary' });
    expect(commands(peckish)).not.toContain('eat');
    const hungry = mapActions(snapshot({ enemyAdjacent: 1, enemiesVisible: 1, nutrition: 40 }));
    expect(hungry[0]).toMatchObject({ command: 'eat', emphasis: 'primary' });
    expect(primaries(hungry)).toHaveLength(1);
  });
});

describe('targeting dock', () => {
  const confirm = (aim?: 'throw' | 'zap' | 'look') =>
    (controlsFor('targeting', snapshot(), [], { aim }).actions[0] as TouchAction).label;
  it('names the confirm button after the pending action', () => {
    expect(confirm('throw')).toBe('Throw');
    expect(confirm('zap')).toBe('Zap');
    expect(confirm('look')).toBe('Go');
    expect(confirm()).toBe('Confirm');
  });
});

describe('docks for screens played as Brogue draws them', () => {
  it('names both answers and leads with the safe one', () => {
    const [yes, no] = dock('yesno', { kind: 'confirm', serial: 1, text: 'Venture into flame?' });
    expect(yes!.emphasis).toBeUndefined();
    expect(no).toMatchObject({ command: 'cancel', emphasis: 'primary' });
    const [save] = dock('yesno', { kind: 'confirm', serial: 1, text: 'Save this game and exit?' });
    expect(save).toMatchObject({ command: 'confirm', emphasis: 'primary' });
  });

  it('closes a page with Space, and scrolls the message archive', () => {
    expect(commands(dock('page', { kind: 'help', serial: 1 } as BrogueScreen))).toEqual(['acknowledge']);
    expect(commands(dock('page', { kind: 'archive', serial: 1 } as unknown as BrogueScreen))).toEqual([
      'previous-item',
      'next-item',
      'acknowledge',
    ]);
  });

  it('has no Back where a scroll already read insists on an item', () => {
    const asks = (actions: boolean) =>
      commands(
        dock('menu', {
          kind: 'inventory',
          serial: 1,
          prompt: 'Enchant what?',
          actions,
          items: [],
        } as unknown as BrogueScreen),
      );
    expect(asks(false)).not.toContain('cancel');
    expect(asks(true)).toContain('cancel');
  });

  it('types, finishes or cancels a text entry', () => {
    const actions = dock('text', { kind: 'text', serial: 1, prompt: 'call it: ' } as BrogueScreen);
    expect(commands(actions)).toEqual(['confirm', 'cancel', SHELL_COMMAND.keyboard]);
    expect(actions[2]).toMatchObject({ label: 'Type', emphasis: 'primary' });
  });
});

describe('recording playback', () => {
  it('has its own context while playing and while paused', () => {
    expect(detectContext(true, snapshot({ playback: 1, waiting: 0 }), null)).toBe('playback');
    expect(detectContext(true, snapshot({ playback: 1 }), null)).toBe('playback');
    // Menus opened from playback (inventory) are still menus.
    const pack = { kind: 'inventory', serial: 1, items: [] } as unknown as BrogueScreen;
    expect(detectContext(true, snapshot({ playback: 1 }), pack)).toBe('menu');
    expect(detectContext(true, snapshot({ waiting: 0 }), null)).toBe('busy');
  });

  it('offers pause, speed, seeking and omniscience, with its own palette', () => {
    const layout = controlsFor(
      'playback',
      snapshot({ playback: 1, omniscience: 1 }),
      BROGUE_TOUCH_LAYOUT.palette,
    );
    const actions = layout.actions as TouchAction[];
    expect(commands(actions)).toEqual([
      'playback-pause',
      'playback-slower',
      'playback-faster',
      'playback-next-turn',
      'playback-omniscience',
      SHELL_COMMAND.palette,
    ]);
    expect(actions[0]).toMatchObject({ label: 'Pause' });
    expect(find(actions, 'playback-omniscience')).toMatchObject({ active: true });
    expect(layout.directionPad).toBeUndefined();
    expect(layout.palette).toBe(PLAYBACK_PALETTE);
    const paused = controlsFor('playback', snapshot({ playback: 1, playbackPaused: 1 }), []);
    expect(paused.actions[0]).toMatchObject({ label: 'Play' });
  });
});

describe('commands', () => {
  it('reaches the five-turn search with Ctrl+S', () => {
    expect(commandToBrogue('long-search')).toEqual([EventType.KEYSTROKE, 's'.charCodeAt(0), 0, 1, 0]);
    expect(commandToBrogue('search')).toEqual([EventType.KEYSTROKE, 's'.charCodeAt(0), 0, 0, 0]);
  });

  it('keeps diagonal-moving letters and playback keys out of the palette', () => {
    const palette = BROGUE_TOUCH_LAYOUT.palette;
    expect(palette).not.toContain('yes');
    expect(palette).not.toContain('no');
    expect(palette.filter((id) => id.startsWith('playback-'))).toEqual([]);
    expect(palette).toContain('long-search');
    for (const id of palette) {
      const command = BROGUE_COMMANDS.find((c) => c.id === id)!;
      expect('yubnhjkl'.split('').map((c) => c.charCodeAt(0))).not.toContain(command.keyCode);
    }
  });

  it('labels Continue and the palette button differently', () => {
    expect(BROGUE_COMMANDS.find((c) => c.id === 'acknowledge')?.shortLabel).toBe('Continue');
  });
});
