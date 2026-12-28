import type { GameSheet, TextRun } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import { PALETTE } from '../adapter/messages.ts';
import { replyFor, sheetFor, type SheetNotes } from '../adapter/sheets.ts';
import {
  GameTracker,
  InputMode,
  parseLines,
  type EngineState,
  type SkillMenuState,
  type SkillRow,
} from '../adapter/state.ts';

const COMMAND: EngineState = { command: true };
const WAITING: EngineState = { command: false };

/** A game on its map, waiting for a command, after which `messages` arrive. */
function playing(messages: object[], state: EngineState = WAITING): GameTracker {
  const tracker = new GameTracker();
  const apply = (list: object[]) => {
    for (const message of parseLines([JSON.stringify({ msg: 'multi', msgs: list })])) tracker.apply(message);
  };
  apply([{ msg: 'map' }, { msg: 'input_mode', mode: InputMode.COMMAND }]);
  tracker.engineWaits(COMMAND);
  tracker.sent();
  apply(messages);
  tracker.engineWaits(state);
  return tracker;
}
const says = (...texts: string[]) => ({ msg: 'msgs', messages: texts.map((text) => ({ text })) });
const plain = (text: string | readonly TextRun[]) =>
  typeof text === 'string' ? text : text.map((run) => run.text).join('');
const rows = (sheet: GameSheet) =>
  sheet.items!.map(
    (item) => `${item.key} ${plain(item.label)}${item.detail ? ` | ${plain(item.detail)}` : ''}`,
  );
const buttons = (sheet: GameSheet) => (sheet.actions ?? []).map((action) => action.label);

describe('DCSS lists as dialogs', () => {
  const spells = {
    msg: 'menu',
    tag: 'spell',
    flags: 264786,
    title: {
      text: '<lightgrey> <white>Your spells (cast)                  Type                      Failure  Level  ',
    },
    more: '<lightgrey>Select a spell to cast<lightgrey>   [<white>?<lightgrey>] help    [<white>!<lightgrey>]/[<white>I<lightgrey>] toggle spell headers    [<white>Esc<lightgrey>] exit',
    items: [
      {
        text: ' a + <darkgrey>Magic Dart                      Conjuration               <lightgrey>1%</lightgrey>       1      </darkgrey>',
        q: 1,
        colour: 8,
        hotkeys: [97],
        level: 2,
      },
    ],
  };

  it('spells: the columns named, the keys as buttons, a row sends its letter', () => {
    const sheet = sheetFor(playing([spells]), true)!;
    expect(sheet).toMatchObject({ title: 'Your spells (cast)', select: 'one', cancel: 'Close' });
    expect(rows(sheet)).toEqual(['a Magic Dart | Conjuration · Failure 1% · Level 1']);
    expect(buttons(sheet)).toEqual(['Help', 'Show power and range']);
    expect(replyFor(sheet, { type: 'item', id: sheet.items![0]!.id })).toEqual({ keys: [97] });
    expect(replyFor(sheet, { type: 'action', id: sheet.actions![1]!.id })).toEqual({ keys: [33] });
    expect(replyFor(sheet, { type: 'cancel' })).toEqual({ keys: [27] });
  });

  it('spells to learn: a long school keeps its column', () => {
    // spl-book.cc SpellLibraryMenu, as the game sends it.
    const learn = {
      msg: 'menu',
      tag: 'spell',
      flags: 787266,
      title: {
        text: '<lightgrey> <white>Spells (Memorise)                   Type                      Failure  Level<lightgrey>',
      },
      more: '<lightgreen>5 spell levels left<lightgrey>    \n[<white>Tab<lightgrey>] <white>Memorise<lightgrey>|Describe|Hide|Show   [<white>Ctrl-F<lightgrey>] search   [<white>?<lightgrey>] help       [<white>Esc<lightgrey>] exit',
      items: [
        {
          text: " c - <darkgrey>Iskenderun's Mystic Blast       Conjuration/Translocation </darkgrey><magenta>45%      </magenta>4",
          colour: 8,
          hotkeys: [99],
          level: 2,
        },
      ],
    };
    const sheet = sheetFor(playing([learn]), true)!;
    expect(sheet).toMatchObject({ title: 'Spells (Memorise)', text: ['5 spell levels left'] });
    expect(rows(sheet)).toEqual([
      "c Iskenderun's Mystic Blast | Conjuration/Translocation · Failure 45% · Level 4",
    ]);
    expect(buttons(sheet)).toEqual(['→ Describe', 'Search', 'Help']);
  });

  it('only on phones, or when the player wants them', () => {
    expect(sheetFor(playing([spells]), false)).toBeNull();
  });

  it('a shop: prices as notes, the gold left, the shopping list by its own button', () => {
    // shopping.cc ShopMenu (update_help, ShopEntry::get_text).
    const tracker = playing([
      {
        msg: 'menu',
        tag: 'shop',
        flags: 4,
        title: { text: "<white>Welcome to Ugg's Armour Shoppe! What would you like to do?" },
        more:
          '<yellow>You have 300 gold pieces.</yellow>\n' +
          '[<w>Esc</w>] exit          [<w>!</w>] <w>buy</w>|examine items     [<w>a-b</w>] mark item for purchase\n' +
          '[<w>/</w>] sort (type)     [<w>Enter</w>] buy marked items    [<w>A-B</w>] put item on shopping list',
        items: [
          {
            text: ' <white>a + </white><lightgrey> 120 gold   a +1 leather armour</lightgrey>',
            level: 2,
            hotkeys: [97],
          },
          {
            text: ' <white>b $ </white><lightgrey>  45 gold   a pair of boots</lightgrey>',
            level: 2,
            hotkeys: [98],
          },
        ],
      },
    ]);
    const sheet = sheetFor(tracker, true)!;
    expect(sheet).toMatchObject({ select: 'many', cancel: 'Leave the shop' });
    expect(sheet.text).toEqual(['You have 300 gold pieces.']);
    expect(rows(sheet)).toEqual([
      'a a +1 leather armour | 120 gold',
      'b a pair of boots | 45 gold · on your shopping list',
    ]);
    expect(sheet.items!.map((item) => item.selected)).toEqual([true, false]);
    expect(buttons(sheet)).toEqual(['→ Examine items', 'Sort (type)', 'Shopping list…', 'Buy marked items']);
    expect(replyFor(sheet, { type: 'action', id: 'listing' })).toEqual({ mode: 'listing' });
    // On the shopping list: the item's capital letter.
    const shopping: SheetNotes = { mode: 'listing', counts: {} };
    const listing = sheetFor(tracker, true, shopping)!;
    expect(listing).toMatchObject({ title: 'Put which item on your shopping list?', cancel: 'Back' });
    expect(replyFor(listing, { type: 'item', id: listing.items![1]!.id }, shopping)).toEqual({ keys: [66] });
    expect(replyFor(listing, { type: 'cancel' }, shopping)).toEqual({ mode: null });
  });

  it('travel: the branches, the nearest stairs and where the player last went', () => {
    // travel.cc TravelPromptMenu.
    const travel = (title: string) => ({
      msg: 'menu',
      tag: 'travel',
      flags: 1310786,
      title: { text: `<white>${title}` },
      more: '[<white>Up<lightgrey>|<white>Down<lightgrey>] select  [<white>Esc<lightgrey>] exit',
      items: [{ text: ' D - Dungeon', q: 1, hotkeys: [68, 100], level: 2 }],
    });
    const first = sheetFor(playing([travel('Where to? (? - help) ')]), true)!;
    expect(first).toMatchObject({ title: 'Where to?', select: 'one', cancel: 'Close' });
    expect(rows(first)).toEqual(['D Dungeon']);
    expect(buttons(first)).toEqual(['Down the nearest stairs', 'Up the nearest stairs', 'Altars', 'Help']);
    const again = sheetFor(
      playing([travel('Where to? (* - list waypoints, Tab/Enter - D:3, ? - help) ')]),
      true,
    )!;
    expect(buttons(again).slice(0, 2)).toEqual(['Waypoints', 'Again: D:3']);
    expect(replyFor(again, { type: 'action', id: again.actions![1]!.id })).toEqual({ keys: [9] });
    const altars = sheetFor(playing([travel('Where to? (_ - list branches, ? - help) ')]), true)!;
    expect(buttons(altars)).toEqual(['Branches', 'Down the nearest stairs', 'Up the nearest stairs', 'Help']);
  });

  it("abilities: the menu's own sections, and describing one instead of using it", () => {
    // ability.cc choose_ability_menu.
    const abilities = (title: string) => ({
      msg: 'menu',
      tag: 'ability',
      flags: 4,
      title: { text: `<white>${title}` },
      more: '[<w>?</w>] toggle between ability selection and description.',
      items: [
        { text: '    Invocations - ', level: 1 },
        {
          text: ' a - Berserk                       Piety-                     10%',
          hotkeys: [97],
          level: 2,
        },
      ],
    });
    const using = sheetFor(
      playing([abilities('Ability - do what?                 Cost                        Failure')]),
      true,
    )!;
    expect(using.title).toBe('Ability - do what?');
    expect(using.items).toMatchObject([
      { key: 'a', label: 'Berserk', detail: 'Cost Piety- · Failure 10%', group: 'Invocations' },
    ]);
    expect(buttons(using)).toEqual(['Describe…']);
    const describing = sheetFor(
      playing([abilities('Ability - describe what?           Cost                        Failure')]),
      true,
    )!;
    expect(buttons(describing)).toEqual(['Back to using']);
  });

  it('what a search found: where it is, under the headings of the game', () => {
    const found = {
      msg: 'menu',
      tag: 'stash',
      flags: 4,
      title: {
        text: '<white>2 matches<lightgrey>: <w>travel</w> [toggle: <w>!</w>], by <w>dist</w> [<w>/</w>], <w>hide</w> useless & duplicates [<w>=</w>]',
      },
      more: '',
      items: [
        { text: 'Results at your position', level: 1 },
        { text: ' a - [right here] a staircase leading out of the dungeon', hotkeys: [97], level: 2 },
        { text: 'Results elsewhere', level: 1 },
        { text: ' b - [D:2] a transporter', hotkeys: [98], level: 2 },
      ],
    };
    const sheet = sheetFor(playing([found]), true)!;
    expect(sheet.title).toBe('2 matches');
    expect(sheet.items).toMatchObject([
      { label: '[right here] a staircase leading out of the dungeon', group: 'Results at your position' },
      { label: '[D:2] a transporter', group: 'Results elsewhere' },
    ]);
    expect(buttons(sheet)).toEqual(['→ View', 'Sort', 'Show all']);
  });

  // As the game sends them (a Minotaur Brigand's drop list, and what lay on the floor).
  const darts = (mark: string) => ({
    text: ` d ${mark} 9 poisoned darts (quivered)`,
    q: 9,
    colour: 10,
    hotkeys: [100, 40],
    level: 2,
  });
  const drop = (mark: string, chosen = '') => ({
    msg: 'menu',
    tag: 'inventory',
    flags: 2360140,
    title: {
      text: `<white>Drop what? (Left/Right/Tab to switch category) 5/52 gear slots (_ for help)${chosen && ' 1 item'}`,
    },
    more: `<lightgrey>[<white>Up<lightgrey>|<white>Down<lightgrey>] select  [<white>Esc<lightgrey>] exit\n<lightgrey>Letters toggle    [<white>.<lightgrey>|<white>Space<lightgrey>] toggle selected    ${chosen && '[<white>Enter<lightgrey>] accept (1 chosen)'}<lightgrey>  <lightgrey>[<white>XXX<lightgrey>]<lightgrey>`,
    items: [
      { text: 'Hand Weapons   (select all with <w>)</w><blue>)', colour: 1, level: 1 },
      { text: ' a - a +2 dagger (weapon)', q: 1, colour: 10, hotkeys: [97, 41], level: 2 },
      { text: 'Missiles       (select all with <w>(</w><blue>)', colour: 1, level: 1 },
      darts(mark),
    ],
  });

  it('dropping: what is marked, how many of a stack, and the way to other categories', () => {
    const tracker = playing([drop('-')]);
    // (Only one kind of thing in the pack: no other category to turn to.)
    tracker.engineWaits({ command: false, pages: 1 });
    expect(buttons(sheetFor(tracker, true)!)).toEqual(['Describe…', 'All', 'Drop']);
    tracker.engineWaits({ command: false, pages: 2 });
    const sheet = sheetFor(tracker, true)!;
    expect(sheet).toMatchObject({ title: 'Drop what?', select: 'many', cancel: 'Cancel' });
    expect(sheet.text).toEqual(['5/52 gear slots']);
    expect(sheet.items).toMatchObject([
      { key: 'a', group: 'Hand Weapons', selected: false },
      { key: 'd', group: 'Missiles', selected: false, max: 9, count: 0 },
    ]);
    expect(sheet.items![0]!.max).toBeUndefined();
    expect(sheet.actions!.map((action) => [action.label, action.key, action.disabled])).toEqual([
      ['◀ Category', '←', undefined],
      ['Category ▶', '→', undefined],
      ['Describe…', undefined, undefined],
      ['All', '*', undefined],
      ['Drop', 'Enter', 'Nothing chosen yet'],
    ]);
    const stack = sheet.items![1]!.id;
    // A tap marks the whole stack; a count is typed before its letter.
    expect(replyFor(sheet, { type: 'item', id: stack })).toEqual({ keys: [100] });
    expect(replyFor(sheet, { type: 'item', id: stack, count: 9 })).toMatchObject({ keys: [100] });
    const three = replyFor(sheet, { type: 'item', id: stack, count: 3 })!;
    expect(three).toEqual({ keys: [51, 100], counts: { [stack]: 3 } });
    // The game then says "some" (#): how many is remembered.
    const notes: SheetNotes = { mode: null, counts: { [stack]: 3 } };
    const some = sheetFor(playing([drop('#', '1')]), true, notes)!;
    expect(some.items![1]).toMatchObject({ selected: true, count: 3, max: 9 });
    expect(some.actions!.slice(-2)).toMatchObject([
      { label: 'None', key: '-' },
      { label: 'Drop (1)', primary: true },
    ]);
    // Marks on another page of the pack count too.
    expect(sheetFor(playing([drop('-', '1')]), true)!.actions!.at(-1)).toMatchObject({
      label: 'Drop (1)',
    });
    expect(sheetFor(playing([drop('-', '1')]), true)!.actions!.at(-1)!.disabled).toBeUndefined();
    // Another number: the mark off first. None: only that.
    expect(replyFor(some, { type: 'item', id: stack, count: 5 }, notes)).toMatchObject({
      keys: [100, 53, 100],
    });
    expect(replyFor(some, { type: 'item', id: stack, count: 0 }, notes)).toEqual({ keys: [100] });
  });

  it('describing an item before choosing: the cursor on its line, then the examine key', () => {
    const tracker = playing([drop('-')]);
    const sheet = sheetFor(tracker, true)!;
    expect(replyFor(sheet, { type: 'action', id: 'describing' })).toEqual({ mode: 'describing' });
    const notes: SheetNotes = { mode: 'describing', counts: {} };
    const which = sheetFor(tracker, true, notes)!;
    expect(which).toMatchObject({ title: 'Describe which one?', select: 'one', cancel: 'Back' });
    expect(replyFor(which, { type: 'item', id: which.items![1]!.id }, notes)).toEqual({
      cursor: 3,
      keys: [39],
    });
    expect(replyFor(which, { type: 'cancel' }, notes)).toEqual({ mode: null });
  });

  it('recognised items: what is marked takes effect at once; the rest are only to read', () => {
    const known = (flags: number, title: string, items: object[]) => ({
      msg: 'menu',
      tag: 'inventory',
      flags,
      title: { text: `<white>${title}                    (_ for help)` },
      more: `[<white>.<lightgrey>|<white>Space<lightgrey>] toggle selected  [<white>-<lightgrey>] unrecognised<lightgrey>    <lightgrey>[<white>XXX<lightgrey>]`,
      items: [{ text: 'Magical Staves (select all with |)', colour: 1, level: 1 }, ...items],
    });
    const wands = { text: ' d + unknown wands', q: 1, hotkeys: [100, 47], level: 2 };
    const sheet = sheetFor(
      playing([known(279300, 'Recognised items. (Select to toggle autopickup)', [wands])]),
      true,
    )!;
    expect(sheet).toMatchObject({
      title: 'Recognised items',
      text: ['Select to toggle autopickup'],
      select: 'many',
      cancel: 'Close',
      items: [{ key: 'd', group: 'Magical Staves', selected: true }],
    });
    expect(buttons(sheet)).toEqual(['Unrecognised']);
    const air = { text: '     staff of air', hotkeys: [32, 124], level: 2 };
    const other = sheetFor(playing([known(16897, 'Items not yet recognised:', [air, air])]), true)!;
    expect(other).toMatchObject({ title: 'Items not yet recognised', select: 'none', cancel: 'Close' });
    expect(other.items!.map((item) => [item.id, item.key])).toEqual([
      ['H1', undefined],
      ['H2', undefined],
    ]);
  });

  it('what is in view: a tap travels or examines, as the title says', () => {
    const sheet = sheetFor(
      playing([
        {
          msg: 'menu',
          tag: 'pickup',
          flags: 262738,
          title: {
            text: '<white>Visible Features<lightgrey> (select to target/travel, [<white>!<lightgrey>] to examine)<lightgrey>',
          },
          more: '',
          items: [{ text: ' a - (<white><<<lightgrey>) a staircase', hotkeys: [97], level: 2 }],
        },
      ]),
      true,
    )!;
    expect(sheet).toMatchObject({
      title: 'Visible Features',
      text: ['Tap to target/travel'],
      select: 'one',
      cancel: 'Close',
    });
    expect(buttons(sheet)).toEqual(['→ Examine']);
  });

  it('equipping: the modes of the menu; a line without a letter is taken with the cursor', () => {
    const equip = {
      msg: 'menu',
      tag: 'use_item',
      flags: 270914,
      title: { text: '<white>Equip or unequip which item?' },
      more: '[<white>?<lightgrey>] describe selected\n[<white>!<lightgrey>] <white>equip<lightgrey>|wield|wear       [<white>tab<lightgrey>] <white>equip<lightgrey>|unequip  ',
      items: [
        { text: ' - - Unarmed', hotkeys: [45], level: 2 },
        { text: ' b - a +0 robe (worn)', q: 1, colour: 10, hotkeys: [98, 91], level: 2 },
        { text: '     a +0 cloak', q: 1, level: 2 },
      ],
    };
    const sheet = sheetFor(playing([equip]), true)!;
    expect(sheet).toMatchObject({ title: 'Equip or unequip which item?', select: 'one' });
    expect(buttons(sheet)).toEqual(['→ Wield', '→ Unequip', 'Describe…']);
    expect(replyFor(sheet, { type: 'item', id: sheet.items![0]!.id })).toEqual({ keys: [45] });
    expect(replyFor(sheet, { type: 'item', id: sheet.items![2]!.id })).toEqual({ cursor: 2, keys: [13] });
  });
});

describe('DCSS text pages as dialogs', () => {
  const page = (text: string, tag = '') => ({
    msg: 'ui-push',
    type: 'formatted-scroller',
    tag,
    text,
    generation_id: 5,
  });

  it('the overview: its columns flow, its keys are buttons', () => {
    const sheet = sheetFor(
      playing([
        page(
          '<lightgrey>                    <white>Dungeon Overview and Level Annotations<lightgrey>\n\n' +
            '<green>Branches:<lightgrey> (press <white>G<lightgrey> to reach them and <white>?/b<lightgrey> for more information)\n' +
            '<yellow>Dungeon<lightgrey> <darkgrey>(1/15)<lightgrey>            \n\n' +
            '<green>Altars:<lightgrey> (press <white>_<lightgrey> to reach them and <white>?/g<lightgrey> for information about gods)\n' +
            '<darkgrey>Ashenzari<lightgrey>          <darkgrey>Gozag ($14)<lightgrey>\n<darkgrey>Fedhas<lightgrey>             ',
        ),
      ]),
      true,
    )!;
    expect(sheet.title).toBe('Dungeon Overview and Level Annotations');
    expect(sheet.text!.map(plain)).toEqual([
      'Branches:',
      'Dungeon (1/15)',
      'Altars:',
      'Ashenzari · Gozag ($14) · Fedhas',
    ]);
    expect(buttons(sheet)).toEqual(['Go to branches', 'Go to altars']);
  });

  it('the first page of the help: a list of its pages', () => {
    const sheet = sheetFor(
      playing([
        page(
          '<yellow>Dungeon Crawl Help<lightgrey>                       <yellow>Manual Contents<lightgrey>\n' +
            '                                         \n' +
            'Press one of the following keys to       <white>*<lightgrey>       Table of contents\n' +
            'obtain more information on a certain     <white>A<lightgrey>.      Overview\n' +
            '<white>?<lightgrey>: List of commands                      <white>C<lightgrey>.      Attributes and Stats\n' +
            '<white>Home<lightgrey>: This screen                        <white>N<lightgrey>.      Philosophy',
          'help',
        ),
      ]),
      true,
    )!;
    expect(rows(sheet)).toEqual([
      '? List of commands',
      '* Table of contents',
      'A Overview',
      'C Attributes and Stats',
      'N Philosophy',
    ]);
  });

  // As DCSS sends them: two halves side by side, 80 columns wide.
  const COMMANDS = [
    '<yellow>Movement:<lightgrey>                                <yellow>Game Saving and Quitting:<lightgrey>',
    'To move in a direction or to attack,     <white>S<lightgrey>      : Save game and exit',
    'use the numpad (try Numlock off and      <white>Ctrl-S<lightgrey> : Save and exit without query',
    'on) or vi keys:                          <white>Ctrl-Q<lightgrey> : Abandon the current character',
    '                 7 8 9      y k u                 and quit the game',
    '                                         ',
    '<yellow>Rest:<lightgrey>                                    <yellow>Player Character Information:<lightgrey>',
    '<white>.<lightgrey> : wait a turn (also <white>s<lightgrey>, <white>Del<lightgrey>)            <white>@<lightgrey> : display character status',
  ].join('\n');

  it('the commands: their two halves one under the other, in the colours of the game', () => {
    const sheet = sheetFor(playing([page(COMMANDS, 'help')]), true)!;
    expect(sheet).toMatchObject({ title: 'List of commands', preformatted: true, cancel: 'Close' });
    expect(sheet.text!.map((line) => plain(line).trimEnd())).toEqual([
      'Movement:',
      'To move in a direction or to attack,',
      'use the numpad (try Numlock off and',
      'on) or vi keys:',
      '                 7 8 9      y k u',
      '',
      'Rest:',
      '. : wait a turn (also s, Del)',
      '',
      'Game Saving and Quitting:',
      'S      : Save game and exit',
      'Ctrl-S : Save and exit without query',
      'Ctrl-Q : Abandon the current character',
      '         and quit the game',
      '',
      'Player Character Information:',
      '@ : display character status',
    ]);
    expect(sheet.text![0]).toEqual([{ text: 'Movement:', color: PALETTE[14] }, { text: expect.any(String) }]);
    // Home: back to the list of pages. Help about one screen has no other pages.
    expect(buttons(sheet)).toEqual(['Contents']);
    expect(replyFor(sheet, { type: 'action', id: sheet.actions![0]!.id })).toEqual({ keys: [-249] });
    const aside = sheetFor(playing([{ ...page(COMMANDS, 'help'), easy_exit: true }]), true)!;
    expect(aside.title).toBe('Help');
    expect(aside.actions).toEqual([]);
  });

  it('the manual: the section the game went to, and the next one', () => {
    const rule = '-'.repeat(72);
    const manual = [
      '                       DUNGEON CRAWL Stone Soup',
      '                            - the manual -',
      '',
      rule,
      'A.                                OVERVIEW',
      rule,
      '',
      'Crawl is a fun game.',
      '',
      rule,
      'B.                            STARTING SCREEN',
      rule,
      '',
      'If you start Crawl without giving a name.',
    ].join('\n');
    const all = page(manual, 'help');
    const whole = sheetFor(playing([all]), true)!;
    expect(whole.title).toBe('Manual');
    expect(whole.text).toHaveLength(14);
    // (The game's own scrolling says which: to the rule over the heading.)
    const first = sheetFor(playing([all, { msg: 'ui-state', from_webtiles: false, scroll: 3 }]), true)!;
    expect(first).toMatchObject({ title: 'A. Overview', text: ['Crawl is a fun game.'] });
    expect(buttons(first)).toEqual(['Next section', 'Contents']);
    expect(replyFor(first, { type: 'action', id: first.actions![0]!.id })).toEqual({ keys: [66] });
    const last = sheetFor(playing([all, { msg: 'ui-state', from_webtiles: false, scroll: 9 }]), true)!;
    expect(last).toMatchObject({
      title: 'B. Starting screen',
      text: ['If you start Crawl without giving a name.'],
    });
    expect(buttons(last)).toEqual(['Contents']);
    // Another page, another dialog: it starts at its top.
    expect(new Set([whole.id, first.id, last.id]).size).toBe(3);
  });

  it('the aptitudes: each number with the name of its skill', () => {
    const sheet = sheetFor(
      playing([
        page(
          [
            'TABLES OF APTITUDES',
            '',
            ' --  no aptitude (cannot learn this skill at all)',
            '',
            'The abbreviations used for the skills are:',
            '',
            'General skills, Experience   Melee and Ranged Combat     Spellcasting and Magic',
            '--------------------------   -----------------------     ----------------------',
            'Arm - Armour                 Fgt - Fighting              Spc - Spellcasting',
            'HP  - hit points             UC  - Unarmed Combat',
            '',
            '                 Arm      HP',
            '-'.repeat(70),
            'Draconian         --    +10%',
            '         Black    -1    +10%',
            '-'.repeat(70),
            '',
            '                 Fgt     UC',
            '-'.repeat(70),
            'Deep Elf          -2      0',
          ].join('\n'),
          'help',
        ),
      ]),
      true,
    )!;
    expect(sheet.title).toBe('Table of aptitudes');
    expect(sheet.text).toEqual([' --  no aptitude (cannot learn this skill at all)']);
    expect(sheet.items!.map((item) => [item.group, item.label, item.detail])).toEqual([
      ['General skills, Experience', 'Draconian', 'Armour -- · hit points +10%'],
      ['General skills, Experience', 'Black Draconian', 'Armour -1 · hit points +10%'],
      ['Melee and Ranged Combat', 'Deep Elf', 'Fighting -2 · Unarmed Combat 0'],
    ]);
  });

  const CHARACTER = [
    '<yellow>Thumbs the Shield-Bearer (Gnoll Fighter)               Turns: 0, Time: 00:00:17<lightgrey>',
    '<brown>Health:<lightgrey> 20/20      <brown>AC:<lightgrey>  7    <brown>Str:<lightgrey> 15    <brown>XL:<lightgrey>     1   <brown>Next:<lightgrey> 0%',
    'Magic:  1/1        EV:  7    Int:  7    God:    Okawaru',
    'Gold:   0          SH:  4    Dex: 11    Spells: 0/0 levels left',
    '',
    'rFire   . . .  (100%)   <white>a<lightgrey> - <green>+0 rapier<lightgrey>',
    'rCold   . . .  (100%)   <darkgrey>(no helmet)<lightgrey>',
    'MPRegen 0.07/turn',
    '',
    'A: fangs 1, treasure sense, distributed training',
  ].join('\n');

  it('the character overview: its numbers, then what is worn, a tap describes it', () => {
    const sheet = sheetFor(playing([page(CHARACTER, 'resists')]), true)!;
    expect(sheet).toMatchObject({
      title: 'Thumbs the Shield-Bearer (Gnoll Fighter)',
      subtitle: 'Turns: 0, Time: 00:00:17',
      select: 'one',
    });
    expect(sheet.text!.map((line) => plain(line).trimEnd())).toEqual([
      'Health: 20/20      AC:  7    Str: 15',
      'Magic:  1/1        EV:  7    Int:  7',
      'Gold:   0          SH:  4    Dex: 11',
      '',
      'XL:     1   Next: 0%',
      'God:    Okawaru',
      'Spells: 0/0 levels left',
      '',
      'rFire   . . .  (100%)',
      'rCold   . . .  (100%)',
      'MPRegen 0.07/turn',
      '',
      'A: fangs 1, treasure sense, distributed training',
    ]);
    expect(sheet.items!.map((item) => [item.key, plain(item.label)])).toEqual([
      ['a', '+0 rapier'],
      [undefined, '(no helmet)'],
    ]);
    expect(sheet.items![1]!.disabled).toBe('');
    expect(replyFor(sheet, { type: 'item', id: sheet.items![0]!.id })).toEqual({ keys: [97] });
  });

  it('the character file: the same parts one under the other; messages and notes stay with the client', () => {
    const file = ` Dungeon Crawl Stone Soup version 0.35.0 (webtiles) character file.\n\n${CHARACTER.replace('\n', '\n\n')}`;
    const sheet = sheetFor(playing([page(file, 'dump')]), true)!;
    expect(sheet.title).toBe('Character file');
    const lines = sheet.text!.map((line) => plain(line).trimEnd());
    expect(lines).toContain('a - +0 rapier');
    expect(lines).toContain('XL:     1   Next: 0%');
    expect(sheetFor(playing([page(' Welcome, Thumbs the Gnoll Fighter.')]), true)).toBeNull();
    expect(sheetFor(playing([page('Turn   | Place    | Note', 'notes')]), true)).toBeNull();
  });
});

describe('DCSS questions and typed answers as dialogs', () => {
  it('yes or no: a small menu of the game', () => {
    const question = {
      msg: 'menu',
      tag: 'prompt',
      title: { text: '<white>Save game and exit? ' },
      more: '',
      items: [
        { text: ' Y - Yes', hotkeys: [89, 121], level: 2 },
        { text: ' N - No', hotkeys: [78, 110], level: 2 },
      ],
    };
    const sheet = sheetFor(playing([question]), true)!;
    expect(sheet).toMatchObject({ title: 'Save game and exit?', cancel: 'Cancel', size: 'question' });
    expect(buttons(sheet)).toEqual(['Yes', 'No']);
    // "[Y]es or [N]o only, please.": it refused Escape, so there is no way out to offer.
    const insists = { ...question, more: '[<w>Y</w>]es or [<w>N</w>]o only, please.' };
    expect(sheetFor(playing([insists]), true)!.cancel).toBeNull();
  });

  it('a one-key prompt: a line for each key it names; no way out once it refused Escape', () => {
    const offer = [
      { msg: 'input_mode', mode: InputMode.NORMAL },
      says('  [a] - 300 gold - might', '  [b] - 270 gold - heal wounds', 'Purchase which effect?'),
    ];
    const tracker = playing(offer);
    const sheet = sheetFor(tracker, true)!;
    expect(sheet).toMatchObject({ title: 'Purchase which effect?', cancel: 'Cancel' });
    expect(rows(sheet)).toEqual(['a 300 gold - might', 'b 270 gold - heal wounds']);
    tracker.sent(true);
    for (const message of offer.slice(1)) tracker.apply(message as { msg: string });
    tracker.engineWaits(WAITING);
    expect(sheetFor(tracker, true)!.cancel).toBeNull();
  });

  it('confirming a cast stays on the map, with its own buttons', () => {
    const tracker = playing([
      { msg: 'input_mode', mode: InputMode.PROMPT },
      says(
        'Casting: Magic Dart (safe; 1% risk of failure)',
        'Confirm with . or Enter, or press ? or * to list all spells.',
      ),
    ]);
    expect(tracker.context()).toBe('prompt');
    expect(tracker.casting).toBe('Magic Dart');
    expect(sheetFor(tracker, true)).toBeNull();
  });

  it('typed answers: a field with its question, and what else the prompt takes', () => {
    const search = sheetFor(
      playing([
        says('Search for what [Enter for "potion", or ? for help]?'),
        { msg: 'init_input', type: 'messages', tag: 'stash_search', maxlen: 399 },
      ]),
      true,
    )!;
    expect(search).toMatchObject({ title: 'Find items and places', input: { submit: 'Find' } });
    expect(buttons(search)).toEqual(['Again: potion', 'What is nearby', 'Search help']);
    expect(replyFor(search, { type: 'text', text: 'altar' })).toEqual({ line: 'altar' });
    // A lookup says what can be typed, then asks.
    const lookup = sheetFor(
      playing([
        {
          msg: 'ui-push',
          type: 'msgwin-get-line',
          prompt:
            'Describe a monster; partial names and regexps are fine. Enter a single letter\nto list monsters displayed by that symbol.\nDescribe what? ',
        },
      ]),
      true,
    )!;
    expect(lookup.title).toBe('Describe what?');
    expect(lookup.text).toEqual([
      'Describe a monster; partial names and regexps are fine. Enter a single letter to list monsters displayed by that symbol.',
    ]);
  });

  it('a word to confirm with is one button, marked as drastic', () => {
    const quit = sheetFor(
      playing([
        says('Are you sure you want to abandon this character and quit the game? (Confirm with "quit".) '),
        { msg: 'init_input', type: 'messages' },
      ]),
      true,
    )!;
    expect(quit.title).toBe('Are you sure you want to abandon this character and quit the game?');
    expect(quit.actions).toMatchObject([{ label: 'Abandon this character', destructive: true }]);
    expect(replyFor(quit, { type: 'action', id: quit.actions![0]!.id })).toEqual({ line: 'quit' });
  });
});

describe("DCSS's skill menu, which its web client draws nothing of", () => {
  const row = (extra: Partial<SkillRow>): SkillRow => ({
    name: 'Fighting',
    key: 97,
    level: '2.4',
    value: '8%',
    aptitude: '-2',
    train: 1,
    trainable: true,
    mastered: false,
    change: 0,
    ...extra,
  });
  const menu = (extra: Partial<SkillMenuState>): SkillMenuState => ({
    title: 'Skills',
    help: 'The percentage of incoming experience used to train each skill is in <brown>brown</brown>.\nThe species aptitude is in <white>white</white>.',
    column: 'Train',
    experience: false,
    describing: false,
    targeting: false,
    describe: '[<yellow>?</yellow>] Describe a skill',
    target: '[<yellow>=</yellow>] set a skill target',
    clear: '',
    training: true,
    switches: [
      { id: 'mode', key: 47, choices: ['auto', 'manual'], current: 'auto' },
      { id: 'show', key: 42, choices: ['useful', 'all'], current: 'useful' },
      { id: 'view', key: 33, choices: ['training', 'cost'], current: 'training' },
    ],
    skills: [row({}), row({ name: 'Dodging', key: 98, train: 0, value: '', aptitude: '+2' })],
    ...extra,
  });
  const open = (state: SkillMenuState) =>
    playing([{ msg: 'menu', tag: 'skills', title: { text: '' }, more: '', items: [] }], {
      command: false,
      skills: state,
    });

  it('is a dialog whatever the player chose, as the game shows nothing at all', () => {
    const sheet = sheetFor(open(menu({})), false)!;
    expect(sheet).toMatchObject({ title: 'Skills', select: 'many', cancel: 'Close' });
    expect(rows(sheet)).toEqual([
      'a Fighting | Level 2.4 · Trained · 8% of experience · Aptitude -2',
      'b Dodging | Level 2.4 · Not trained · Aptitude +2',
    ]);
    expect(sheet.items!.map((item) => item.selected)).toEqual([true, false]);
    // (What the colours of the terminal's columns mean says nothing here.)
    expect(sheet.text).toBeUndefined();
    expect(buttons(sheet)).toEqual(['Manual', 'All skills', 'Show cost', 'Describe…', 'Set target…']);
    expect(replyFor(sheet, { type: 'item', id: sheet.items![1]!.id })).toEqual({ keys: [98] });
  });

  it('says why DCSS will not let the player leave without a skill to train', () => {
    const sheet = sheetFor(
      open(
        menu({
          training: false,
          help: '<lightred>You need to enable at least one skill.</lightred>',
          skills: [row({ train: 0 })],
        }),
      ),
      true,
    )!;
    expect(sheet.cancel).toBeNull();
    expect(sheet.text!.map(plain)).toEqual([
      'Choose at least one skill to train before you leave this screen.',
      'You need to enable at least one skill.',
    ]);
    expect(replyFor(sheet, { type: 'cancel' })).toBeNull();
  });

  it('a gnoll, who trains everything alike, gets a list to read', () => {
    const sheet = sheetFor(
      open(menu({ skills: [row({ key: 0 }), row({ key: 0, name: 'Dodging' })] })),
      true,
    )!;
    expect(sheet).toMatchObject({ select: 'none', cancel: 'Close' });
    expect(sheet.items!.some((item) => item.disabled)).toBe(false);
    expect(sheet.text).toEqual(['This character trains all its skills alike.']);
  });

  it('says beside a skill why it cannot be chosen', () => {
    const skills = [
      row({}),
      row({ key: 0, name: 'Dodging', mastered: true }),
      row({ key: 0, trainable: false }),
    ];
    const sheet = sheetFor(open(menu({ skills })), true)!;
    expect(sheet.items!.map((item) => item.disabled)).toEqual([
      undefined,
      'Mastered',
      'Cannot be trained now',
    ]);
  });

  it('choosing a skill to describe or aim for goes back, not out', () => {
    const sheet = sheetFor(
      open(menu({ targeting: true, clear: '[<yellow>-</yellow>] clear all targets' })),
      true,
    )!;
    expect(sheet).toMatchObject({ title: 'Set a target for which skill?', select: 'one', cancel: 'Back' });
    expect(buttons(sheet)).toContain('Clear all targets');
  });
});
