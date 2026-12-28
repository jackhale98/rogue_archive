import type { GameSheet, TextRun } from '@rogue-archive/game-api';
import { describe, expect, it } from 'vitest';
import { replyFor, sheetFor } from '../adapter/sheets.ts';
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
    expect(replyFor(sheet, { type: 'action', id: 'listing' })).toEqual({ listing: true });
    // On the shopping list: the item's capital letter.
    const listing = sheetFor(tracker, true, true)!;
    expect(listing).toMatchObject({ title: 'Put which item on your shopping list?', cancel: 'Back' });
    expect(replyFor(listing, { type: 'item', id: listing.items![1]!.id }, true)).toEqual({ keys: [66] });
    expect(replyFor(listing, { type: 'cancel' }, true)).toEqual({ listing: false });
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

  it('leaves item lists, with their tiles, to the game', () => {
    const inventory = { msg: 'menu', tag: 'inventory', title: { text: 'Gear' }, more: '', items: [] };
    expect(sheetFor(playing([inventory]), true)).toBeNull();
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
    // Its other pages stay as the game draws them.
    expect(sheetFor(playing([page('<yellow>Movement:<lightgrey>', 'help')]), true)).toBeNull();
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
