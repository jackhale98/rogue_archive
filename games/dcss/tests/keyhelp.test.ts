import { describe, expect, it } from 'vitest';
import {
  hintLabel,
  isNavigation,
  keyFor,
  nextMode,
  parseActions,
  parseKeyHelp,
  parseTextKeys,
  parseTitle,
} from '../adapter/keyhelp.ts';

const pairs = (hints: { key: string; label: string }[]) => hints.map((hint) => [hint.key, hint.label]);

describe("DCSS's own key help as buttons", () => {
  it('reads the keys and words of a menu, and which of them only move about', () => {
    // The spell list (spl-cast.cc list_spells), as the game sends it.
    const spells = parseKeyHelp(
      '<lightgrey>Select a spell to cast<lightgrey>   [<white>?<lightgrey>] help    [<white>!<lightgrey>]/[<white>I<lightgrey>] toggle spell headers    [<white>Esc<lightgrey>] exit',
    );
    expect(pairs(spells)).toEqual([
      ['?', 'Help'],
      ['!', 'Toggle spell headers'],
      ['Esc', 'Exit'],
    ]);
    // Every menu's standard help (menu.cc).
    const standard = parseKeyHelp(
      '[<white>Up<lightgrey>|<white>Down<lightgrey>] select  [<white>PgDn<lightgrey>|<white>><lightgrey>] page down  [<white>PgUp<lightgrey>|<white><<<lightgrey>] page up  [<white>Esc<lightgrey>] exit',
    );
    expect(standard.every(isNavigation)).toBe(true);
    expect(spells.map(isNavigation)).toEqual([false, false, true]);
  });

  it("reads a shop's help: the mode that is on, and no button for the range of its letters", () => {
    // shopping.cc ShopMenu::update_help.
    const shop = parseKeyHelp(
      '<yellow>You have 300 gold pieces.</yellow>\n' +
        '[<w>Esc</w>] exit          [<w>!</w>] <w>buy</w>|examine items     [<w>a-j</w>] mark item for purchase\n' +
        '[<w>/</w>] sort (type)     [<w>Enter</w>] buy marked items    [<w>A-J</w>] put item on shopping list',
    );
    const mode = shop.find((hint) => hint.key === '!')!;
    expect(mode).toMatchObject({ modes: ['buy', 'examine items'], current: 0 });
    expect(nextMode(mode)).toBe('examine items');
    expect(hintLabel(mode)).toBe('→ Examine items');
    expect(pairs(shop.filter((hint) => !hint.modes))).toEqual([
      ['Esc', 'Exit'],
      ['/', 'Sort (type)'],
      ['Enter', 'Buy marked items'],
    ]);
  });

  it('says what a named switch goes to', () => {
    const [focus] = parseKeyHelp('[<w>!</w>] focus mode: <w>off</w>|on');
    expect(focus).toMatchObject({ key: '!', label: 'Focus mode', modes: ['off', 'on'], current: 0 });
    expect(hintLabel(focus!)).toBe('Focus mode: on');
  });

  it("takes keys out of a menu's title", () => {
    expect(parseTitle('<white>Quiver which action? ([-] to clear)')).toEqual({
      title: 'Quiver which action?',
      keys: [{ key: '-', label: 'Clear' }],
    });
    expect(parseTitle('<white>Gear: 1/52 gear slots    (Left/Right/Tab to switch category)').title).toBe(
      'Gear: 1/52 gear slots',
    );
  });

  it("reads the search results' title (stash.cc calc_title)", () => {
    expect(
      parseTitle(
        '<white>3 matches<lightgrey>: <white>travel<lightgrey> [toggle: <white>!<lightgrey>], by <white>dist<lightgrey> [<white>/<lightgrey>], <white>hide<lightgrey> useless & duplicates [<white>=<lightgrey>]',
      ),
    ).toEqual({
      title: '3 matches',
      keys: [
        { key: '!', label: '→ View' },
        { key: '/', label: 'Sort' },
        { key: '=', label: 'Show all' },
      ],
    });
    expect(parseTitle('2 matches: only useless items found; press = to show.      ')).toEqual({
      title: 'Only useless items found',
      keys: [{ key: '=', label: 'Show all' }],
    });
  });

  it('reads what can be done with an item or a place', () => {
    expect(pairs(parseActions('(t)ake off, (d)rop, (=)adjust, or (i)nscribe.'))).toEqual([
      ['t', 'Take off'],
      ['d', 'Drop'],
      ['=', 'Adjust'],
      ['i', 'Inscribe'],
    ]);
    expect(pairs(parseActions('(w)ield, qui(v)er, (d)rop'))).toEqual([
      ['w', 'Wield'],
      ['v', 'Quiver'],
      ['d', 'Drop'],
    ]);
  });

  it("reads the overview's keys", () => {
    expect(
      parseTextKeys(
        '<green>Branches:<lightgrey> (press <white>G<lightgrey> to reach them and <white>?/b<lightgrey> for more information)\n' +
          '<green>Annotations:</green> (press <white>!</white> to add a new annotation)',
      ),
    ).toEqual([
      { key: 'G', label: 'Go to branches' },
      { key: '!', label: 'Add a new annotation' },
    ]);
  });

  it("names DCSS's keys as the browser does", () => {
    expect(keyFor('Esc')).toEqual({ key: 'Escape' });
    expect(keyFor('tab')).toEqual({ key: 'Tab' });
    expect(keyFor('Ctrl-F')).toMatchObject({ ctrl: true });
    expect(keyFor('=')).toEqual({ key: '=' });
  });
});
