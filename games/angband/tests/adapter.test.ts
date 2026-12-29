import { describe, expect, it } from 'vitest';
import type { Grid } from '@rogue-archive/term-view';
import type { GameInput, TouchAction } from '@rogue-archive/game-api';
import {
  ANGBAND_COMMANDS,
  ATTACK,
  CHOOSE,
  KC,
  MOD,
  PALETTE,
  SAVE_ROW,
  clickEvent,
  commandKeys,
  controlsFor,
  findCommand,
  keyEvent,
  keyToAngband,
  mapLead,
  promptKeys,
  spokenChoices,
  textToAngband,
  type DockState,
} from '../adapter/input.ts';
import {
  aimPrompt,
  detectContext,
  isDeathMenu,
  isStore,
  isTargeting,
  itemPrompt,
  mapOverlay,
  mapRect,
  parseState,
  playerCell,
  saveMenu,
  screenChoices,
  statusLine,
} from '../adapter/state.ts';
import type { Ask } from '../adapter/ask.ts';
// Event scripts of the conformance replays use the same encoding as the worker.
import { parseEvents } from './conformance/events.mjs';

const actions = (layout: { actions: (string | TouchAction)[] }): TouchAction[] =>
  layout.actions.map((action) => (typeof action === 'string' ? { command: action } : action));
const ids = (layout: { actions: (string | TouchAction)[] }) =>
  actions(layout).map((action) => action.command);

function grid(lines: string[], cursor?: Grid['cursor']): Grid {
  const cols = 80;
  const rows = 24;
  const cells = new Uint8Array(cols * rows * 2);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      cells[(y * cols + x) * 2] = (lines[y]?.[x] ?? ' ').charCodeAt(0);
      cells[(y * cols + x) * 2 + 1] = 1;
    }
  return { cols, rows, cells, cursor };
}

const raw = (fields: Partial<Record<number, number>>) => {
  const values = new Int32Array(53);
  values[10] = 13;
  values[11] = 1;
  values[13] = 1;
  values[29] = 1;
  for (const [i, v] of Object.entries(fields)) values[Number(i)] = v!;
  return values;
};
/** A Human Warrior in the town, as the conformance replay prints it (state 1 20 20 0 0 0 32 1 0 0 13 1 5 1 ...). */
const TOWN_STATE = { 0: 1, 1: 20, 2: 20, 6: 32, 7: 1, 12: 5, 15: 1, 16: 140, 18: 1, 20: 2, 31: 1 };
/** Waiting for a map command (ST_COMMAND). */
const inTown = parseState(raw({ ...TOWN_STATE, 32: 1 }));
/** Waiting for something else: a prompt, a menu, a page. */
const asking = parseState(raw(TOWN_STATE));
const notInGame = parseState(raw({ 31: 1 }));

const key = (k: string, extra: Partial<Extract<GameInput, { type: 'key' }>> = {}) =>
  ({
    type: 'key',
    key: k,
    code: extra.code ?? '',
    modifiers: { shift: false, ctrl: false, alt: false, meta: false, ...extra.modifiers },
  }) as Extract<GameInput, { type: 'key' }>;

// Screens as the game draws them (from the conformance harness's output).
const TOWN = [
  '',
  'Human                            ####     ########',
  'Rookie                          ##  ## ####  @   ###   ####',
  'Warrior                         #    ##: #         #   #  #    ###',
  ...Array(18).fill(''),
  'Town                  ########    #####       ######',
  '             Light 1  Fed 89 % Down staircase',
];
const withTop = (top: string, lines = TOWN) => [top, ...lines.slice(1)];

describe('state snapshot', () => {
  it('parses the fields in port/main-web.c order', () => {
    expect(inTown).toMatchObject({
      inGame: true,
      hp: 20,
      maxHp: 20,
      playerX: 32,
      playerY: 1,
      colMap: 13,
      rowMap: 1,
      waiting: true,
      gold: 140,
      underFeature: 'down',
      monstersInView: 2,
      mouseMovement: true,
      generated: true,
    });
  });

  it('carries what the situation calls for', () => {
    const fields = { 39: 1, 40: 3, 41: 2, 42: 1, 43: 2, 44: 4, 45: 1, 46: 1, 47: 1, 48: 2, 49: 1, 50: 1 };
    expect(parseState(raw({ ...TOWN_STATE, ...fields }))).toMatchObject({
      canStudy: true,
      potions: 3,
      scrolls: 2,
      food: 1,
      hunger: 2,
      throwing: 4,
      canSteal: true,
      trapsAdjacent: 1,
      chestsAdjacent: 1,
      diggableAdjacent: 2,
      autoexplore: true,
      autoMore: true,
    });
    expect(parseState(raw({ ...TOWN_STATE, 51: 3, 52: 6 }))).toMatchObject({
      devices: 3,
      blind: false,
      confused: true,
      poisoned: true,
    });
  });

  it('places the player and the map on screen', () => {
    expect(playerCell(inTown)).toEqual({ x: 45, y: 2 });
    expect(mapRect(grid(TOWN), inTown)).toEqual({ x: 13, y: 1, width: 67, height: 22 });
    expect(playerCell(notInGame)).toBeNull();
  });

  it("reads Angband's status line for the band", () => {
    expect(statusLine(grid(TOWN))).toBe('Light 1 · Fed 89 % Down staircase');
  });
});

describe('context detection', () => {
  it('the savefile menu, with its rows', () => {
    const screen = grid([
      'Select the save to use (movement keys and enter or mouse) or quit',
      '(escape or second mouse button).',
      '',
      'New game',
      'Use Tester: Tester the Human Warrior, level 1',
    ]);
    expect(detectContext(screen, notInGame)).toBe('select');
    expect(saveMenu(screen)).toEqual([
      { row: 3, name: null, label: 'New game' },
      { row: 4, name: 'Tester', label: 'Tester: Tester the Human Warrior, level 1' },
    ]);
  });

  it('character creation, with its lettered choices', () => {
    const screen = grid([
      '',
      '  Please select your character traits from the menus below:',
      ...Array(7).fill(''),
      '  a) Human         a) Warrior       Str:  +3  Dex:  +2',
      '  b) Half-Elf      b) Mage          Int:  -2  Con:  +2',
    ]);
    expect(detectContext(screen, notInGame)).toBe('birth');
    // Each letter once, in reading order (the first menu's).
    expect(screenChoices(screen)).toEqual([
      { key: 'a', label: 'Human' },
      { key: 'b', label: 'Half-Elf' },
    ]);
  });

  it('the name prompt is a text field', () => {
    const top = 'Enter a name for your character (* for a random name): ';
    expect(detectContext(grid([top], { x: 55, y: 0, visible: true }), notInGame)).toBe('text');
  });

  it('prompts on the top line', () => {
    const cases: [string, string][] = [
      ['Accept character history? [y/n]', 'yesno'],
      ['You have no more Flasks of oil. -more-', 'more'],
      ['Direction or <click> (Escape to cancel)?', 'direction'],
      [`Direction ('*' or <click> to target, "'" for closest, Escape to cancel)?`, 'aim'],
      ["Direction ('5' for target, '*' or <click> to re-target, Escape to cancel)?", 'aim'],
      ['Drop which item? (Inven: a-d, / for Equip, ESC)', 'item'],
      ['You see a squint-eyed rogue (unhurt, asleep), 4 S, 0 E.', 'targeting'],
      ['Buy a Ration of Food? [ESC, any other key to accept]', 'more'],
    ];
    for (const [top, context] of cases) expect(detectContext(grid(withTop(top)), asking), top).toBe(context);
  });

  it('pages waiting for any key, by their bottom line', () => {
    const scores = [
      ...Array(23).fill(''),
      '         [Press ESC to exit, any other key to page forward till done.]',
    ];
    expect(detectContext(grid(scores), notInGame)).toBe('more');
    const splash = [...Array(23).fill(''), '                          [Press any key to continue]'];
    expect(detectContext(grid(splash), notInGame)).toBe('more');
  });

  it('a list over the map is a menu; the map alone is the map', () => {
    const list = [
      'Select Item: (Inven: a-c, / for Equip, ESC)',
      'Human        a) 3 Rations of Food                 2.4 lb',
      'Rookie       b) a Potion of Berserk Strength      0.4 lb',
      ...TOWN.slice(3),
    ];
    const open = parseState(raw({ ...TOWN_STATE, 33: 1, 34: 13, 35: 1, 36: 67, 37: 3 }));
    expect(detectContext(grid(list), open)).toBe('item');
    expect(mapOverlay(grid(list), open)).toMatchObject({ x: 13, y: 1, height: 3 });
    expect(detectContext(grid(['', ...list.slice(1)]), open)).toBe('menu');
    expect(detectContext(grid(TOWN), inTown)).toBe('map');
    expect(mapOverlay(grid(TOWN), inTown)).toBeNull();
    expect(detectContext(grid(TOWN), { ...inTown, waiting: false })).toBe('busy');
  });

  it('goes by what the game says it asks', () => {
    const context = (ask: Partial<Ask> & Pick<Ask, 'kind'>, where = asking, top = '') =>
      detectContext(grid(withTop(top)), where, { id: 1, depth: 1, ...ask });
    expect(context({ kind: 'menu', scope: 'item' })).toBe('item');
    expect(context({ kind: 'menu', scope: 'death' }, notInGame)).toBe('death');
    expect(context({ kind: 'menu', scope: 'birth' }, notInGame)).toBe('birth');
    expect(context({ kind: 'menu', store: 'General Store', depth: 1 })).toBe('store');
    expect(context({ kind: 'text' })).toBe('read');
    expect(context({ kind: 'quantity' })).toBe('text');
    expect(context({ kind: 'check' })).toBe('yesno');
    expect(context({ kind: 'char' })).toBe('choice');
    expect(context({ kind: 'accept' })).toBe('accept');
    expect(context({ kind: 'direction' })).toBe('direction');
    expect(context({ kind: 'aim' })).toBe('aim');
    expect(context({ kind: 'look' })).toBe('targeting');
    expect(context({ kind: 'any' })).toBe('more');
    expect(context({ kind: 'key', prompt: 'Command: ' })).toBe('key');
    expect(
      context({ kind: 'key', prompt: 'Map sector [0,1], which is East of your sector.  Direction?' }),
    ).toBe('locate');
    // A message can stand over any question, and a map command is a map command.
    expect(context({ kind: 'menu', scope: 'item' }, asking, 'You have no room. -more-')).toBe('more');
    expect(context({ kind: 'menu', scope: 'item' }, inTown)).toBe('map');
  });

  it('a pack of monster letters is the map: the game says it waits for a command', () => {
    const swarm = [
      ...TOWN.slice(0, 5),
      '                          #.SSSSSS.....#',
      '                          #.SSS@SS..###',
      '                          #...SSS.....#',
    ];
    expect(detectContext(grid(swarm), inTown)).toBe('map');
    expect(detectContext(grid(swarm), asking)).toBe('menu');
  });

  it('a store', () => {
    const store = grid([
      '"Staying on a level too long can cause awake random monsters to spawn."',
      ' Bilbo the Friendly (Hobbit)                              General Store (5000)',
      '',
      ' Store Inventory                                          Weight      Price',
      ' a) a Mushroom of Stoneskin {unseen}                      0.1 lb         60',
      ' c) 40 Rations of Food                                    0.8 lb          3',
      ...Array(17).fill(''),
      " Press '?' for help.                                  Gold Remaining:       140",
    ]);
    expect(isStore(store)).toBe(true);
    expect(detectContext(store, asking)).toBe('store');
    expect(screenChoices(store)).toEqual([
      { key: 'a', label: 'a Mushroom of Stoneskin {unseen}' },
      { key: 'c', label: '40 Rations of Food' },
    ]);
  });

  it('prompt details', () => {
    expect(itemPrompt('Drop which item? (Inven: a-d, / for Equip, | for Quiver, - for floor, ESC)')).toEqual({
      list: 'Inven',
      equip: true,
      inven: false,
      quiver: true,
      floor: true,
    });
    expect(aimPrompt("Direction ('5' for target, '*' or <click> to re-target, Escape to cancel)?")).toEqual({
      targetSet: true,
    });
    expect(isTargeting('You are on a down staircase, 0 N, 0 E.')).toBe(true);
    expect(isTargeting('You see nothing there.')).toBe(false);
  });
});

describe('keys', () => {
  it("mirror upstream's SDL2 front end", () => {
    expect(keyToAngband(key('Enter'))).toEqual([KC.ENTER]);
    expect(keyToAngband(key('Escape'))).toEqual([KC.ESCAPE]);
    expect(keyToAngband(key('ArrowUp'))).toEqual([KC.ARROW_UP]);
    // Shift+arrow runs through pref.prf's {S}[Up] keymap.
    expect(
      keyToAngband(key('ArrowUp', { modifiers: { shift: true, ctrl: false, alt: false, meta: false } })),
    ).toEqual([keyEvent(KC.ARROW_UP, MOD.SHIFT)]);
    expect(keyToAngband(key('5', { code: 'Numpad5' }))).toEqual([keyEvent(53, MOD.KEYPAD)]);
    expect(
      keyToAngband(
        key('x', { code: 'KeyX', modifiers: { shift: false, ctrl: true, alt: false, meta: false } }),
      ),
    ).toEqual([24]);
    expect(keyToAngband(key('R'))).toEqual([82]);
    expect(keyToAngband(key('é'))).toEqual([0xe9]);
    expect(
      keyToAngband(key('a', { modifiers: { shift: false, ctrl: false, alt: false, meta: true } })),
    ).toBeNull();
    expect(textToAngband('Ab\n')).toEqual([65, 98, KC.ENTER]);
  });

  it('encode events as the conformance scripts do', () => {
    expect(parseEvents('{S+UP}{K+5}{M:46,13,65}')).toEqual([
      String(keyEvent(KC.ARROW_UP, MOD.SHIFT)),
      String(keyEvent(53, MOD.KEYPAD)),
      'm46.13.65',
    ]);
    // A click: -(1 + x + y * 256 + button * 65536), the button with Alt (4) << 4.
    expect(clickEvent(46, 13, 1, MOD.ALT)).toBe(-(1 + 46 + 13 * 256 + 65 * 65536));
  });

  it('commands use the keyset in use', () => {
    const fire = findCommand('fire-nearest')!;
    expect(commandKeys(fire, false)).toEqual(['h'.charCodeAt(0)]);
    expect(commandKeys(fire, true)).toEqual([KC.TAB]);
    expect(commandKeys(findCommand('inventory')!, true)).toEqual(['i'.charCodeAt(0)]);
    expect(new Set(ANGBAND_COMMANDS.map((command) => command.id)).size).toBe(ANGBAND_COMMANDS.length);
    for (const id of PALETTE) expect(findCommand(id), id).toBeDefined();
    expect(findCommand('look')!.shortcut).toBe('l');
    expect(findCommand('look')!.description).toBe('Roguelike keyset: x.');
    expect(findCommand('rest')!.shortcut).toBe('R');
  });
});

describe('docks', () => {
  const base: DockState = { hp: 20, maxHp: 20, run: false };

  it('lead with what is underfoot', () => {
    expect(mapLead({ ...base, underFeature: 'down' })?.command).toBe('downstairs');
    expect(mapLead({ ...base, underFeature: 'shop' })).toMatchObject({
      command: 'hold',
      label: 'Enter shop',
    });
    expect(mapLead({ ...base, underObjects: 2 })?.command).toBe('pickup');
    expect(mapLead(base)).toBeNull();
  });

  it('exploring, monsters in view, adjacent, low health', () => {
    expect(ids(controlsFor('map', base))).toEqual(['rest', 'inventory', 'look', 'shell:palette']);
    expect(ids(controlsFor('map', { ...base, doorsAdjacent: 1 }))[0]).toBe('open');
    const archer = controlsFor('map', { ...base, monstersInView: 1, canFire: true });
    expect(actions(archer)[0]).toMatchObject({ command: 'fire-nearest', emphasis: 'primary' });
    // Throw is offered, but doesn't lead: there may be nothing worth throwing (and in town, nobody to throw at).
    const onlookers = actions(controlsFor('map', { ...base, monstersInView: 1 }));
    expect(onlookers[0]).toMatchObject({ command: 'throw' });
    expect(onlookers[0]!.emphasis).toBeUndefined();
    const melee = controlsFor('map', { ...base, monstersInView: 1, monstersAdjacent: 1, attackDir: 6 });
    expect(actions(melee)[0]).toMatchObject({ command: `${ATTACK}6`, label: 'Attack', emphasis: 'primary' });
    const caster = controlsFor('map', { ...base, caster: true });
    expect(ids(caster)).toContain('cast');
    const hurt = controlsFor('map', { ...base, hp: 5, monstersInView: 1 });
    expect(actions(hurt)[0]).toMatchObject({ command: 'quaff', emphasis: 'primary' });
    const running = controlsFor('map', { ...base, run: true });
    expect(actions(running)[0]).toMatchObject({ command: 'run', active: true });
  });

  it('offers what the place and the character call for, and nothing that would do nothing', () => {
    const exploring = (extra: Partial<DockState>) => ids(controlsFor('map', { ...base, ...extra }));
    expect(exploring({ hunger: 1, food: 2 })[0]).toBe('eat');
    expect(exploring({ hunger: 1, food: 0 })).not.toContain('eat');
    expect(exploring({ canStudy: true })[0]).toBe('study');
    expect(exploring({ trapsAdjacent: 1 })[0]).toBe('disarm');
    expect(exploring({ diggableAdjacent: 1 })[0]).toBe('tunnel');
    expect(actions(controlsFor('map', { ...base, chestsAdjacent: 1 }))[0]).toMatchObject({
      command: 'open',
      label: 'Open chest',
    });
    // Two at most, the most pressing first.
    expect(
      exploring({ hunger: 2, food: 1, canStudy: true, trapsAdjacent: 1, doorsAdjacent: 1 }).slice(0, 3),
    ).toEqual(['eat', 'study', 'rest']);
    // Blind, confused or in the dark: no casting.
    expect(exploring({ caster: true, canCast: false })).not.toContain('cast');
    const near = { monstersInView: 1, monstersAdjacent: 1, attackDir: 4 };
    expect(exploring({ ...near, canSteal: true })[1]).toBe('steal');
    // Nothing made for throwing: no Throw; with something, it leads.
    expect(exploring({ monstersInView: 1, throwing: 0 })).toEqual(['look', 'inventory', 'shell:palette']);
    expect(actions(controlsFor('map', { ...base, monstersInView: 1, throwing: 2 }))[0]).toMatchObject({
      command: 'throw',
      emphasis: 'primary',
    });
    // Badly hurt with nothing to drink or read: neither button.
    expect(exploring({ ...near, hp: 3, potions: 0, scrolls: 0 })).toEqual([
      `${ATTACK}4`,
      'inventory',
      'shell:palette',
    ]);
  });

  it('keeps wands, staffs, rods and activations at hand while there is one that works', () => {
    const at = (extra: Partial<DockState>) => ids(controlsFor('map', { ...base, ...extra }));
    const near = { monstersInView: 1, monstersAdjacent: 1, attackDir: 4 };
    for (const situation of [{}, { monstersInView: 1 }, near, { ...near, hp: 3 }]) {
      expect(at({ ...situation, devices: 2 })).toContain('use');
      expect(at({ ...situation, devices: 0 })).not.toContain('use');
    }
    // In good health, detecting (a spell, a device) comes before resting; hurt or drained, after.
    const mage = { caster: true, devices: 1, sp: 30, maxSp: 30 };
    expect(at(mage).slice(0, 3)).toEqual(['cast', 'use', 'rest']);
    expect(at({ ...mage, sp: 12 }).slice(0, 3)).toEqual(['rest', 'cast', 'use']);
  });

  it('blind or confused, leads with a potion', () => {
    const at = (extra: Partial<DockState>) => actions(controlsFor('map', { ...base, potions: 1, ...extra }));
    for (const ailment of [{ blind: true }, { confused: true }]) {
      expect(at({ ...ailment, monstersInView: 1 })[0]).toMatchObject({
        command: 'quaff',
        emphasis: 'primary',
      });
      expect(at(ailment)[0]!.command).toBe('quaff');
    }
    expect(at({}).map((action) => action.command)).not.toContain('quaff');
  });

  it('leaves what lies on the floor until the fight is over', () => {
    const near = { monstersInView: 1, monstersAdjacent: 1, attackDir: 4, underObjects: 1 };
    expect(ids(controlsFor('map', { ...base, ...near }))).not.toContain('pickup');
    expect(ids(controlsFor('map', { ...base, underObjects: 1 }))[0]).toBe('pickup');
    // An archer shoots first; the stairs still lead.
    const archer = { ...base, monstersInView: 1, canFire: true, underObjects: 1 };
    expect(ids(controlsFor('map', archer))[0]).toBe('fire-nearest');
    expect(ids(controlsFor('map', { ...base, ...near, underFeature: 'down' }))[0]).toBe('downstairs');
  });

  it('turns the pages that have keys of their own for it', () => {
    const page = controlsFor('menu', {
      ...base,
      bottom: '[Arrow keys, p/PgUp for previous page, n/PgDn for next page, ? for help, ESCAPE to exit.]',
    });
    expect(ids(page)).toEqual(['cancel', 'choose:p', 'choose:n', 'choose:?']);
  });

  it("offers Angband's own exploring only to those who turned it on", () => {
    expect(ids(controlsFor('map', base))).not.toContain('explore');
    const on = actions(controlsFor('map', { ...base, autoexplore: true }));
    expect(on.slice(0, 2)).toMatchObject([
      { command: 'explore', emphasis: 'primary' },
      { command: 'downstairs', label: 'To stairs >' },
    ]);
    // Wounded, resting comes first; standing on the stairs, they lead already.
    expect(ids(controlsFor('map', { ...base, autoexplore: true, hp: 15, underFeature: 'down' }))).toEqual(
      expect.arrayContaining(['downstairs', 'explore', 'rest']),
    );
    const stairs = ids(controlsFor('map', { ...base, autoexplore: true, underFeature: 'down' }));
    expect(stairs.filter((id) => id === 'downstairs')).toHaveLength(1);
  });

  it('says the answers of a question in words', () => {
    expect(spokenChoices('Dump as (H)TML or (F)orum text?', 'hf').map(({ label }) => label)).toEqual([
      'HTML',
      'Forum text',
    ]);
    expect(
      spokenChoices('Change back and Read a scroll (y/n) or (r)eturn to normal?', 'ynr').map(
        ({ label }) => label,
      ),
    ).toEqual(['Yes', 'No', 'Return to normal']);
    const layout = controlsFor('choice', { ...base, prompt: 'Swap? (y/n) or (r)eturn?', options: 'ynr' });
    expect(ids(layout)).toEqual([`${CHOOSE}y`, `${CHOOSE}n`, `${CHOOSE}r`, 'cancel']);
  });

  it('names what a yes would do, and gives pages a way out', () => {
    expect(
      actions(controlsFor('accept', { ...base, prompt: 'Buy a Ration of Food? [ESC, any other key]' }))[0],
    ).toMatchObject({ command: 'yes', label: 'Buy' });
    expect(ids(controlsFor('read', base))[0]).toBe('cancel');
    expect(ids(controlsFor('key', base))).toEqual(['shell:keyboard', 'cancel']);
    const symbols = [
      ['k', 'kobold'],
      ['C', 'dog'],
    ] as const;
    const banish = { ...base, symbols, prompt: 'Choose a monster race (by symbol) to banish: ' };
    expect(actions(controlsFor('key', banish)).map(({ command, label }) => [command, label])).toEqual([
      [`${CHOOSE}k`, 'k kobold'],
      [`${CHOOSE}C`, 'C dog'],
      ['shell:keyboard', 'Other'],
      ['cancel', 'Cancel'],
    ]);
    expect(ids(controlsFor('key', { ...base, symbols, prompt: 'Command: ' }))).toEqual([
      'shell:keyboard',
      'cancel',
    ]);
    expect(controlsFor('locate', base).directionPad).toBeDefined();
    expect(ids(controlsFor('text', { ...base, quantity: true }))).toContain('all');
  });

  it('look mode goes on, travels and finds the stairs; aiming takes the target', () => {
    expect(ids(controlsFor('targeting', base))).toEqual([
      'next-target',
      'select-target',
      'recall',
      'go-there',
      'look-down',
      'cancel',
    ]);
    expect(actions(controlsFor('targeting', { ...base, aiming: true }))[0]).toMatchObject({
      command: 'select-target',
      emphasis: 'primary',
    });
  });

  it('prompts', () => {
    const saves = controlsFor('select', base, [], null, [
      { row: 3, label: 'New game' },
      { row: 4, label: 'Tester: Tester the Human Warrior, level 1' },
    ]);
    expect(actions(saves).map((action) => [action.command, action.label])).toEqual([
      [`${SAVE_ROW}3`, 'New character'],
      [`${SAVE_ROW}4`, 'Continue Tester: Tester the Human Warrior, level 1'],
    ]);
    const item = controlsFor('item', base, [{ key: 'a', label: '3 Rations of Food' }], {
      equip: true,
      inven: false,
      quiver: false,
      floor: true,
    });
    expect(ids(item)).toEqual([`${CHOOSE}a`, 'show-equip', 'floor-item', 'cancel']);
    // A longer list is tapped in its sheet: no button per item.
    const four = ['a', 'b', 'c', 'd'].map((key) => ({ key, label: `item ${key}` }));
    expect(ids(controlsFor('item', base, four, null))).toEqual(['cancel']);
    // A page's own keys, from its prompt.
    expect(promptKeys("['c' to change name, 'f' to file, 'h' to change mode, or ESC]")).toEqual([
      { key: 'c', label: 'Change name' },
      { key: 'f', label: 'File' },
      { key: 'h', label: 'Change mode' },
    ]);
    const sheet = controlsFor('menu', {
      ...base,
      prompt: "['c' to change name, 'f' to file, 'h' to change mode, or ESC]",
    });
    expect(
      actions(sheet)
        .slice(0, 3)
        .map((action) => action.label),
    ).toEqual(['Change name', 'File', 'Change mode']);
    expect(ids(controlsFor('aim', { ...base, prompt: "Direction ('*' or <click> to target" }))).toEqual([
      'aim-closest',
      'choose-target',
      'cancel',
    ]);
    expect(ids(controlsFor('aim', { ...base, prompt: "Direction ('5' for target, ..." }))[1]).toBe(
      'aim-target',
    );
    expect(controlsFor('direction', base).directionPad?.center).toBeNull();
    expect(ids(controlsFor('more', { ...base, bottom: '[Press ESC to exit, any other key ...]' }))[0]).toBe(
      'cancel',
    );
    // Read top to bottom, Buy nearest the thumb.
    expect(controlsFor('store', base).reading).toBe(true);
    expect(ids(controlsFor('store', base))).toEqual(['store-examine', 'inventory', 'cancel', 'sell', 'buy']);
    expect(ids(controlsFor('text', base))[0]).toBe('shell:keyboard');
  });
});

describe('the start and end of a game by touch', () => {
  const base: DockState = { hp: 0, maxHp: 0, run: false };
  // ui-death.c: the tombstone and death_actions, after retiring.
  const DEATH = grid([
    '                                       ___________',
    '                                      |\\           i) Information',
    '                                      | \\          m) Messages',
    '                                      |  \\    ~~   f) File dump',
    '                                      |   \\   ~~~  v) View scores',
    '                                      H    \\       x) Examine items',
    '                                      |\\    \\      h) History',
    '                      the             | \\   |      s) Spoilers',
    '                    Rookie            |     |      n) New Game',
    '                                      H     |      q) Quit',
  ]);

  it('reads the death menu and leads it with a new game', () => {
    expect(isDeathMenu(DEATH)).toBe(true);
    expect(detectContext(DEATH, notInGame)).toBe('death');
    const layout = actions(controlsFor('death', base, screenChoices(DEATH)));
    expect(layout.at(-1)).toMatchObject({ command: `${CHOOSE}n`, label: 'New game', emphasis: 'primary' });
    expect(layout.map((action) => action.label)).toEqual([
      'Scores',
      'Information',
      'Messages',
      'Examine items',
      'History',
      'File dump',
      'Quit',
      'New game',
    ]);
  });

  it("answers the '@' verification of retiring with a button", () => {
    const top = "Please verify RETIRING THIS CHARACTER by typing the '@' sign: ";
    const screen = grid([top], { x: top.length, y: 0, visible: true });
    expect(detectContext(screen, asking)).toBe('verify');
    expect(ids(controlsFor('verify', base))).toEqual([`${CHOOSE}@`, 'cancel']);
  });

  it('goes through the monsters of an identified symbol with buttons', () => {
    const question = 't - Townsfolk.                          Recall details? (y/k/n): ';
    const first = grid([question], { x: question.length, y: 0, visible: true });
    expect(detectContext(first, asking)).toBe('recall?');
    expect(ids(controlsFor('recall?', base))).toEqual([`${CHOOSE}y`, `${CHOOSE}k`, 'cancel']);
    const shown = grid(["The Scruffy little dog ('C') [(r)ecall, ESC]"]);
    expect(detectContext(shown, asking)).toBe('recall');
    expect(ids(controlsFor('recall', base))).toEqual([`${CHOOSE}r`, `${CHOOSE} `, `${CHOOSE}-`, 'cancel']);
    // Its details are a text of the game's own.
    expect(detectContext(shown, asking, { kind: 'text', id: 4, depth: 1 })).toBe('read');
  });

  it('offers a random name, and names the last step of creation for what its keys do', () => {
    const name = ids(
      controlsFor('text', { ...base, prompt: 'Enter a name for your character (* for a random name): ' }),
    );
    expect(name).toEqual(['confirm', 'random', 'shell:keyboard', 'cancel']);
    const last = actions(
      controlsFor('more', {
        ...base,
        bottom: "      ['ESC' to step back, 'S' to start over, or any other key to continue]",
      }),
    );
    expect(last.map((action) => action.label)).toEqual(['Start playing', 'Back', 'Start over']);
  });

  it('takes the scores page for a page left with Escape, wherever its prompt is', () => {
    const scores = grid([
      '                              Angband Hall of Fame',
      '      [Press ESC to exit, up for prior page, any other key for next page.]',
    ]);
    expect(detectContext(scores, notInGame)).toBe('more');
  });

  it("says what a dead character's savefile does on the savefile menu", () => {
    const saves = [
      { row: 3, label: 'New game' },
      { row: 4, label: 'Gwedel: Gwedel, dead (Retiring)' },
    ];
    const layout = actions(controlsFor('select', base, [], null, saves));
    expect(layout.map((action) => action.label)).toEqual(['New character', 'New from Gwedel (dead)']);
    expect(layout[0]!.emphasis).toBe('primary');
  });
});
