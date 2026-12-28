// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The keys DCSS's own screens say they take, as buttons.
 *
 * Every DCSS menu sends its key help (its "more" line: menu.cc get_keyhelp and
 * each menu's own), written the same way everywhere: "[?] describe selected",
 * "[Enter] buy marked items", "[!] equip|wield|wear" with the current mode in
 * white. Item and place descriptions list theirs as "(w)ield, (d)rop, or
 * (=)adjust." (describe.cc _actions_desc). Reading those gives every menu its
 * buttons, late-game ones included, without a list of menus here.
 */
import { formattedToRuns, plainText, PALETTE } from './messages.ts';

export interface KeyHint {
  /** The first key the help names for it, as DCSS writes it ("!", "Tab", "Ctrl-F"). */
  key: string;
  label: string;
  /** The modes the key goes through, when it lists them, and which one is on (-1: not said). */
  modes?: string[];
  current?: number;
}

const WHITE = PALETTE[15];

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "[a-j] choose item": the items' own letters, not a button. */
const RANGE = /^[a-zA-Z0-9]-[a-zA-Z0-9]$/;

/** One key of "J/Enter", "PgDn|>", "*\/%" or a lone "/" or "|". */
function firstKey(keys: string): string {
  return keys.length < 2 ? keys : (keys.split(/[|/]/).find(Boolean) ?? keys);
}

/** The buttons a key help line offers, in its order. */
export function parseKeyHelp(more: unknown): KeyHint[] {
  if (typeof more !== 'string') return [];
  // The plain text, and which of its characters are white (the mode that is on).
  let text = '';
  const white: boolean[] = [];
  for (const run of formattedToRuns(more)) {
    text += run.text;
    for (let i = 0; i < run.text.length; i++) white.push(run.color === WHITE);
  }
  const hints: KeyHint[] = [];
  const pattern = /\[([^\]\s]{1,14})\]((?:\/\[[^\]\s]{1,14}\])*):?[ ]+([^\n[]*?)(?=\s{2,}|\s*\[|\s*\n|\s*$)/g;
  for (const match of text.matchAll(pattern)) {
    const [whole, keys, , label] = match as unknown as [string, string, string, string];
    if (!label.trim() || RANGE.test(keys)) continue;
    const key = firstKey(keys);
    const from = match.index + whole.length - label.length;
    // "focus mode: off|on": what the modes are of.
    const named = /^([^:|]+): (.*)$/.exec(label);
    const list = named ? named[2]! : label;
    if (!list.includes('|')) {
      hints.push({ key, label: capitalise(label.trim()) });
      continue;
    }
    let at = from + label.length - list.length;
    let current = -1;
    const modes = list.split('|').map((mode, i) => {
      const start = at + (mode.length - mode.trimStart().length);
      if (white[start]) current = i;
      at += mode.length + 1;
      return mode.trim();
    });
    hints.push({ key, label: capitalise(named ? named[1]! : ''), modes, current });
  }
  return hints;
}

/** The mode a key switches to next: the one after the current one ("describe"). */
export function nextMode(hint: KeyHint): string | null {
  if (!hint.modes || hint.modes.length < 2 || (hint.current ?? -1) < 0) return null;
  return hint.modes[(hint.current! + 1) % hint.modes.length]!;
}

export const DESCRIBE_OR_USE = 'Describe or use';

/** What a button for the key says: "→ Wield", "Focus mode: on", "All spells". */
export function hintLabel(hint: KeyHint): string {
  const next = nextMode(hint);
  // (ability.cc: "[?] toggle between ability selection and description.")
  if (!hint.modes)
    return /^toggle between .*\bdescription\b/i.test(hint.label) ? DESCRIBE_OR_USE : hint.label;
  if (!next) return hint.modes.map(capitalise).join(' / ');
  return hint.label ? `${hint.label}: ${next}` : `→ ${capitalise(next)}`;
}

/** Search results (stash.cc calc_title): "3 matches: travel [toggle: !], by dist [/], hide useless & duplicates [=]". */
const FOUND =
  /^(\d+ match(?:es)?): (\w+)\s*\[toggle: (\S)\], by (.+?) \[(\S)\], (\w+) useless & duplicates \[(\S)\]/;

/** Keys a menu's title names: "Quiver which action? ([-] to clear)"; and the title without them. */
export function parseTitle(title: string): { title: string; keys: KeyHint[] } {
  const found = FOUND.exec(plainText(title).trim());
  if (found) {
    const [, count = '', does, act = '', , sort = '', others, filter = ''] = found;
    return {
      title: count,
      keys: [
        { key: act, label: does === 'travel' ? '→ View' : '→ Travel' },
        { key: sort, label: 'Sort' },
        { key: filter, label: others === 'hide' ? 'Show all' : 'Hide useless' },
      ],
    };
  }
  const useless = /: (only useless items found); press (\S) to show/.exec(plainText(title));
  if (useless) return { title: capitalise(useless[1]!), keys: [{ key: useless[2]!, label: 'Show all' }] };
  const keys: KeyHint[] = [];
  const rest = plainText(title)
    .replace(/\s*\(\[(\S)\] to ([^()]+)\)/g, (_, key: string, words: string) => {
      keys.push({ key, label: capitalise(words) });
      return '';
    })
    // "(select to target/travel, [!] to examine)" (directn.cc full_describe_view)
    .replace(
      /\s*\(select to ([^(),]+), \[(\S)\] to ([^()]+)\)/,
      (_, now: string, key: string, words: string) => {
        keys.push({ key, label: `→ ${capitalise(words)}` });
        return ` (tap to ${now})`;
      },
    )
    // (Said by buttons, and by a row of the list.)
    .replace(/\s*\((?:Left\/Right(?:\/Tab)? to switch category|_ for help|- for none)\)/g, '')
    .trim();
  return { title: rest, keys };
}

/**
 * "(t)ake off, (d)rop, (=)adjust, or qui(v)er." (describe.cc), "(>)go down",
 * "(g)o to location": key and words.
 */
export function parseActions(actions: unknown): KeyHint[] {
  if (typeof actions !== 'string') return [];
  const hints: KeyHint[] = [];
  for (const [, before, key, after] of plainText(actions).matchAll(
    /(?:^|[\s,;/])([A-Za-z]*)\((\S)\)([A-Za-z]*(?: (?!or\b)[a-z]+)*)/g,
  )) {
    const letter = /[a-z]/i.test(key!) ? key! : '';
    const label = `${before}${letter}${after}`.trim();
    if (label) hints.push({ key: key!, label: capitalise(label) });
  }
  return hints;
}

/**
 * The keys a page of text names for its sections, as the dungeon overview does:
 * "Altars: (press _ to reach them and ? for information about them)".
 */
export function parseTextKeys(text: unknown): KeyHint[] {
  if (typeof text !== 'string') return [];
  const hints: KeyHint[] = [];
  for (const line of plainText(text).split('\n')) {
    if (!line.includes('(press ')) continue;
    const about = (/^\s*([A-Z][A-Za-z ]*):/.exec(line)?.[1] ?? '').toLowerCase();
    for (const [, key, words] of line.matchAll(
      /(?:press|and) (\S) (?:to|for) ([^()]+?)(?= and \S (?:to|for) |[).])/g,
    )) {
      if (hints.some((hint) => hint.key === key)) continue;
      const label = !about
        ? words!
        : /^reach/.test(words!)
          ? `go to ${about}`
          : /information/.test(words!)
            ? `about ${about}`
            : words!;
      hints.push({ key: key!, label: capitalise(label) });
    }
  }
  return hints;
}

/** DCSS's key names (macro.cc keycode_to_name) as the client's keys. */
const NAMES: Record<string, string> = {
  esc: 'Escape',
  enter: 'Enter',
  tab: 'Tab',
  space: ' ',
  pgup: 'PageUp',
  pgdn: 'PageDown',
  home: 'Home',
  end: 'End',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  backspace: 'Backspace',
  del: 'Delete',
};

/** A named key as the shell's: "Ctrl-F" → Ctrl+f. Null for one no button can press. */
export function keyFor(name: string): { key: string; ctrl?: boolean } | null {
  if (name.length === 1) return { key: name };
  const ctrl = /^(?:Ctrl-|\^)([A-Za-z])$/.exec(name);
  if (ctrl) return { key: ctrl[1]!.toLowerCase(), ctrl: true };
  const key = NAMES[name.toLowerCase()];
  return key ? { key } : null;
}

/** Moving about in a list or closing it: the dock and the sheets have their own for these. */
const NAVIGATION = new Set(['Escape', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown']);
export function isNavigation(hint: KeyHint): boolean {
  const key = keyFor(hint.key);
  return !key || (!key.ctrl && NAVIGATION.has(key.key)) || /^(?:exit|page (?:up|down))$/i.test(hint.label);
}
