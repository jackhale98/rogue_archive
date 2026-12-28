// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * DCSS's skills, spell, ability, shop and similar lists, its questions and its
 * typed answers as native dialogs (GameSheet), built from what the game sends
 * its client (menus, prompts) and what the engine says of itself (skills).
 * An answer is turned back into the keys a player would press: the game
 * decides everything, this only shows it and passes the choice on.
 *
 * Item menus (with their tiles), descriptions, targeting and --more-- stay as
 * upstream's client draws them, with their keys as buttons.
 */
import type {
  GameSheet,
  GameSheetAction,
  GameSheetAnswer,
  GameSheetItem,
  TextRun,
} from '@rogue-archive/game-api';
import {
  DESCRIBE_OR_USE,
  hintLabel,
  isNavigation,
  keyFor,
  parseTextKeys,
  parseTitle,
  type KeyHint,
} from './keyhelp.ts';
import { formattedToRuns, plainText, PALETTE, type Run } from './messages.ts';
import { MenuFlag, type GameTracker, type MenuInfo, type SkillMenuState, type SkillRow } from './state.ts';

/** Menus that read better as a list of their own: rows of text in columns, without item tiles. */
/** Menus that take any key as itself, to record it. */
const RECORDING = new Set(['macros', 'macro_mapping']);

const LIGHTGREY = 7;
const ENTER = 13;
const ESCAPE = 27;
/** cio.h CK_LEFT, CK_RIGHT. */
const LEFT = -252;
const RIGHT = -251;
const CLEAR_MARKS = 45; // -
const SPACE = 32;
/** Ctrl-U and Ctrl-K: clear a field (as upstream's client does before it sends one). */
const CLEAR = [21, 11];

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const codes = (text: string) => [...text].map((char) => char.codePointAt(0)!);

/** The key code DCSS reads for a named key, or null. */
export function keyCode(name: string): number | null {
  const key = keyFor(name);
  if (!key) return null;
  if (key.ctrl) return key.key.toUpperCase().charCodeAt(0) - 64;
  if (key.key.length === 1) return key.key.codePointAt(0)!;
  return { Enter: ENTER, Escape: ESCAPE, Tab: 9, Backspace: 8 }[key.key] ?? null;
}

/** "K" + a key code: an action or an item that sends that key. */
const press = (code: number) => `K${code}`;

/** The key hints of a menu as the sheet's buttons. */
function hintActions(hints: readonly KeyHint[]): GameSheetAction[] {
  const actions: GameSheetAction[] = [];
  for (const hint of hints) {
    const code = keyCode(hint.key);
    if (code === null || isNavigation(hint) || code === ENTER) continue;
    actions.push({ id: press(code), label: hintLabel(hint), key: hint.key });
  }
  return actions;
}

const OVERVIEW = /^\s*Dungeon Overview\b/;

/** The dungeon overview (dgn-overview.cc): 80 columns of text, with keys to go to what it lists. */
function overviewSheet(text: string, id: string): GameSheet {
  const runs = formattedToRuns(text);
  const plain = textOf(runs);
  const lines: TextRun[][] = [];
  let title = '';
  let list: TextRun[] | null = null;
  for (const match of plain.matchAll(/[^\n]+/g)) {
    const line = match[0];
    if (!line.trim()) {
      list = null;
      continue;
    }
    if (!title) {
      title = line.trim();
      continue;
    }
    const heading = /^\s*[A-Z][A-Za-z ]*:(?=\s*(?:\(press |$))/.exec(line);
    if (heading) {
      lines.push(slice(runs, match.index, match.index + heading[0].length));
      list = null;
      continue;
    }
    // Entries stand in columns: here one after another, so that they wrap.
    for (const entry of line.matchAll(/\S+(?: \S+)*/g)) {
      const from = match.index + entry.index;
      if (list) list.push({ text: ' · ' });
      else lines.push((list = []));
      list.push(...slice(runs, from, from + entry[0].length));
    }
  }
  return {
    id,
    title: title || 'Dungeon Overview',
    text: lines,
    actions: hintActions(parseTextKeys(text)),
    cancel: 'Close',
    size: 'list',
  };
}

const HELP = /^\s*Dungeon Crawl Help {2,}Manual Contents\b/;

/** The first page of the help (command.cc): keys to other pages, in two columns of 40. */
function helpSheet(text: string, id: string): GameSheet {
  const lines = plainText(text).split('\n');
  const split = lines[0]!.indexOf('Manual Contents');
  const items: GameSheetItem[] = [];
  const read = (group: string, column: (line: string) => string, pattern: RegExp) => {
    for (const line of lines) {
      const [, key = '', label] = pattern.exec(column(line)) ?? [];
      // ("Home: This screen" is this one.)
      if (label) items.push({ id: press(key.codePointAt(0)!), key, label, group });
    }
  };
  read('Help', (line) => line.slice(0, split).trimEnd(), /^(\S): (.+)$/);
  read('Manual', (line) => line.slice(split).trimEnd(), /^(\S)\.?\s+(\S.*)$/);
  return {
    id,
    title: 'Dungeon Crawl Help',
    items,
    select: 'one',
    cancel: 'Close',
    size: 'list',
  };
}

/** Text pages that read better as a dialog than 80 columns wide; the others stay as upstream draws them. */
function textPageSheet(popup: Record<string, unknown>): GameSheet | null {
  if (popup.type !== 'formatted-scroller' || typeof popup.text !== 'string') return null;
  const id = `popup-${String(popup.generation_id ?? 0)}`;
  const plain = plainText(popup.text);
  if (OVERVIEW.test(plain)) return overviewSheet(popup.text, id);
  return HELP.test(plain) ? helpSheet(popup.text, id) : null;
}

/** " a + 120 gold   a ring (unknown)": the row's mark and its columns; `headings` are where the title has its own. */
function rowOf(text: string, headings: readonly number[]): { mark: string; columns: Run[][] } {
  const runs = formattedToRuns(text);
  const plain = runs.map((run) => run.text).join('');
  const head = /^\s*\S\s([-+$*#])\s/.exec(plain);
  const from = head ? head[0].length : 0;
  // Columns are set apart by two spaces or more...
  let starts = [...plain.slice(from).matchAll(/\S+(?: \S+)*/g)].map((match) => from + match.index);
  // ...or, when a long word leaves only one, stand under their headings.
  if (headings.length && starts.length !== headings.length + 1) {
    const words = [...plain.matchAll(/(?<=\s)\S/g)].map((match) => match.index);
    const under = headings.map((at) => words.find((start) => Math.abs(start - at) <= 2));
    if (under.every((start) => start !== undefined && start > from)) starts = [from, ...(under as number[])];
  }
  const columns = starts.map((start, i) => {
    const end = starts[i + 1] ?? plain.length;
    return slice(runs, start, start + plain.slice(start, end).trimEnd().length);
  });
  return { mark: head?.[1] ?? '-', columns };
}

/** The runs between two offsets of their joined text. */
function slice(runs: readonly Run[], from: number, to: number): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const run of runs) {
    const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (text) out.push({ ...run, text });
    at += run.text.length;
  }
  return out;
}

const textOf = (runs: readonly Run[]) => runs.map((run) => run.text).join('');

/** Coloured unless it is the game's plain light grey. */
function label(runs: readonly Run[], colour: number | undefined): string | TextRun[] {
  const fallback = colour !== undefined && colour !== LIGHTGREY ? PALETTE[colour] : undefined;
  const coloured = runs.map((run) => {
    const color = run.color ?? fallback;
    return color && color !== PALETTE[LIGHTGREY] ? { text: run.text, color } : { text: run.text };
  });
  return coloured.some((run) => 'color' in run) ? coloured : textOf(runs);
}

/** Headings worth saying with their value: "Failure 12%", not "Type Conjuration". */
const NAMED = /^(?:failure|level|cost|power|damage|range|noise)$/i;

function details(columns: readonly Run[][], headings: readonly string[]): string {
  return columns
    .map((column, i) => {
      const heading = headings.length === columns.length ? headings[i]! : '';
      return NAMED.test(heading) ? `${heading} ${textOf(column)}` : textOf(column);
    })
    .join(' · ');
}

/**
 * What a dialog keeps itself, between the game's messages: that the next line
 * tapped goes on the shopping list or is described, and how many of a stack
 * were marked (the game's list only says "some": `#`).
 */
export interface SheetNotes {
  mode: 'listing' | 'describing' | null;
  counts: Readonly<Record<string, number>>;
}
export const NO_NOTES: SheetNotes = { mode: null, counts: {} };

const LISTING = 'listing';
const DESCRIBING = 'describing';
/** A line without a letter of its own is taken with the menu's cursor. */
const at = (index: number) => `H${index}`;

/** Lists of items (invent.cc InvMenu), whose examine key describes the line under the cursor. */
const ITEMS = new Set(['inventory', 'pickup', 'use_item']);
const EXAMINE = 39; // '

/** "Drop what? 5/52 gear slots  1 item", "Visible Items (tap to travel)": the title, and what else it says. */
function itemTitle(text: string): { title: string; says: string[]; verb: string } {
  const [, title = text, rest = ''] =
    /^(.*?(?:\?(?!\))|\.(?=\s*\()|(?=\s\(tap to )))\s*(.*)$/.exec(text) ?? [];
  const says = rest
    .replace(/^\((.*)\)$/, '$1')
    // (What is marked: the button to confirm says it.)
    .replace(/\s\d+ items?\s*$/, '')
    .trim();
  return {
    title: title.replace(/[:.]$/, ''),
    says: says ? [capitalise(says)] : [],
    verb: /^(.+?) (?:what|which)\b/.exec(title)?.[1] ?? 'OK',
  };
}

function menuSheet(menu: MenuInfo, { mode, counts }: SheetNotes, pages = 1): GameSheet {
  // "Your spells (cast)     Type     Failure  Level": the title, then the columns' headings.
  const named = parseTitle(menu.title);
  const [heading = '', ...headings] = named.title.split(/\s{2,}/);
  const line = plainText(menu.title);
  let past = line.indexOf(heading) + heading.length;
  const under = headings.map((name) => (past = line.indexOf(name, past)));
  const shop = menu.tag === 'shop';
  const ofItems = ITEMS.has(menu.tag);
  const { title, says, verb } = ofItems
    ? itemTitle(named.title)
    : { title: heading.replace(/:$/, ''), says: [], verb: 'OK' };
  const accept = menu.keys.find((hint) => keyCode(hint.key) === ENTER);
  const modes = menu.keys.find((hint) => hint.modes && hint.key === '!');
  const examining = /examine|describe/i.test(modes?.modes?.[modes.current ?? 0] ?? '');
  const many = !!(menu.flags & MenuFlag.MULTISELECT) && !examining && !mode;
  const reading = !!(menu.flags & MenuFlag.NOSELECT);
  const cursor = !!(menu.flags & MenuFlag.ARROWS_SELECT) && !reading;
  // What is marked takes effect at once (known-items.cc): nothing to accept.
  const quiet = !!(menu.flags & MenuFlag.QUIET_SELECT);

  const shortTitle = title.replace(/:.*$/, '');
  const items: GameSheetItem[] = [];
  let group: string | undefined;
  let marked = 0;
  menu.items.forEach((item, i) => {
    if (!item) return;
    if (item.level !== 2) {
      // "Hand Weapons   (go to first with ))", "Invocations - "
      const words = plainText(item.text)
        .replace(/\s+\((?:(?:go to first|select all) with .*|\[,\] to cycle\))$/, '')
        .replace(/[\s-]+$/, '')
        .trim();
      // ("Potions" on the page of that name.)
      if (words) group = words === shortTitle ? undefined : words;
      return;
    }
    const letter = item.hotkeys?.[0] ?? 0;
    // ("  Esc - Return to game": the dialog's Close.)
    if (letter === ESCAPE) return;
    // (Lines only to read have a space for a letter, and keys for their kind.)
    const hotkey = letter > SPACE || letter < 0 ? letter : undefined;
    const { mark, columns } = rowOf(item.text, under);
    // A shop puts the price first: " a - 120 gold   a ring".
    const [name = [], ...rest] = shop ? [...columns.slice(1), columns[0] ?? []] : columns;
    const notes = [details(rest, headings), mark === '$' ? 'on your shopping list' : ''].filter(Boolean);
    const id = mode === 'describing' || !hotkey ? at(i) : press(hotkey);
    const selected = mark === '+' || mark === '#';
    if (selected) marked++;
    const max = item.q ?? 1;
    items.push({
      id,
      ...(hotkey ? { key: String.fromCodePoint(hotkey) } : cursor ? {} : { disabled: 'Not available now' }),
      label: label(name, item.colour),
      ...(notes.length ? { detail: notes.join(' · ') } : {}),
      ...(group ? { group } : {}),
      ...(many ? { selected } : {}),
      ...(many && max > 1 && menu.flags & MenuFlag.SELECT_QTY
        ? { max, count: mark === '+' ? max : mark === '#' ? (counts[id] ?? 1) : 0 }
        : {}),
    });
  });

  // What the menu says besides its keys: the gold left, what is short.
  for (const text of plainText(menu.more)
    .split('\n')
    .map((words) => words.trim()))
    if (text && !/\[[^\]\s]+\]/.test(text)) says.push(text);

  const actions: GameSheetAction[] = [];
  if (menu.categories && !mode && pages > 1)
    actions.push(
      { id: press(LEFT), label: '◀ Category', key: '←' },
      { id: press(RIGHT), label: 'Category ▶', key: '→' },
    );
  // (Keys that act on the line under the game's cursor have buttons of their own here.)
  actions.push(
    ...hintActions([...named.keys, ...menu.keys]).filter(
      (action) => !/^(?:Toggle|Describe) selected$/.test(action.label),
    ),
  );
  const describe = actions.find((action) => action.label === DESCRIBE_OR_USE);
  if (describe) describe.label = /describe/i.test(title) ? 'Back to using' : 'Describe…';
  // "[!]/[I] toggle spell headers": the columns it switches to.
  const headers = actions.find((action) => action.label === 'Toggle spell headers');
  if (headers)
    headers.label = headings.includes('Failure') ? 'Show power and range' : 'Show failure and level';
  if (
    shop &&
    !examining &&
    /shopping list/i.test(plainText(menu.more)) &&
    /put item on/i.test(plainText(menu.more))
  )
    actions.push({
      id: LISTING,
      label: mode === 'listing' ? 'Back to buying' : 'Shopping list…',
      key: 'A-Z',
    });
  // In the pack itself a line is described anyway; some lists switch what a tap does.
  const pack = menu.categories && !(menu.flags & MenuFlag.MULTISELECT);
  const switches = actions.some((action) => action.key === '!' && /^→ (?:Examine|Target)/.test(action.label));
  if (ofItems && !pack && !mode && !quiet && !reading && !switches && items.length)
    actions.push({ id: DESCRIBING, label: 'Describe…' });
  if (ofItems && many && !quiet) {
    if (marked) actions.push({ id: press(CLEAR_MARKS), label: 'None', key: '-' });
    // (invent.cc: "," marks nothing in the drop list; "*" inverts what is marked.)
    const all = menu.tag === 'pickup' ? ',' : marked ? null : '*';
    if (all && marked < items.length) actions.push({ id: press(all.charCodeAt(0)), label: 'All', key: all });
    // (Other pages of the pack may have marks of their own: "accept (3 chosen)".)
    const chosen = Number(/(\d+) chosen/.exec(accept?.label ?? '')?.[1] ?? marked);
    actions.push({
      id: press(ENTER),
      label: chosen ? `${verb} (${chosen})` : verb,
      key: 'Enter',
      primary: true,
      ...(chosen ? {} : { disabled: 'Nothing chosen yet' }),
    });
  } else if (accept && many && !quiet)
    actions.push({ id: press(ENTER), label: accept.label, key: 'Enter', primary: true });

  const plain = reading || !items.some((item) => !item.disabled);
  return {
    id: `menu-${menu.id}`,
    title:
      mode === 'listing'
        ? 'Put which item on your shopping list?'
        : mode === 'describing'
          ? 'Describe which one?'
          : title || 'Choose',
    ...(says.length ? { text: says } : {}),
    items: plain ? items.map(({ disabled: _, ...item }) => item) : items,
    select: many ? 'many' : plain ? 'none' : 'one',
    ...(actions.length && mode !== 'describing' ? { actions } : {}),
    cancel: mode
      ? 'Back'
      : shop
        ? 'Leave the shop'
        : ofItems && !pack && !quiet && !reading && !switches
          ? 'Cancel'
          : 'Close',
    size: 'list',
  };
}

/**
 * Interlevel travel (travel.cc TravelPromptMenu): "Where to? (_ - list
 * branches, Tab/Enter - D:3, ? - help)". Its title names only some of its keys;
 * the way down and up, and the altars, are on its help page.
 */
function travelSheet(menu: MenuInfo): GameSheet {
  const title = plainText(menu.title).trim();
  const named = /\(([^()]*)\)$/.exec(title)?.[1] ?? '';
  const actions: GameSheetAction[] = [];
  const add = (key: string, label: string) =>
    actions.push({ id: press(keyCode(key) ?? key.codePointAt(0)!), label, key });
  for (const part of named.split(', ')) {
    const [, key = '', words = ''] = /^(\S+) - (.+)$/.exec(part) ?? [];
    if (key.startsWith('Tab')) add('Tab', `Again: ${words}`);
    else if (key && key !== '?') add(key, capitalise(words.replace(/^list /, '')));
  }
  add('>', 'Down the nearest stairs');
  add('<', 'Up the nearest stairs');
  if (!actions.some((action) => action.key === '_')) add('_', 'Altars');
  add('?', 'Help');
  return { ...menuSheet(menu, NO_NOTES), title: title.replace(/\s*\([^()]*\)$/, ''), actions };
}

const TRAINING = ['Not trained', 'Trained', 'Focused'];
const BROWN = PALETTE[6];

/** `off`: why it cannot be chosen is said beside it. */
function skillDetail(row: SkillRow, state: SkillMenuState, off: boolean): TextRun[] {
  const view = state.switches.find((entry) => entry.id === 'view')?.current ?? '';
  const level: TextRun = { text: `Level ${row.level}` };
  if (row.change) level.color = PALETTE[row.change > 0 ? 2 : 5]!;
  const runs: TextRun[] = [level];
  const add = (text: string, color?: string) =>
    runs.push({ text: ' · ' }, color ? { text, color } : { text });
  if (!off) add(row.mastered ? 'Mastered' : row.trainable ? TRAINING[row.train]! : 'Cannot be trained now');
  if (row.value && !/^[-–]+$/.test(row.value))
    add(
      view === 'training' ? `${row.value} of experience` : `${capitalise(state.column || view)} ${row.value}`,
      BROWN,
    );
  if (row.aptitude) add(`Aptitude ${row.aptitude}`);
  return runs;
}

/** What each switch does, for its button: the state it goes to. */
const SWITCHES: Record<string, (next: string) => string> = {
  mode: (next) => (next === 'auto' ? 'Automatic' : capitalise(next)),
  do: (next) => (next === 'focus' ? 'Allow focus' : 'On or off'),
  show: (next) => (next === 'all' ? 'All skills' : 'Useful skills'),
  level: (next) => `${capitalise(next)} levels`,
  view: (next) => `Show ${next}`,
};

/** "[=] set a skill target" → its key and words. */
function button(text: string): { key: string; label: string } | null {
  const match = /^\[(\S)\]\s*(.+)$/.exec(plainText(text).trim());
  return match ? { key: match[1]!, label: capitalise(match[2]!) } : null;
}

function skillSheet(menu: MenuInfo, state: SkillMenuState): GameSheet {
  const choosing = state.describing || state.targeting;
  const actions: GameSheetAction[] = [];
  for (const entry of state.switches) {
    const next = entry.choices[(entry.choices.indexOf(entry.current) + 1) % entry.choices.length];
    if (!entry.key || !next || next === entry.current) continue;
    const code = entry.key;
    actions.push({
      id: press(code),
      label: (SWITCHES[entry.id] ?? capitalise)(next),
      key: code === 9 ? 'Tab' : String.fromCodePoint(code),
    });
  }
  for (const text of [state.describe, state.target, state.clear]) {
    const found = button(text);
    if (!found || (choosing && found.key !== '-')) continue;
    actions.push({
      id: press(found.key.codePointAt(0)!),
      label: found.key === '?' ? 'Describe…' : found.key === '=' ? 'Set target…' : found.label,
      key: found.key,
    });
  }
  // Escape is refused while nothing is trained (skill-menu.cc do_skill_enabled_check): say why.
  const stuck = !state.training && !state.experience;
  if (state.experience) actions.push({ id: press(ENTER), label: 'Done', key: 'Enter', primary: true });
  const text: (string | TextRun[])[] = [];
  if (stuck)
    text.push([
      { text: 'Choose at least one skill to train before you leave this screen.', color: PALETTE[12] },
    ]);
  for (const line of state.help.split('\n')) {
    // Without what the terminal's columns mean ("The species aptitude is in white."): the rows say it.
    const said = line.replace(/The [^.]*? is in (?:<\w+>)?\w+(?:<\/\w+>)?\./g, '').trim();
    if (said) text.push(formattedToRuns(said));
  }
  // (A gnoll trains every skill alike: a list to read, but for describing one.)
  const fixed = state.skills.length > 0 && state.skills.every((row) => !row.key);
  if (fixed) text.push('This character trains all its skills alike.');
  return {
    id: `menu-${menu.id}`,
    title: state.describing
      ? 'Describe which skill?'
      : state.targeting
        ? 'Set a target for which skill?'
        : plainText(state.title) || 'Skills',
    ...(text.length ? { text } : {}),
    items: state.skills.map((row) => ({
      id: row.key ? press(row.key) : `skill:${row.name}`,
      ...(row.key
        ? { key: String.fromCodePoint(row.key) }
        : fixed
          ? {}
          : { disabled: row.mastered ? 'Mastered' : 'Cannot be trained now' }),
      label: row.name,
      detail: skillDetail(row, state, !row.key && !fixed),
      ...(choosing || fixed ? {} : { selected: row.train > 0 }),
    })),
    select: fixed ? 'none' : choosing ? 'one' : 'many',
    ...(actions.length ? { actions } : {}),
    cancel: choosing ? 'Back' : stuck ? null : 'Close',
    size: 'full',
  };
}

/** The question a menu asks in its key help line while it waits for y or n ("Purchase items for 120 gold? (y/N)"). */
function askedByMenu(menu: MenuInfo): string {
  const line = plainText(menu.more)
    .split('\n')
    .find((text) => /\?.*\(\w\/\w\)/.test(text));
  return (line ?? '').replace(/\s*\(\w\/\w\)\s*$/, '').trim();
}

function yesNoSheet(tracker: GameTracker): GameSheet | null {
  const menu = tracker.menu;
  const own = menu?.tag === 'prompt';
  const question = own ? plainText(menu.title).trim() : menu ? askedByMenu(menu) : tracker.question;
  if (!question) return null;
  const actions: GameSheetAction[] = [
    { id: press(89), label: 'Yes', key: 'Y', primary: true },
    { id: press(78), label: 'No', key: 'N' },
  ];
  if (own && menu.always) actions.push({ id: press(65), label: 'Always', key: 'A' });
  return {
    id: `ask-${menu?.id ?? 0}-${tracker.asked}`,
    title: question.replace(/\s*\([yY]\/[nN]\)$/, ''),
    actions,
    cancel: own && menu.insists ? null : 'Cancel',
    size: 'question',
  };
}

const TRAVEL_DEPTHS: GameSheetAction[] = [
  { id: press(60), label: 'One level up', key: '<' },
  { id: press(62), label: 'One level down', key: '>' },
  { id: press(36), label: 'Deepest visited', key: '$' },
  { id: press(94), label: 'Branch entrance', key: '^' },
];

function textSheet(tracker: GameTracker): GameSheet | null {
  const popup = tracker.popups[tracker.popups.length - 1] === 'msgwin-get-line' ? tracker.popup : null;
  const input = tracker.input;
  if (!popup && !input) return null;
  const prompt = popup ? plainText(String(popup.prompt ?? '')).trim() : input!.prompt || tracker.question;
  const tag = input?.tag ?? '';
  const id = `text-${input?.id ?? `popup-${tracker.asked}`}`;
  // "Are you sure you want to abandon this character? (Confirm with "quit".)": the word is a button.
  if (tracker.confirmWord) {
    return {
      id,
      title: prompt.replace(/\s*\(Confirm with "[^"]+"\.\)\s*$/, ''),
      actions: [
        {
          id: `type:${tracker.confirmWord}`,
          label: tracker.confirmWord === 'quit' ? 'Abandon this character' : `Yes (${tracker.confirmWord})`,
          key: tracker.confirmWord,
          destructive: true,
        },
      ],
      cancel: 'Cancel',
      size: 'question',
    };
  }
  const base = { id, cancel: 'Cancel', size: 'question' as const };
  const field = {
    label: 'Your answer',
    ...(input?.prefill ? { value: input.prefill } : {}),
    ...(input && input.maxlen > 0 ? { maxLength: input.maxlen } : {}),
  };
  switch (tag) {
    case 'skill_target':
      return {
        ...base,
        title: 'Train this skill to what level?',
        text: ['Training stops when the skill gets there. The highest is 27.'],
        input: {
          label: 'Level',
          numeric: true,
          submit: 'Set target',
          ...(input!.prefill ? { value: input!.prefill } : {}),
        },
        actions: [{ id: press(45), label: 'No target', key: '-' }],
      };
    case 'travel_depth':
      return {
        ...base,
        title: prompt.replace(/\s*\([^()]*\)\s*$/, '') || 'What level?',
        input: { ...field, label: 'Level', submit: 'Travel' },
        actions: TRAVEL_DEPTHS,
      };
    case 'repeat':
      return {
        ...base,
        title: 'Repeat a command how many times?',
        text: ['The command to repeat comes next.'],
        input: { label: 'Times', numeric: true, submit: 'Next' },
      };
    case 'stash_search': {
      // "Search for what [Enter for "potion", or ? for help]?": the search before this one.
      const last = /\[Enter for "(.*?)"[\],]/.exec(prompt)?.[1];
      return {
        ...base,
        title: 'Find items and places',
        input: { ...field, label: 'Search for', submit: 'Find' },
        actions: [
          ...(last ? [{ id: press(ENTER), label: `Again: ${last}`, key: 'Enter' }] : []),
          { id: press(46), label: 'What is nearby', key: '.' },
          { id: press(63), label: 'Search help', key: '?' },
        ],
      };
    }
    default: {
      // (Lookups explain themselves first: "Describe a monster; partial names... Describe what?")
      const lines = prompt.split('\n').map((line) => line.trim());
      const question = lines.pop()!.replace(/:$/, '');
      const about = lines.join(' ').trim();
      return {
        ...base,
        title: question || 'Type your answer',
        ...(about ? { text: [about] } : {}),
        input: field,
      };
    }
  }
}

function promptSheet(tracker: GameTracker): GameSheet | null {
  const prompt = tracker.prompt;
  // "Casting: Magic Dart... Confirm with . or Enter": its buttons are in the dock, the map in view.
  if (!prompt || tracker.casting) return null;
  const id = `ask-${tracker.asked}`;
  if (prompt.quantity)
    return {
      id,
      title: prompt.question,
      input: { label: 'How many', numeric: true },
      ...(prompt.quantity.all
        ? { actions: [{ id: press(ENTER), label: 'All', key: 'Enter', primary: true }] }
        : {}),
      cancel: 'Cancel',
      size: 'question',
    };
  return {
    id,
    title: prompt.question || 'Choose',
    ...(prompt.lines.length ? { text: prompt.lines } : {}),
    ...(prompt.insists || tracker.statPrompt ? { subtitle: 'The game waits for one of these.' } : {}),
    items: prompt.choices.map((choice) => ({
      id: press(choice.key.codePointAt(0)!),
      key: choice.key,
      label: choice.label,
    })),
    select: 'one',
    cancel: prompt.insists || tracker.statPrompt ? null : 'Cancel',
    size: prompt.choices.length > 6 ? 'list' : 'question',
  };
}

/**
 * The dialog for what the game waits for, or null when it is better shown as
 * upstream's client draws it. `all`: the player wants dialogs; without it only
 * the skill menu, which upstream's client has no drawing of.
 */
export function sheetFor(tracker: GameTracker, all: boolean, notes = NO_NOTES): GameSheet | null {
  const context = tracker.context();
  if (context === 'skills')
    return tracker.skills && tracker.menu ? skillSheet(tracker.menu, tracker.skills) : null;
  // (Also the target typed in the skill menu, whose field upstream draws on the missing screen.)
  if (context === 'text' && tracker.menu?.tag === 'skills') return textSheet(tracker);
  if (!all) return null;
  switch (context) {
    case 'menu':
      if (tracker.menu?.tag === 'travel') return travelSheet(tracker.menu);
      return tracker.menu && !RECORDING.has(tracker.menu.tag)
        ? menuSheet(tracker.menu, notes, tracker.engine?.pages)
        : null;
    case 'popup':
      return tracker.popup ? textPageSheet(tracker.popup) : null;
    case 'yesno':
      return tracker.popups.length ? null : yesNoSheet(tracker);
    case 'text':
      return textSheet(tracker);
    case 'prompt':
      return promptSheet(tracker);
    default:
      return null;
  }
}

/** What to send the game for the player's answer. */
export type Reply =
  /** Keys; `cursor` puts the menu's own cursor on a line first; `counts` is to be remembered. */
  | { keys: number[]; cursor?: number; counts?: SheetNotes['counts'] }
  /** A whole line for its text field (as upstream's client sends it). */
  | { line: string }
  /** Nothing to send: what the next line tapped is for. */
  | { mode: SheetNotes['mode'] };

export function replyFor(sheet: GameSheet, answer: GameSheetAnswer, notes = NO_NOTES): Reply | null {
  const { mode, counts } = notes;
  switch (answer.type) {
    case 'cancel':
      return mode ? { mode: null } : sheet.cancel ? { keys: [ESCAPE] } : null;
    case 'text': {
      const text = answer.text.trim();
      if (sheet.id.startsWith('ask-')) return text ? { keys: [...codes(text), ENTER] } : null;
      // (A popup's field takes keys, one by one.)
      if (sheet.id.startsWith('text-popup')) return { keys: [...CLEAR, ...codes(text), ENTER] };
      return { line: text };
    }
    default: {
      if (answer.id === LISTING || answer.id === DESCRIBING)
        return { mode: mode === answer.id ? null : answer.id };
      if (answer.id.startsWith('type:')) return { line: answer.id.slice(5) };
      const line = /^H(\d+)$/.exec(answer.id);
      if (line) {
        const take = sheet.select === 'many' ? '.'.charCodeAt(0) : ENTER;
        return { cursor: Number(line[1]), keys: [mode === 'describing' ? EXAMINE : take] };
      }
      const code = /^K(-?\d+)$/.exec(answer.id);
      if (!code) return null;
      const key = Number(code[1]);
      if (answer.type === 'action') return { keys: [key] };
      if (mode === 'listing') return { keys: [String.fromCharCode(key).toUpperCase().charCodeAt(0)] };
      const item = sheet.items?.find((other) => other.id === answer.id);
      if (answer.count === undefined || !item?.max) return { keys: [key] };
      // Its letter marks the whole stack or unmarks it; a number before it, that many.
      const { count, id } = answer;
      const off = item.selected ? [key] : [];
      if (count <= 0) return { keys: off };
      return {
        keys: [...off, ...(count < item.max ? codes(String(count)) : []), key],
        counts: { ...counts, [id]: count },
      };
    }
  }
}
