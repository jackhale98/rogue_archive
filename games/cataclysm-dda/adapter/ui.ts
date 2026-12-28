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

export interface UiScreen {
  id: number;
  kind: 'list' | 'question' | 'text' | 'items' | 'reading';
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
    result.push(/^\s*-{2,}\s*$/.test(plain) ? '' : line.some((run) => run.color) ? line : plain);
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
  return result;
}

const textOf = (line: string | readonly TextRun[]) =>
  typeof line === 'string' ? line : line.map((run) => run.text).join('');

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** An action's name, short enough for a button on the dock. */
export function shortName(action: UiAction): string {
  let name = stripTags(action.name ?? action.id)
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/^(?:Toggle|Display|View|Open|Go to|Move to|Switch(?: to)?|Show\/hide)\s+(?=\S)/i, '')
    .replace(/^the\s+/i, '')
    .trim();
  const words = name.split(/\s+/);
  while (words.length > 1 && words.join(' ').length > 14) words.pop();
  // "Mark with", "Scroll to the" read as cut off.
  while (words.length > 1 && /^(?:a|an|the|to|of|with|for|in|on|and|or|from|your)$/i.test(words.at(-1)!))
    words.pop();
  name = words.join(' ');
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
/** Shown as Back, OK and the tabs. */
const STANDARD = new Set(['QUIT', 'CONFIRM', 'NEXT_TAB', 'PREV_TAB']);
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

/** Every action of upstream's named here (checked by tests/conformance/key-coverage.ts). */
export const NAMED_ACTIONS: readonly string[] = [
  ...new Set([
    ...MOVING,
    ...STANDARD,
    ...LIST_PLUMBING,
    ...ON_ONE_ITEM,
    'UILIST.QUIT',
    'TEXT.QUIT',
    'UILIST.FILTER',
  ]),
];

/** The screen's own commands, without the ways to move around it. */
export function ownActions(ui: CddaUi): UiAction[] {
  return (ui.actions ?? []).filter((action) => !MOVING.has(action.id) && !STANDARD.has(action.id));
}

const has = (ui: CddaUi, id: string) => (ui.actions ?? []).some((action) => action.id === id);

/** The game's way out of what it shows: the action its Escape stands for. */
export function wayOut(ui: CddaUi): string | null {
  for (const id of ['QUIT', 'UILIST.QUIT', 'TEXT.QUIT', 'ANY_INPUT']) if (has(ui, id)) return id;
  return null;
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

/** The game's screen as a sheet; null for what stays as the game draws it. */
export function sheetFor(ui: CddaUi | null): GameSheet | null {
  const screen = ui?.screen;
  if (!ui || !screen) return null;
  const id = `cdda:${screen.id}`;
  const text = lines(screen.text);
  const cancel = screen.insists ? null : 'Back';
  switch (screen.kind) {
    case 'question': {
      const options = screen.items ?? [];
      const yes = options.some((option) => option.id === 'YES');
      const actions: GameSheetAction[] = options
        // Its Escape is the sheet's own way out.
        .filter((option) => screen.insists || option.id !== 'QUIT')
        .map((option) => ({
          id: `choose:${option.i}`,
          label: capital(stripTags(option.label ?? option.id ?? '')),
          ...(option.key ? { key: option.key } : {}),
          ...((yes ? option.id === 'YES' : option.current) ? { primary: true } : {}),
        }));
      // A message box closes with any key: anywhere, here.
      const cancel = !options.length ? 'Continue' : screen.insists ? null : 'Cancel';
      // The question itself is the heading, unless it is a long text.
      const heading = text[0] && textOf(text[0]);
      const short = heading && heading.length <= 90 ? heading : null;
      return {
        id,
        title: short ?? (options.length ? 'Your choice' : 'Message'),
        text: short ? text.slice(1) : text,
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
      const items = (screen.items ?? []).map((item) => sheetItem(item, false));
      const actions = (screen.actions ?? []).map((action) => sheetAction(action));
      const categories = screen.categories ?? [];
      if (categories.length > 1) {
        const at = screen.category ?? 0;
        const name = (i: number) => stripTags(categories[(i + categories.length) % categories.length]!);
        actions.push({ id: 'do:UILIST.LEFT', label: `‹ ${name(at - 1)}` });
        actions.push({ id: 'do:UILIST.RIGHT', label: `${name(at + 1)} ›` });
      }
      if (screen.find)
        actions.push({ id: `do:${FIND}`, label: screen.find.trim() ? `Find: ${screen.find}` : 'Find…' });
      // A menu without a title starts with its question.
      const title = screen.title ?? textOf(text.shift() ?? '');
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
      const own = ownActions(ui).filter(
        (action) =>
          !LIST_PLUMBING.has(action.id) &&
          !(!many && ON_ONE_ITEM.has(action.id)) &&
          !(action.id === 'RESET_FILTER' && !screen.find),
      );
      const confirm = many ? (ui.actions ?? []).find((action) => action.id === 'CONFIRM') : undefined;
      const marked = (screen.items ?? []).filter((item) => item.count).length;
      const stats = (screen.stats ?? []).map((line) => stripTags(line).replace(/\s+/g, ' ').trim());
      return {
        id,
        title: stripTags(screen.title || screen.about || 'Items'),
        ...(stats.length ? { subtitle: stats.join(' · ') } : {}),
        text,
        items: (screen.items ?? []).map((item) => sheetItem(item, many)),
        select: many ? 'many' : 'one',
        actions: [
          ...(confirm
            ? [sheetAction(confirm, { label: marked ? `Done (${marked} marked)` : 'Done', primary: true })]
            : []),
          ...own.map((action) => sheetAction(action, { label: capital(shortName(action)) })),
        ],
        cancel,
      };
    }
  }
}

/** Every command of the screen the game draws, as a sheet of the page's own ("All commands"). */
export function commandsSheet(ui: CddaUi, id: string): GameSheet {
  return {
    id,
    title: 'Commands here',
    items: (ui.actions ?? [])
      .filter((action) => !MOVING.has(action.id))
      .map((action) => ({
        id: action.id,
        label: capital(stripTags(action.name ?? action.id)),
        ...(action.key ? { key: action.key } : {}),
      })),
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

/** How the pad should work on this screen: in eight directions, along a menu, or not at all. */
export function padKind(ui: CddaUi): 'eight' | 'menu' | null {
  if (has(ui, 'LEFTUP')) return 'eight';
  return ARROWS.some((id) => has(ui, id)) || has(ui, 'PAGE_DOWN') || has(ui, 'UILIST.DOWN') ? 'menu' : null;
}

const button = (action: UiAction, label = shortName(action)): TouchAction => ({
  command: DO + action.id,
  label,
});

/** Buttons for a screen as the game draws it: its own commands, the tabs, Back and OK. */
export function buttonsFor(ui: CddaUi, room = 4): TouchAction[] {
  const own = ownActions(ui);
  const shown = own.slice(0, own.length > room ? room - 1 : room);
  return [
    ...(has(ui, 'PREV_TAB') ? [{ command: `${DO}PREV_TAB`, label: '← Tab' }] : []),
    ...(has(ui, 'NEXT_TAB') ? [{ command: `${DO}NEXT_TAB`, label: 'Tab →' }] : []),
    ...shown.map((action) => button(action)),
    ...(own.length > shown.length ? [{ command: ALL_COMMANDS, label: 'All…' }] : []),
    ...(has(ui, 'QUIT') ? [{ command: `${DO}QUIT`, label: 'Back' }] : []),
    ...(has(ui, 'CONFIRM') ? [{ command: `${DO}CONFIRM`, label: 'OK', emphasis: 'primary' as const }] : []),
  ];
}
