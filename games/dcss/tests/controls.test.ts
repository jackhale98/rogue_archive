import type { TouchAction, TouchControlLayout } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import { nextMode, parseKeyHelp } from '../adapter/keyhelp.ts';
import { controlsFor, latchedMove, quiverLabel, type ControlState } from '../adapter/input.ts';
import {
  GameTracker,
  InputMode,
  NO_MAP_CONTEXT,
  parseLines,
  underfootHere,
  type MapContext,
  type MenuInfo,
} from '../adapter/state.ts';

const apply = (tracker: GameTracker, messages: object[]) => {
  for (const message of parseLines([JSON.stringify({ msg: 'multi', msgs: messages })]))
    tracker.apply(message);
};

const base: ControlState = { hp: 20, hpMax: 20, run: false };
const menuInfo = (extra: Partial<MenuInfo>): MenuInfo => ({
  id: 1,
  tag: 'menu',
  flags: 0,
  title: '',
  items: [],
  more: '',
  keys: parseKeyHelp(extra.more),
  hovered: -1,
  always: false,
  insists: false,
  categories: false,
  ...extra,
});
const map = (extra: Partial<MapContext>): MapContext => ({ ...NO_MAP_CONTEXT, ...extra });
const actions = (layout: TouchControlLayout) => layout.actions as TouchAction[];
const commands = (layout: TouchControlLayout) => actions(layout).map((action) => action.command);
const find = (layout: TouchControlLayout, command: string) =>
  actions(layout).find((action) => action.command === command);

describe('DCSS map docks', () => {
  it('explores when nothing is in view, and offers Travel on the stairs button', () => {
    const layout = controlsFor('map', base);
    expect(commands(layout)).toEqual(['explore', 'travel', 'cast', 'inventory', 'look', 'shell:palette']);
    expect(find(layout, 'travel')?.label).toBe('Travel');
  });

  it('rests when badly hurt, but only with no monster in view', () => {
    expect(commands(controlsFor('map', { ...base, hp: 5 }))[0]).toBe('rest');
    const fighting = controlsFor('map', { ...base, hp: 5, map: map({ hostiles: 1, adjacent: 1 }) });
    expect(commands(fighting)).not.toContain('rest');
    // (DCSS refuses autofight at half health or less: the attack it allows.)
    expect(commands(fighting)[0]).toBe('primary-attack');
  });

  it('keeps a latched Run (or Attack) visible when wounded and in a fight', () => {
    const wounded = actions(controlsFor('map', { ...base, hp: 5, run: true }))[0];
    expect(wounded).toMatchObject({ command: 'run', active: true });
    const fight = actions(controlsFor('map', { ...base, attack: true, map: map({ hostiles: 2 }) }));
    expect(fight[0]).toMatchObject({ command: 'attack', active: true });
    expect(fight[1]!.command).toBe('autofight');
  });

  it('turns into a combat dock with monsters in view: no Explore, Fire shows the quiver', () => {
    const layout = controlsFor('map', {
      ...base,
      map: map({ hostiles: 2, adjacent: 0, maxThreat: 2 }),
      quiver: '<lightgrey>Throw: </lightgrey><white>3 darts</white>',
    });
    expect(commands(layout)).toEqual(['autofight', 'autofire', 'cast', 'quaff', 'look', 'shell:palette']);
    expect(find(layout, 'autofire')?.label).toBe('Throw: 3 darts');
    expect(find(layout, 'autofire')?.alternates).toEqual(
      expect.arrayContaining(['fire', 'quiver', 'quiver-next', 'quiver-previous']),
    );
    expect(JSON.stringify(layout.actions)).not.toContain('"explore"');
  });

  it('leads with a potion (or the stairs underfoot) against a nasty monster, or a tough one when hurt', () => {
    const fight = (extra: Partial<ControlState>, threat: number, underfoot: MapContext['underfoot'] = null) =>
      actions(
        controlsFor('map', { ...base, ...extra, map: map({ hostiles: 1, maxThreat: threat, underfoot }) }),
      );
    // Trivial to tough at full health: Fight leads.
    expect(fight({}, 2)[0]).toMatchObject({ command: 'autofight', emphasis: 'primary' });
    // Nasty: Quaff leads, Fight stays without the emphasis.
    const nasty = fight({}, 3);
    expect(nasty.map((action) => action.command)).toEqual([
      'quaff',
      'read',
      'autofight',
      'autofire',
      'cast',
      'look',
      'shell:palette',
    ]);
    expect(nasty[0]!.emphasis).toBe('primary');
    expect(nasty[2]!.emphasis).toBeUndefined();
    // Tough while badly hurt: the same.
    expect(fight({ hp: 5 }, 2)[0]!.command).toBe('quaff');
    // A weak one while badly hurt: the attack DCSS still allows. (It refuses
    // autofight and one-tap fire at half health or less.)
    const injured = fight({ hp: 5 }, 1);
    expect(injured[0]).toMatchObject({ command: 'primary-attack', label: 'Attack', emphasis: 'primary' });
    for (const threat of [0, 1, 2, 3]) {
      const ids = fight({ hp: 5 }, threat).map((action) => action.command);
      expect(ids).toEqual(expect.arrayContaining(['primary-attack', 'fire', 'read', 'quaff']));
      expect(ids).not.toContain('autofight');
      expect(ids).not.toContain('autofire');
    }
    // On stairs: taking them leads.
    expect(fight({}, 3, 'down')[0]).toMatchObject({ command: 'downstairs', emphasis: 'primary' });
    expect(fight({}, 3, 'up')[0]).toMatchObject({ command: 'upstairs', label: 'Up <', emphasis: 'primary' });
    expect(fight({}, 3, 'altar')[0]!.command).toBe('quaff');
    // In an ordinary fight they are there, without the emphasis.
    const easy = fight({}, 1, 'down');
    expect(easy[0]!.command).toBe('autofight');
    expect(easy.find((action) => action.command === 'downstairs')).toMatchObject({ label: 'Down >' });
    expect(easy.find((action) => action.command === 'downstairs')!.emphasis).toBeUndefined();
    // Hurt, with someone adjacent who would follow: drink or read first.
    const followed = actions(
      controlsFor('map', {
        ...base,
        hp: 5,
        map: map({ hostiles: 1, adjacent: 1, maxThreat: 3, underfoot: 'up' }),
      }),
    ).map((action) => action.command);
    expect(followed.slice(0, 3)).toEqual(['quaff', 'read', 'upstairs']);
    // A spellcaster's god, when it matters; never more than seven buttons.
    const priest = fight({ caster: true, here: { abilities: true } }, 3, 'up').map(
      (action) => action.command,
    );
    expect(priest).toContain('abilities');
    expect(priest.length).toBeLessThanOrEqual(7);
    // Only what is in the pack: no Quaff without a potion, no Read without a scroll.
    const pack = (potions: boolean, scrolls: boolean, wands: boolean, threat = 3) =>
      fight({ hp: 5, carried: { potions, scrolls, wands } }, threat).map((action) => action.command);
    expect(pack(false, true, false)[0]).toBe('read');
    expect(pack(false, true, false)).not.toContain('quaff');
    expect(pack(false, false, true)[0]).toBe('evoke');
    expect(pack(false, false, false)[0]).toBe('primary-attack');
    expect(pack(true, true, true).slice(0, 2)).toEqual(['quaff', 'read']);
    // On the run with the Orb the stairs lead whoever is there.
    expect(fight({ escape: true }, 0, 'up')[0]).toMatchObject({ command: 'upstairs', emphasis: 'primary' });
    expect(fight({ escape: true }, 0).map((action) => action.command)).toContain('read');
  });

  it('labels the stairs button from what is underfoot', () => {
    const label = (underfoot: MapContext['underfoot']) => {
      const action = actions(controlsFor('map', { ...base, map: map({ underfoot }) }))[1]!;
      return [action.command, action.label, action.emphasis ?? ''];
    };
    expect(label('down')).toEqual(['downstairs', 'Down >', 'primary']);
    expect(label('branch')).toEqual(['downstairs', 'Down >', 'primary']);
    expect(label('up')).toEqual(['upstairs', 'Up <', '']);
    expect(label('altar')).toEqual(['downstairs', 'Pray', 'primary']);
    expect(label('shop')).toEqual(['downstairs', 'Shop', 'primary']);
    expect(label('portal')).toEqual(['downstairs', 'Enter >', 'primary']);
    expect(label('exit')).toEqual(['upstairs', 'Exit <', '']);
    expect(label(null)).toEqual(['travel', 'Travel', '']);
  });

  it('puts the stairs first with the Orb or with Zot approaching', () => {
    const layout = controlsFor('map', { ...base, escape: true, map: map({ underfoot: 'up' }) });
    expect(actions(layout)[0]).toMatchObject({ command: 'upstairs', label: 'Up <', emphasis: 'primary' });
    expect(commands(layout)[1]).toBe('explore');
  });

  it('leads with abilities once the game said there are no spells', () => {
    expect(commands(controlsFor('map', { ...base, caster: null }))).toContain('cast');
    const layout = controlsFor('map', { ...base, caster: false });
    expect(commands(layout)[2]).toBe('abilities');
    expect(find(layout, 'abilities')?.alternates).toContain('cast');
  });
});

describe('DCSS prompt and menu docks', () => {
  it('splits aiming, looking and directions', () => {
    expect(commands(controlsFor('aim', base))).toEqual(['confirm', 'next-target', 'quiver-next', 'cancel']);
    expect(actions(controlsFor('aim', base))[0]!.label).toBe('Fire');
    expect(commands(controlsFor('look', base))).toEqual([
      'confirm',
      'next-target',
      'describe-target',
      'downstairs',
      'cancel',
    ]);
    expect(actions(controlsFor('look', base))[0]!.label).toBe('Select');
    const direction = controlsFor('direction', base);
    expect(commands(direction)).toEqual(['cancel']);
    expect(direction.directionPad).toBeDefined();
  });

  it('offers menu keys by tag', () => {
    const menu = (tag: string, flags = 0) =>
      commands(controlsFor('menu', { ...base, menu: menuInfo({ tag, flags }) }));
    expect(menu('travel')).toEqual([
      'downstairs',
      'upstairs',
      'travel-repeat',
      'travel-altars',
      'cancel',
      'shell:keyboard',
    ]);
    expect(menu('pickup')).toContain('select-all');
    // ("," marks nothing in DCSS's drop list: "*", which inverts, does.)
    expect(menu('inventory', 0x4)).not.toContain('select-all');
    expect(menu('inventory', 0x4)).toContain('key:*');
    // Read top to bottom: Page up above Page down, Close nearest the thumb.
    expect(menu('inventory')).toEqual(['shell:keyboard', 'confirm', 'page-up', 'page-down', 'cancel']);
    expect(controlsFor('menu', { ...base, menu: menuInfo({ tag: 'inventory' }) }).reading).toBe(true);
    // The pack's other categories, when there are any.
    const pack = menuInfo({ tag: 'inventory', categories: true });
    expect(commands(controlsFor('menu', { ...base, menu: pack, pages: 1 }))).not.toContain('category-next');
    expect(commands(controlsFor('menu', { ...base, menu: pack, pages: 3 }))).toContain('category-next');
    // Item menus: describe, and the modes their key help offers.
    const more =
      '<lightgrey>[<white>?<lightgrey>] describe selected\n[<white>!<lightgrey>] <white>equip<lightgrey>|wield|wear          [<white>tab<lightgrey>] <white>equip<lightgrey>|unequip  ';
    const item = actions(controlsFor('menu', { ...base, menu: menuInfo({ tag: 'use_item', more }) }));
    expect(item.map((action) => action.command)).toEqual([
      'confirm',
      'describe-selected',
      'menu-mode',
      'equip-toggle',
      'page-down',
      'cancel',
      'shell:keyboard',
    ]);
    expect(item.find((action) => action.command === 'menu-mode')?.label).toBe('→ Wield');
    expect(item.find((action) => action.command === 'equip-toggle')?.label).toBe('→ Unequip');
    const quaff = commands(
      controlsFor('menu', {
        ...base,
        menu: menuInfo({ tag: 'use_item', more: '[<white>?<lightgrey>] describe selected' }),
      }),
    );
    expect(quaff).not.toContain('menu-mode');
    expect(quaff).not.toContain('equip-toggle');
  });

  it('offers Always when the question has it', () => {
    expect(commands(controlsFor('yesno', base))).toEqual(['yes', 'no', 'cancel']);
    const always = controlsFor('yesno', { ...base, menu: menuInfo({ tag: 'prompt', always: true }) });
    expect(commands(always)).toEqual(['yes', 'no', 'always', 'cancel']);
  });

  it('answers the stat increase with Str, Int and Dex', () => {
    expect(commands(controlsFor('prompt', { ...base, statPrompt: true }))).toEqual([
      'stat-str',
      'stat-int',
      'stat-dex',
      'shell:keyboard',
    ]);
  });
});

describe('DCSS control helpers', () => {
  it('labels the quivered action', () => {
    expect(quiverLabel('<lightgrey>Fire: </lightgrey>a) +0 shortbow')).toBe('Fire: +0 shortbow');
    expect(quiverLabel('Cast: Magic Dart')).toBe('Cast: Magic Dart');
    expect(quiverLabel('Throw: 12 poisoned darts of the jackal')).toBe(
      'Throw: 12 poisoned darts of the jackal',
    );
    expect(quiverLabel('<darkgrey>Nothing quivered</darkgrey>')).toBeNull();
    expect(quiverLabel(undefined)).toBeNull();
  });

  it('turns a latched pad move into a run or an attack', () => {
    expect(latchedMove('move-w', 'run')).toEqual({ key: 'H', shift: true });
    expect(latchedMove('move-ne', 'attack')).toEqual({ key: 'u', code: 'KeyU', ctrl: true });
    expect(latchedMove('wait', 'attack')).toBeNull();
  });

  it('tells portal vault exits from portals', () => {
    const portal = map({ underfoot: 'portal' });
    expect(underfootHere(portal, 'Dungeon')).toBe('portal');
    expect(underfootHere(portal, 'a Sewer')).toBe('exit');
    expect(underfootHere(portal, 'an Ossuary')).toBe('exit');
    expect(underfootHere(portal, 'Zig')).toBe('exit');
    expect(underfootHere(portal, 'The Abyss')).toBe('portal');
    expect(underfootHere(map({ underfoot: 'down' }), 'a Sewer')).toBe('down');
  });
});

describe('DCSS item menu key help', () => {
  it('reads describe and the next modes from the key help, and follows mode switches', () => {
    const more =
      '<lightgrey>          [<white>?<lightgrey>] describe selected\n[<white>!<lightgrey>] <white>equip<lightgrey>|wield|wear          [<white>tab<lightgrey>] <white>equip<lightgrey>|unequip  ';
    const modes = (text: string) =>
      parseKeyHelp(text).map((hint) => [hint.key, nextMode(hint) ?? hint.label]);
    expect(modes(more)).toEqual([
      ['?', 'Describe selected'],
      ['!', 'wield'],
      ['tab', 'unequip'],
    ]);
    const unequip =
      '<lightgrey>          [<white>?<lightgrey>] describe selected\n[<white>!<lightgrey>] <white>unequip<lightgrey>|take off          [<white>tab<lightgrey>] equip|<white>unequip<lightgrey>  ';
    expect(modes(unequip)).toEqual([
      ['?', 'Describe selected'],
      ['!', 'take off'],
      ['tab', 'equip'],
    ]);
    expect(parseKeyHelp(undefined)).toEqual([]);

    const tracker = new GameTracker();
    apply(tracker, [{ msg: 'menu', tag: 'use_item', flags: 0, more, items: [] }]);
    expect(nextMode(tracker.menu!.keys[2]!)).toBe('unequip');
    apply(tracker, [{ msg: 'update_menu', more: unequip }]);
    expect(tracker.menu!.keys.map(nextMode)).toEqual([null, 'take off', 'equip']);
  });
});

describe('DCSS tracker: menus, prompts and status', () => {
  it('follows menu tags, flags, Always and replaced menus', () => {
    const tracker = new GameTracker();
    apply(tracker, [
      { msg: 'map' },
      { msg: 'input_mode', mode: InputMode.COMMAND },
      { msg: 'menu', tag: 'travel', flags: 2 },
    ]);
    expect(tracker.menu).toMatchObject({ tag: 'travel', flags: 2, always: false });
    apply(tracker, [{ msg: 'menu', tag: 'travel', replace: 1 }]);
    expect(tracker.menus).toEqual(['travel']);
    apply(tracker, [
      {
        msg: 'menu',
        tag: 'prompt',
        items: [
          { text: 'Yes', hotkeys: [89, 121] },
          { text: 'No', hotkeys: [78, 110] },
          { hotkeys: [65, 97] },
        ],
      },
    ]);
    expect(tracker.context()).toBe('yesno');
    expect(tracker.menu?.always).toBe(true);
    apply(tracker, [{ msg: 'close_menu' }, { msg: 'close_menu' }]);
    expect(tracker.context()).toBe('map');
  });

  it('recognises the stat increase prompt until it is answered', () => {
    const tracker = new GameTracker();
    apply(tracker, [
      { msg: 'map' },
      { msg: 'msgs', messages: [{ text: 'Increase (S)trength, (I)ntelligence, or (D)exterity? ' }] },
      { msg: 'input_mode', mode: InputMode.PROMPT },
    ]);
    expect(tracker.statPrompt).toBe(true);
    apply(tracker, [{ msg: 'msgs', messages: [{ text: 'Uppercase letters only, please.' }] }]);
    expect(tracker.statPrompt).toBe(true);
    apply(tracker, [
      { msg: 'input_mode', mode: InputMode.COMMAND },
      { msg: 'input_mode', mode: InputMode.PROMPT },
    ]);
    expect(tracker.statPrompt).toBe(false);
  });

  it('learns whether the character has spells', () => {
    const tracker = new GameTracker();
    expect(tracker.caster).toBeNull();
    apply(tracker, [{ msg: 'msgs', messages: [{ text: "You don't know any spells." }] }]);
    expect(tracker.caster).toBe(false);
    apply(tracker, [{ msg: 'menu', tag: 'spell' }]);
    expect(tracker.caster).toBe(true);
  });

  it('reads the Orb and Zot lights', () => {
    const tracker = new GameTracker();
    apply(tracker, [{ msg: 'player', status: [{ light: 'Zot (2000)', col: 15 }] }]);
    expect(tracker.zotLow).toBe(false);
    apply(tracker, [
      {
        msg: 'player',
        status: [
          { light: 'Zot (500)', col: 14 },
          { light: 'Orb', col: 5 },
        ],
      },
    ]);
    expect(tracker.zotLow).toBe(true);
    expect(tracker.orb).toBe(false);
    apply(tracker, [{ msg: 'player', status: [{ light: 'Orb', col: 13 }] }]);
    expect(tracker.orb).toBe(true);
  });
});

describe('the end of a game', () => {
  const base: ControlState = { hp: 10, hpMax: 10, run: false };
  it('confirms quitting with one button, and leads each end screen with Continue', () => {
    const quit = controlsFor('text', { ...base, confirmWord: 'quit' }).actions as TouchAction[];
    expect(quit.map((action) => [action.command, action.label])).toEqual([
      ['type:quit', 'Abandon character'],
      ['cancel', 'Cancel'],
    ]);
    const inventory = controlsFor('game-over', {
      ...base,
      menu: menuInfo({ tag: 'inventory' }),
    }).actions as TouchAction[];
    expect(inventory[0]).toMatchObject({ command: 'cancel', label: 'Continue', emphasis: 'primary' });
    expect(inventory.map((action) => action.command)).toEqual(['cancel', 'page-up', 'page-down']);
    const goodbye = controlsFor('game-over', base).actions as TouchAction[];
    expect(goodbye.map((action) => action.command)).toEqual(['cancel']);
  });
});
