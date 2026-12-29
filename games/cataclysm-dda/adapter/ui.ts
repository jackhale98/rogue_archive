// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * What the game asks the player for now (port/rogue-archive-ui.cpp ra_ui), as
 * the shell's sheets and touch buttons. Labels, keys, what can be chosen and
 * what suits the moment all come from the game, so its late screens work
 * without anyone having had to reach them.
 */
import type {
  GameSheet,
  GameSheetAction,
  GameSheetAnswer,
  GameSheetItem,
  TextRun,
  TouchAction,
} from '@rogue-archive/game-api';

/** An action of the keybinding context the game waits in. */
export interface UiAction {
  /** Upstream's action id (keybindings.json "id"). */
  id: string;
  /** Its name in the game's keybinding screen. */
  name?: string;
  /** The key bound to it now (the player may have changed it). */
  key?: string;
}

export interface UiItem {
  /** What ra_answer_choice takes. */
  i: number;
  id?: string;
  label?: string;
  key?: string;
  /** A second column (uilist). */
  column?: string;
  detail?: string;
  group?: string;
  /** Cannot be chosen; the reason when the game gives one. */
  off?: true | string;
  current?: boolean;
  /** Marked, of max (item lists where many can be chosen). */
  count?: number;
  max?: number;
  /** Inside a container, this deep. */
  depth?: number;
  /** A container: whether its contents are listed. */
  open?: boolean;
}

/** A tab of the main menu. */
export interface UiTab {
  /** What ra_answer_choice takes, for a tab without entries. */
  i: number;
  label: string;
  /** The saved games. */
  resume?: boolean;
  items?: UiItem[];
}

export interface UiScreen {
  id: number;
  kind: 'list' | 'question' | 'text' | 'items' | 'reading' | 'title';
  tabs?: UiTab[];
  title?: string;
  text?: string;
  footer?: string;
  /** The game draws something it needs beside the list (a spell's details). */
  beside?: boolean;
  /** The game takes no Escape here. */
  insists?: boolean;
  anykey?: boolean;
  /** The list can be searched; the words searched for, or " ". */
  find?: string;
  categories?: string[];
  category?: number;
  items?: UiItem[];
  actions?: UiAction[];
  many?: boolean;
  about?: string;
  stats?: string[];
  value?: string;
  numeric?: boolean;
  max?: number;
}

export interface CddaUi {
  /** The keybinding context (keybindings.json "category"). */
  context: string;
  /** What it can do (not on the map: adapter/input.ts lists that). */
  actions?: UiAction[];
  screen?: UiScreen;
  /** On the map: what suits the moment, the most pressing first. */
  now?: UiAction[];
}

export function parseUi(json: string): CddaUi | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as CddaUi;
  } catch {
    return null;
  }
}

// -- Text -------------------------------------------------------------------

/** The game's colours (data/raw/colors.json) for its colour names. */
const COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  light_gray: '#969696',
  dark_gray: '#636363',
  red: '#ff0000',
  green: '#006e00',
  blue: '#0a0adc',
  cyan: '#0096b4',
  magenta: '#8b3a62',
  brown: '#61381c',
  light_red: '#ff9696',
  light_green: '#00ff00',
  light_blue: '#6464ff',
  light_cyan: '#00f0ff',
  pink: '#fe00fe',
  yellow: '#ffff00',
};
/** Tags with a meaning rather than a colour (output.cpp replace_colors, color.h c_good...). */
const MEANINGS: Record<string, string> = {
  good: 'green',
  bad: 'red',
  neutral: 'yellow',
  info: 'cyan',
  stat: 'light_blue',
  header: 'magenta',
  bold: 'white',
  dark: 'dark_gray',
};

/** "c_light_green", "light_green_red" (on red) or "h_white" as a CSS colour; undefined for the usual one. */
function cssColor(name: string): string | undefined {
  const plain = name.replace(/^[chi]_/, '');
  const known = Object.keys(COLORS)
    .filter((color) => plain === color || plain.startsWith(`${color}_`))
    .sort((a, b) => b.length - a.length)[0];
  // Light grey is what the game writes ordinary text in: the page's own text colour.
  return known && known !== 'light_gray' && known !== 'white' ? COLORS[known] : undefined;
}

const TAG = /<(\/?)(color|good|bad|neutral|info|stat|header|bold|dark)(?:_([a-z_]+))?>/g;

/** Text without the game's colour tags (<color_red>…</color>). */
export function stripTags(text: string): string {
  return text.replace(TAG, '');
}

/** Text with the game's colour tags, as runs. */
export function runsOf(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const stack: (string | undefined)[] = [];
  let at = 0;
  const add = (part: string) => {
    if (!part) return;
    const color = stack.at(-1);
    runs.push(color ? { text: part, color } : { text: part });
  };
  for (const match of text.matchAll(TAG)) {
    add(text.slice(at, match.index));
    at = match.index + match[0].length;
    if (match[1]) stack.pop();
    else if (match[2] === 'color' && match[3]) stack.push(cssColor(match[3]));
    else if (match[2]! in MEANINGS) stack.push(cssColor(MEANINGS[match[2]!]!));
    else stack.push(stack.at(-1));
  }
  add(text.slice(at));
  return runs;
}

/** A line as runs, or as plain text when it has no colour of its own. */
function rich(text: string): string | TextRun[] {
  const runs = runsOf(text);
  return runs.some((run) => run.color) ? runs : runs.map((run) => run.text).join('');
}

/** Text as lines; the game's own rules ("--") become a gap. Colours carry over line ends. */
function lines(text: string | undefined): (string | TextRun[])[] {
  if (!text) return [];
  const result: (string | TextRun[])[] = [];
  let line: TextRun[] = [];
  const end = () => {
    const plain = line.map((run) => run.text).join('');
    const blank = /^[\s-]*$/.test(plain) && plain.trim().length !== 1;
    // One gap is enough, and none at the start.
    if (!blank) result.push(line.some((run) => run.color) ? line : plain);
    else if (result.length && result.at(-1) !== '') result.push('');
    line = [];
  };
  for (const run of runsOf(text)) {
    const parts = run.text.split('\n');
    parts.forEach((part, i) => {
      if (i) end();
      if (part) line.push(run.color ? { text: part, color: run.color } : { text: part });
    });
  }
  end();
  if (result.at(-1) === '') result.pop();
  return result;
}

const textOf = (line: string | readonly TextRun[]) =>
  typeof line === 'string' ? line : line.map((run) => run.text).join('');

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** An action's name, short enough for a button on the dock. */
export function shortName(action: UiAction, room = 14): string {
  let name = stripTags(action.name ?? action.id)
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/^(?:Toggle|Display|View|Open|Go to|Move to|Switch(?: to)?|Show\/hide)\s+(?=\S)/i, '')
    .replace(/^the\s+/i, '')
    .trim();
  const words = name.split(/\s+/);
  while (words.length > 1 && words.join(' ').length > room) words.pop();
  // "Mark with", "Scroll to the" read as cut off.
  while (words.length > 1 && /^(?:a|an|the|to|of|with|for|in|on|and|or|from|your)$/i.test(words.at(-1)!))
    words.pop();
  // "Achievements, scores and diary", cut after its first word.
  name = words.join(' ').replace(/[,;:]$/, '');
  return capital(name);
}

// -- Which actions are only ways to move around a screen ----------------------

const ARROWS = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
const DIAGONALS = ['LEFTUP', 'RIGHTUP', 'LEFTDOWN', 'RIGHTDOWN'];
/** Moving about: the pad, scrolling and tapping do these. */
const MOVING = new Set([
  ...ARROWS,
  ...DIAGONALS,
  'PAGE_UP',
  'PAGE_DOWN',
  'HOME',
  'END',
  'UILIST.UP',
  'UILIST.DOWN',
  'NEXT_COLUMN',
  'PREV_COLUMN',
  'pause',
]);
/** The game's own debugging aids, which its key list hides too. */
const DEBUGGING = /^debug/;
/** The ways out of a screen: its own, a list's, a typed line's. */
const WAYS_OUT = ['QUIT', 'UILIST.QUIT', 'TEXT.QUIT'];
/** Taking what is chosen, or typed ("The End", with room for last words). */
const CONFIRMS = ['CONFIRM', 'TEXT.CONFIRM'];
/** Shown as Back, OK and the tabs. */
const STANDARD = new Set([...WAYS_OUT, ...CONFIRMS, 'NEXT_TAB', 'PREV_TAB']);
/** In an item list, what tapping, the steppers and the list itself do. */
const LIST_PLUMBING = new Set([
  'TOGGLE_ENTRY',
  'MARK_WITH_COUNT',
  'INCREASE_COUNT',
  'DECREASE_COUNT',
  'CATEGORY_SELECTION',
  'VIEW_CATEGORY_MODE',
  'TOGGLE_NUMPAD_NAVIGATION',
  'TOGGLE_SKIP_UNSELECTABLE',
  'SHOW_HIDE_CONTENTS',
  'SHOW_HIDE_CONTENTS_ALL',
]);
/** These act on the item under the game's cursor: the one marked last. */
const ON_ONE_ITEM = new Set(['EXAMINE', 'EXAMINE_CONTENTS', 'TOGGLE_FAVORITE']);

/**
 * Commands worth a button before the others of their screen, in this order,
 * with a name that fits one. Whatever a screen has beyond these gets the
 * game's own name, after them.
 */
const FIRST: Readonly<Record<string, string>> = {
  // Aiming
  FIRE: 'Fire',
  AIM: 'Aim',
  NEXT_TARGET: 'Next target',
  AIMED_SHOT: 'Aimed shot',
  SWITCH_MODE: 'Fire mode',
  // Looking
  LIST_ITEMS: 'List',
  EXTENDED_DESCRIPTION: 'Describe',
  TRAVEL_TO: 'Travel',
  // The overmap
  GO_TO_DESTINATION: 'Travel',
  CHOOSE_DESTINATION: 'Set route',
  SEARCH: 'Search',
  CREATE_NOTE: 'Note',
  // Moving items
  MOVE_ITEM_STACK: 'Move stack',
  MOVE_VARIABLE_ITEM: 'Move some',
  MOVE_ALL_ITEMS: 'Move all',
  TOGGLE_TAB: 'Other side',
  // Crafting, building
  FILTER: 'Filter',
  INVENTORY_FILTER: 'Filter',
  CYCLE_BATCH: 'Batch',
  TOGGLE_FAVORITE: 'Favorite',
  TOGGLE_UNAVAILABLE_CONSTRUCTIONS: 'Unavailable',
  // The character
  VIEW_BODYSTAT: 'Body',
  MEDICAL_MENU: 'Medical',
  VIEW_PROFICIENCIES: 'Proficiency',
  morale: 'Morale',
  // Bionics, mutations
  TOGGLE_EXAMINE: 'Examine/use',
};
const ORDER = Object.keys(FIRST);
/** The game's order, with those above first. */
const byUse = (actions: readonly UiAction[]) => {
  const place = (action: UiAction) => (ORDER.indexOf(action.id) + 1 || ORDER.length + 1) - 1;
  return [...actions].sort((x, y) => place(x) - place(y));
};
/** Buttons under an item list, besides Back and Done: the list needs the room. */
const ITEM_BUTTONS = 3;
/** Scrolling a second pane, and undoing a filter there is no sign of: in the list of all commands only. */
const minor = (action: UiAction) =>
  /^SCROLL_|_LIST_(?:UP|DOWN)$|^OVERVIEW_(?:UP|DOWN)$|^RESET_FILTER$/.test(action.id);

/** Every action of upstream's named here (checked by tests/conformance/key-coverage.ts). */
export const NAMED_ACTIONS: readonly string[] = [
  ...new Set([...MOVING, ...STANDARD, ...LIST_PLUMBING, ...ON_ONE_ITEM, 'UILIST.FILTER', ...ORDER]),
];

/** The screen's own commands, without the ways to move around it. */
export function ownActions(ui: CddaUi): UiAction[] {
  return (ui.actions ?? []).filter(
    (action) => !MOVING.has(action.id) && !STANDARD.has(action.id) && !DEBUGGING.test(action.id),
  );
}

const has = (ui: CddaUi, id: string) => (ui.actions ?? []).some((action) => action.id === id);

/** The game's way out of what it shows: the action its Escape stands for. */
export function wayOut(ui: CddaUi): string | null {
  return [...WAYS_OUT, 'ANY_INPUT'].find((id) => has(ui, id)) ?? null;
}

// -- Sheets -------------------------------------------------------------------

export const FIND = 'UILIST.FILTER';

function sheetItem(item: UiItem, many: boolean): GameSheetItem {
  const inside = item.depth ? `${'  '.repeat(item.depth - 1)}└ ` : '';
  const label = item.label ?? item.id ?? '';
  const text = rich(inside + label);
  const detail = [item.column, item.detail].filter((part): part is string => !!part).join(' · ');
  return {
    id: String(item.i),
    ...(item.key ? { key: item.key } : {}),
    label: text,
    ...(detail ? { detail: rich(detail.replace(/\n+/g, ' ')) } : {}),
    ...(item.group ? { group: stripTags(item.group) } : {}),
    ...(item.current ? { current: true } : {}),
    ...(item.off
      ? { disabled: (typeof item.off === 'string' && item.off.trim()) || 'Not possible now' }
      : {}),
    ...(many ? { selected: !!item.count, count: item.count ?? 0, max: item.max ?? 1 } : {}),
  };
}

const sheetAction = (action: UiAction, extra: Partial<GameSheetAction> = {}): GameSheetAction => ({
  id: `do:${action.id}`,
  label: capital(stripTags(action.name ?? action.id)),
  ...(action.key ? { key: action.key } : {}),
  ...extra,
});

/** The answers to the game's error report, by the command that presses the key. */
export const IGNORE_REPORT = 'ra:ignore-report';

/** The game's report of an error in its own data or code (debug.cpp). `wait` tells one from the next. */
export function reportSheet(report: string, wait: number): GameSheet {
  return {
    id: `cdda:report:${wait}`,
    title: 'Cataclysm reports an error',
    text: [
      [{ text: 'It found something wrong in its own data or code, and the game goes on.' }],
      ...lines(report),
    ],
    actions: [{ id: IGNORE_REPORT, label: "Don't show this one again", key: 'i' }],
    cancel: 'Continue',
    size: 'question',
  };
}

/**
 * A menu drawn as a table (what to do with the thing in hand): the heading of
 * its second column ends the title, and each entry has its value after a bar.
 */
function table(title: string, items: readonly UiItem[]): { title: string; items: readonly UiItem[] } {
  const heading = /^\s*(.*?\S)\s+\|\s*([^|]+?)\s*$/s.exec(stripTags(title));
  const cells = items.map((item) => /^\s*(.*?\S)\s*\|([^|]*)$/s.exec(item.label ?? ''));
  if (!heading || !cells.length || cells.some((cell) => !cell)) return { title, items };
  return {
    title: heading[1]!,
    items: items.map((item, i) => {
      const value = cells[i]![2]!.trim();
      return { ...item, label: cells[i]![1]!, ...(value ? { detail: `${heading[2]}: ${value}` } : {}) };
    }),
  };
}

/** The game's screen as a sheet; null for what stays as the game draws it. */
export function sheetFor(ui: CddaUi | null): GameSheet | null {
  const screen = ui?.screen;
  if (!ui || !screen) return null;
  const id = `cdda:${screen.id}`;
  const text = lines(screen.text);
  const cancel = screen.insists ? null : 'Back';
  switch (screen.kind) {
    case 'title':
      // The game's own screen, with a button for each tab (titleButtons).
      return null;
    case 'question': {
      const options = screen.items ?? [];
      const yes = options.some((option) => option.id === 'YES');
      // "(Case Sensitive)": about the key, which nobody types here.
      const words = lines(screen.text?.replace(/\s*\(Case Sensitive\)(?=(<\/color>|\s)*$)/, ''));
      const actions: GameSheetAction[] = options
        // Its Escape is the sheet's own way out.
        .filter((option) => screen.insists || option.id !== 'QUIT')
        .map((option) => ({
          id: `choose:${option.i}`,
          label: capital(stripTags(option.label ?? option.id ?? '')),
          ...(option.key ? { key: option.key } : {}),
          // Yes or no: the game puts its cursor on No, so neither stands out.
          ...(!yes && option.current ? { primary: true } : {}),
        }));
      // A message box closes with any key: anywhere, here.
      const cancel = !options.length ? 'Continue' : screen.insists ? null : 'Cancel';
      // The question itself is the heading, unless it is a long text.
      const heading = words[0] && textOf(words[0]);
      const short = heading && heading.length <= 90 ? heading : null;
      return {
        id,
        title: short ?? (options.length ? 'Your choice' : 'Message'),
        text: short ? words.slice(1) : words,
        actions,
        cancel,
        size: 'question',
      };
    }
    case 'reading':
      return { id, title: stripTags(screen.title ?? '') || 'Description', text, cancel: 'Close' };
    case 'text':
      return {
        id,
        title: stripTags(screen.title ?? '').replace(/:\s*$/, '') || 'Type an answer',
        text,
        input: {
          label: stripTags(screen.title ?? '') || 'Your answer',
          value: screen.value ?? '',
          ...(screen.numeric ? { numeric: true } : {}),
          ...(screen.max ? { maxLength: screen.max } : {}),
        },
        cancel: 'Cancel',
        size: 'question',
      };
    case 'list': {
      if (screen.beside) return null;
      // A menu without a title starts with its question.
      const { title, items: entries } = table(screen.title ?? textOf(text.shift() ?? ''), screen.items ?? []);
      const items = entries.map((item) => sheetItem(item, false));
      // Commands that are the list's entries by another name have the same keys (what to do with a vehicle).
      const actions = (screen.actions ?? [])
        .filter((action) => !action.key || !items.some((item) => item.key === action.key))
        .map((action) => sheetAction(action));
      const categories = screen.categories ?? [];
      if (categories.length > 1) {
        const at = screen.category ?? 0;
        const name = (i: number) => stripTags(categories[(i + categories.length) % categories.length]!);
        actions.push({ id: 'do:UILIST.LEFT', label: `‹ ${name(at - 1)}` });
        actions.push({ id: 'do:UILIST.RIGHT', label: `${name(at + 1)} ›` });
      }
      if (screen.find)
        actions.push({ id: `do:${FIND}`, label: screen.find.trim() ? `Find: ${screen.find}` : 'Find…' });
      const subtitle = [
        categories.length > 1 ? stripTags(categories[screen.category ?? 0]!) : '',
        stripTags(screen.footer ?? '').replace(/\n+/g, ' '),
      ].filter(Boolean);
      return {
        id,
        title: stripTags(title) || 'Choose',
        ...(subtitle.length ? { subtitle: subtitle.join(' · ') } : {}),
        text,
        items,
        select: 'one',
        ...(actions.length ? { actions } : {}),
        cancel,
      };
    }
    case 'items': {
      const many = !!screen.many;
      const own = byUse(
        ownActions(ui).filter(
          (action) =>
            !LIST_PLUMBING.has(action.id) &&
            !(!many && ON_ONE_ITEM.has(action.id)) &&
            !(action.id === 'RESET_FILTER' && !screen.find),
        ),
      );
      const confirm = many ? (ui.actions ?? []).find((action) => action.id === 'CONFIRM') : undefined;
      // "To drop x items, type a number before selecting": the page has steppers.
      const hints = many ? text.filter((line) => !/type a number/i.test(textOf(line))) : text;
      const marked = (screen.items ?? []).filter((item) => item.count).length;
      const stats = (screen.stats ?? []).map((line) =>
        // "Weight: 14.0/ 81.6 Volume: 2.5/46": columns, on the game's screen.
        stripTags(line)
          .replace(/\s+/g, ' ')
          .replace(/\/ /g, '/')
          .replace(/(\d) (?=[A-Z])/g, '$1 · ')
          .trim(),
      );
      return {
        id,
        title: stripTags(screen.title || screen.about || 'Items'),
        ...(stats.length ? { subtitle: stats.join(' · ') } : {}),
        text: hints,
        items: (screen.items ?? []).map((item) => sheetItem(item, many)),
        select: many ? 'many' : 'one',
        actions: [
          ...(confirm
            ? [sheetAction(confirm, { label: marked ? `Done (${marked} marked)` : 'Done', primary: true })]
            : []),
          ...own
            .slice(0, own.length > ITEM_BUTTONS ? ITEM_BUTTONS - 1 : ITEM_BUTTONS)
            .map((action) => sheetAction(action, { label: FIRST[action.id] ?? shortName(action, 24) })),
          ...(own.length > ITEM_BUTTONS ? [{ id: ALL_COMMANDS, label: 'All…' }] : []),
        ],
        cancel,
      };
    }
  }
}

/** Every command of the screen the game draws but its standing buttons, as a sheet of the page's own ("All…"). */
/** The sidebar, as ra_sidebar gives it: [[panel, [[label, text], ...]], ...], with colour tags. */
type SidebarPanels = [panel: string, entries: [label: string, text: string][]][];

/** A line's colours, without the blanks around it and the colon the sidebar writes after a label. */
function trimRuns(runs: TextRun[], end: RegExp): TextRun[] {
  const kept = runs.map((run) => ({ ...run }));
  while (kept.length && !kept[0]!.text.trimStart()) kept.shift();
  if (kept.length) kept[0]!.text = kept[0]!.text.trimStart();
  while (kept.length && !kept.at(-1)!.text.replace(end, '')) kept.pop();
  if (kept.length) kept.at(-1)!.text = kept.at(-1)!.text.replace(end, '');
  return kept;
}

/**
 * The game's sidebar as a dialog: the character's state and the place, by the
 * sidebar's own panels. A panel that says one thing needs no heading over it.
 */
export function statusSheet(json: string, name: string, id: string): GameSheet | null {
  let panels: SidebarPanels;
  try {
    panels = JSON.parse(json || '[]') as SidebarPanels;
  } catch {
    return null;
  }
  const facts = panels.map(([panel, entries]) => ({
    ...(entries.length > 1 ? { heading: stripTags(panel) } : {}),
    facts: entries.map(([label, text]) => ({
      ...(stripTags(label).trim() ? { label: trimRuns(runsOf(label), /[\s:]+$/) } : {}),
      value: text.includes('\n') ? runsOf(text) : trimRuns(runsOf(text), /\s+$/),
    })),
  }));
  if (!facts.length) return null;
  return {
    id,
    title: name || 'Your character',
    facts,
    actions: [{ id: 'player_data', label: 'Skills and traits', key: '@' }],
    cancel: 'Close',
    size: 'full',
  };
}

export function commandsSheet(ui: CddaUi, id: string): GameSheet {
  return {
    id,
    title: 'Commands here',
    items: ownActions(ui).map((action) => ({
      id: action.id,
      label: capital(stripTags(action.name ?? action.id)),
      ...(action.key ? { key: action.key } : {}),
    })),
    select: 'one',
    cancel: 'Close',
  };
}

/** The entries of a tab of the main menu, as a sheet of the page's own. */
export function tabSheet(tab: UiTab, id: string): GameSheet {
  return {
    id,
    title: tab.label,
    items: (tab.items ?? []).map((item) => ({ ...sheetItem(item, false), id: `${CHOOSE}${item.i}` })),
    select: 'one',
    cancel: 'Close',
  };
}

/** What an answer to a sheet is for the engine. */
export type EngineAnswer =
  | { call: 'action'; action: string }
  | { call: 'choice'; screen: number; index: number }
  | { call: 'count'; screen: number; index: number; count: number }
  | { call: 'text'; screen: number; text: string };

export function engineAnswer(ui: CddaUi | null, answer: GameSheetAnswer): EngineAnswer | null {
  const screen = ui?.screen;
  if (!ui || !screen) return null;
  switch (answer.type) {
    case 'cancel': {
      const action = screen.kind === 'question' && !has(ui, 'QUIT') ? 'ANY_INPUT' : wayOut(ui);
      return action ? { call: 'action', action } : null;
    }
    case 'text':
      return { call: 'text', screen: screen.id, text: answer.text };
    case 'item': {
      const index = Number(answer.id);
      return answer.count === undefined
        ? { call: 'choice', screen: screen.id, index }
        : { call: 'count', screen: screen.id, index, count: answer.count };
    }
    case 'action':
      if (answer.id.startsWith('choose:'))
        return { call: 'choice', screen: screen.id, index: Number(answer.id.slice(7)) };
      return answer.id.startsWith('do:') ? { call: 'action', action: answer.id.slice(3) } : null;
  }
}

// -- Touch buttons ------------------------------------------------------------

/** A command id for any of the game's actions, by its own id. */
export const DO = 'do:';
export const ALL_COMMANDS = 'ra:all-commands';
/** A command id for an entry of the screen on show, by the game's number for it. */
export const CHOOSE = 'choose:';
/** A command id that lists a tab of the main menu. */
export const TAB = 'tab:';

/** How the pad should work on this screen: in eight directions, along a menu, or not at all. */
export function padKind(ui: CddaUi): 'eight' | 'menu' | null {
  if (has(ui, 'LEFTUP')) return 'eight';
  return ARROWS.some((id) => has(ui, id)) || has(ui, 'PAGE_DOWN') || has(ui, 'UILIST.DOWN') ? 'menu' : null;
}

const button = (action: UiAction, label = FIRST[action.id] ?? shortName(action)): TouchAction => ({
  command: DO + action.id,
  label,
  // What aiming is for.
  ...(action.id === 'FIRE' ? { emphasis: 'primary' as const } : {}),
});

/** The main menu: a button for each of its tabs, the saved games (or a new one) first in reach. */
export function titleButtons(tabs: readonly UiTab[]): TouchAction[] {
  const first = tabs.find((tab) => tab.resume) ?? tabs.find((tab) => tab.items);
  const of = (tab: UiTab): TouchAction => {
    const only = tab.resume && tab.items?.length === 1 ? tab.items[0] : null;
    return {
      command: only ? `${CHOOSE}${only.i}` : tab.items ? `${TAB}${tab.i}` : `${CHOOSE}${tab.i}`,
      label: tab.label,
      ...(tab === first ? { emphasis: 'primary' as const, wide: true } : {}),
    };
  };
  const has = tabs.filter((tab) => tab !== first && tab.items);
  const rest = tabs.filter((tab) => tab !== first && !tab.items);
  return [...has, ...rest, ...(first ? [first] : [])].map(of);
}

/** Buttons for a screen as the game draws it: its own commands, the tabs, Back and OK. */
export function buttonsFor(ui: CddaUi, room = 4): TouchAction[] {
  const all = ownActions(ui);
  const own = byUse(all.filter((action) => !minor(action)));
  const shown = own.slice(0, all.length > room ? room - 1 : room);
  const back = WAYS_OUT.find((id) => has(ui, id));
  const ok = CONFIRMS.find((id) => has(ui, id));
  return [
    ...(has(ui, 'PREV_TAB') ? [{ command: `${DO}PREV_TAB`, label: '← Tab' }] : []),
    ...(has(ui, 'NEXT_TAB') ? [{ command: `${DO}NEXT_TAB`, label: 'Tab →' }] : []),
    ...shown.map((action) => button(action)),
    ...(all.length > shown.length ? [{ command: ALL_COMMANDS, label: 'All…' }] : []),
    ...(back ? [{ command: DO + back, label: 'Back' }] : []),
    ...(ok ? [{ command: DO + ok, label: 'OK', emphasis: 'primary' as const }] : []),
  ];
}
