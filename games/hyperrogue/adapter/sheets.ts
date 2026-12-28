// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * HyperRogue's own screens as the shell's sheets (docs/architecture/
 * game-api.md, "Sheets"), from what the game says is on top
 * (port/rogue-archive-web.cpp ra_screen): its menus line by line
 * (dialog::items), and the lists it draws itself (the world overview, the
 * high scores, pure tactics mode's lands, Orb Strategy mode's orbs). Answers
 * go back as what a click there does.
 *
 * Nothing here knows particular menus: a new menu upstream adds is a sheet
 * too. Screens where the map or a drawing matters (editors, colour pickers on
 * the map, geometry tools) stay as the game draws them (kind "drawn").
 */
import type {
  GameSheet,
  GameSheetAction,
  GameSheetAnswer,
  GameSheetItem,
  TextRun,
} from '@rogue-archive/game-api';

/** SDL's codes for the keys sent (checked where the port is compiled). */
export const KEY = {
  BACKSPACE: 8,
  RETURN: 13,
  ESCAPE: 27,
  F1: 1082,
  F5: 1086,
  F9: 1090,
  F10: 1091,
  HOME: 1098,
  PAGEDOWN: 1102,
  RIGHT: 1103,
  LEFT: 1104,
} as const;

/** One line of a menu, as the game listed it. */
export interface ScreenLine {
  t: 'title' | 'info' | 'help' | 'item' | 'big' | 'color' | 'break' | 'other';
  body?: string;
  value?: string;
  /** Upstream's code for the line; none for a line that does nothing. */
  key?: number;
  /** The key's name, as the game shows it. */
  name?: string;
  color?: string;
  swatch?: string;
  /** 1: listed, but the web build cannot do it. */
  off?: number;
}

export interface ScreenLand {
  id: number;
  name: string;
  color: string;
  open: number;
  here: number;
  treasure?: string;
  /** The overview's codes for help about the treasure and the orb. */
  treasureId?: number;
  orbId?: number;
  have?: number;
  best?: number;
  level?: number;
  orb?: string;
  orbs?: number;
  score?: number;
  factor?: number;
  runs?: number;
  needs?: number;
}

export interface ScreenScore {
  now: number;
  version: string;
  treasure: number;
  kills: number;
  turns: number;
  seconds: number;
  time: string;
  ended: number;
  date: string;
  where: string;
  mode: string;
}

export interface ScreenOrb {
  id: number;
  name: string;
  key: string;
  color: string;
  left: number;
  info: string;
  warning?: string;
}

/** The screen on top (ra_screen). */
export interface EngineScreen {
  kind:
    | 'map'
    | 'pending'
    | 'drawn'
    | 'log'
    | 'help'
    | 'quest'
    | 'dialog'
    | 'overview'
    | 'scores'
    | 'tactics'
    | 'orbs';
  depth: number;
  /** 0: the game insists on an answer. */
  exit?: number;
  items?: ScreenLine[];
  /** Being edited: a number (or formula), a text, a file name, a list's filter. */
  number?: { whole: number; now: string; min: string; max: string; default: string };
  text?: string;
  file?: string;
  filter?: string;
  /** Help: the guided tour's text about its current slide. */
  slide?: number;
  // The world overview.
  kills?: number;
  killTypes?: number;
  treasure?: number;
  hell?: number;
  hellOf?: number;
  hyperstone?: number;
  hyperstoneOf?: number;
  lands?: ScreenLand[];
  /** Pure tactics mode: the land being played (0: none). */
  playing?: number;
  scores?: ScreenScore[];
  total?: number;
  orbs?: ScreenOrb[];
  explaining?: number;
  mirroring?: number;
}

export type ScoreOrder = 'closest' | 'treasure' | 'kills' | 'turns' | 'latest';

/** What the sheets keep themselves, for the screen on show. */
export interface SheetUi {
  /** A value, name or filter is being typed (a card of its own, so the keyboard comes only when asked for). */
  typing: boolean;
  scores: ScoreOrder;
  /** The land chosen in the overview, while its help is on show. */
  land?: ScreenLand;
}

export const newUi = (screen?: EngineScreen): SheetUi => ({
  // "find a setting" is for typing what to find.
  typing: screen?.filter === '' && lines(screen).some((line) => /^find a setting$/i.test(line.body ?? '')),
  scores: 'closest',
});

export interface SheetState {
  /** The player can still move (false: caught). */
  canMove: boolean;
  casual: boolean;
  /** Casual mode: checkpoints made. */
  saves: number;
  tour: boolean;
  tourSlide: number;
  tourLast: boolean;
}

/** What an answer does: to the game, or to the sheet itself. */
export type SheetAct =
  | { type: 'choose'; index: number; key: number }
  | { type: 'key'; sym: number; uni: number }
  | { type: 'text'; text: string }
  | { type: 'ui'; ui: Partial<SheetUi> };

type Draft = Omit<GameSheet, 'id'>;

const lines = (screen: EngineScreen | undefined): ScreenLine[] => screen?.items ?? [];
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** Upstream's titles shout ("GAME OVER", "WARNING") or whisper ("special modes"). */
const titled = (text: string): string =>
  capital(/^[A-Z' !]+$/.test(text) && text.length > 3 ? text.toLowerCase() : text);
const keyName = (line: ScreenLine): string | undefined => line.name || undefined;

function coloured(text: string, color?: string): string | TextRun[] {
  return color ? [{ text, color }] : text;
}

/** Long texts as paragraphs. */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const trimmed = line.replace(/\s+$/, '');
    // One empty line between paragraphs, none at the ends.
    if (trimmed === '' && (out.length === 0 || out.at(-1) === '')) continue;
    out.push(trimmed);
  }
  while (out.at(-1) === '') out.pop();
  return out;
}

interface Row {
  line: ScreenLine;
  index: number;
  group?: string;
  notes: string[];
}

interface Menu {
  title: string;
  text: string[];
  rows: Row[];
  /** The line that goes back ("go back", "continue"). */
  back?: Row;
  help?: Row;
  /** "default value". */
  home?: Row;
  /** "choose" (Enter), in a file list. */
  enter?: Row;
}

/** Sorts a menu's lines: what is a title, text, a heading, a choice, or the way back. */
export function readMenu(screen: EngineScreen): Menu {
  const menu: Menu = { title: '', text: [], rows: [] };
  const typing = screen.number !== undefined || screen.text !== undefined;
  const escapes = lines(screen).some((line) => line.key === KEY.ESCAPE);
  let heading: string[] = [];
  let group: string | undefined;
  /** The big choice just above: the lines right under it describe it. */
  let described: Row | null = null;
  const lead = () => menu.rows.length === 0;
  lines(screen).forEach((line, index) => {
    const body = (line.body ?? '').trim();
    if (line.t === 'break') {
      described = null;
      group = undefined;
      return;
    }
    if (line.t === 'other' || body === '') return;
    if (line.t === 'title') {
      described = null;
      if (!menu.title && lead()) menu.title = titled(body);
      else heading = [body];
      return;
    }
    if (line.t === 'help') {
      // (What Less and More do.)
      if (screen.number && body.startsWith('You can scroll with arrow keys')) return;
      if (menu.text.length > 0) menu.text.push('');
      menu.text.push(...paragraphs(body));
      return;
    }
    if (line.key === undefined || line.t === 'info') {
      const note = line.value ? `${capital(body)}: ${line.value.trim()}` : body;
      if (described) described.notes.push(note);
      else if (lead()) menu.text.push(note);
      else heading.push(note);
      return;
    }
    const row: Row = { line, index, notes: [] };
    described = null;
    const { key } = line;
    if (
      key === KEY.ESCAPE ||
      // (With a line for Escape, Backspace is something else: the tour's previous slide.)
      (key === KEY.BACKSPACE && !escapes) ||
      (typing && key === KEY.RETURN)
    )
      menu.back ??= row;
    else if (key === KEY.F1) menu.help ??= row;
    else if (typing && key === KEY.HOME) menu.home = row;
    else if (screen.file !== undefined && key === KEY.RETURN) menu.enter = row;
    // The sheet has the device's own keyboard.
    else if (/^on-?screen keyboard$/i.test(body)) return;
    else {
      if (heading.length > 0) {
        const text = heading.join(' · ');
        if (text.length <= 90) group = capital(text);
        else menu.text.push(...heading);
        heading = [];
      }
      row.group = group;
      if (line.t === 'big') described = row;
      menu.rows.push(row);
    }
  });
  if (heading.length > 0) menu.text.push(...heading);
  // The first line of a number or a text is itself (the text with the game's cursor).
  if (typing) menu.text.shift();
  // A menu without a title: its first line says what it is.
  else if (!menu.title && menu.text.length > 0 && menu.text[0]!.length <= 40) menu.title = menu.text.shift()!;
  while (menu.text[0] === '') menu.text.shift();
  return menu;
}

/** "Are you sure?": nothing to choose but `y` and `n`. */
export function isQuestion(screen: EngineScreen): boolean {
  const keys = lines(screen).flatMap((line) => (line.t === 'item' || line.t === 'big' ? [line.key] : []));
  return keys.length === 2 && keys.includes(121) && keys.includes(110);
}

const rowId = (row: Row) => `line:${row.index}:${row.line.key}`;

function sheetRow(row: Row, names: boolean): GameSheetItem {
  const { line } = row;
  const body = (line.body ?? '').trim();
  const value = (line.value ?? '').trim();
  const detail: TextRun[] = [];
  if (line.swatch) detail.push({ text: '■ ', color: line.swatch }, { text: line.swatch });
  else if (value) detail.push({ text: value === 'ON' ? 'On' : value === 'OFF' ? 'Off' : value });
  for (const note of row.notes) detail.push({ text: `${detail.length > 0 ? ' · ' : ''}${note}` });
  return {
    id: rowId(row),
    ...(keyName(line) ? { key: keyName(line)! } : {}),
    label: coloured(names ? body : capital(body), line.color),
    ...(detail.length > 0 ? { detail } : {}),
    ...(row.group ? { group: row.group } : {}),
    ...(line.off ? { disabled: 'Not in the web version' } : {}),
  };
}

const action = (row: Row, label: string, extra: Partial<GameSheetAction> = {}): GameSheetAction => ({
  id: rowId(row),
  label,
  ...(keyName(row.line) ? { key: keyName(row.line)! } : {}),
  ...extra,
});

/** A card for typing, over the screen it belongs to. */
function typingSheet(
  title: string,
  label: string,
  value: string,
  extra: Partial<Draft['input']> = {},
): Draft {
  return {
    title,
    input: { label, value, ...extra },
    cancel: 'Back',
    size: 'question',
  };
}

function numberSheet(menu: Menu, screen: EngineScreen, ui: SheetUi): Draft {
  const { now, min, max, default: usual } = screen.number!;
  const title = menu.title || 'Value';
  if (ui.typing)
    return typingSheet(title, 'New value', now, {
      suggestions: [...new Set([min, usual, max])],
      submit: 'Set',
    });
  return {
    title,
    subtitle: `Now ${now} · from ${min} to ${max}`,
    text: menu.text,
    items: menu.rows.map((row) => sheetRow(row, false)),
    actions: [
      { id: 'less', label: 'Less', key: '←' },
      { id: 'more', label: 'More', key: '→' },
      ...(menu.home ? [action(menu.home, `Default (${usual})`)] : []),
      { id: 'type', label: 'Type a value…' },
      // Its help is about what can be typed: formulas, and values that move.
      ...(menu.help ? [action(menu.help, 'Formulas')] : []),
    ],
    cancel: 'Done',
    size: 'question',
  };
}

function menuSheet(screen: EngineScreen, state: SheetState, ui: SheetUi): Draft {
  const menu = readMenu(screen);
  if (screen.number) return numberSheet(menu, screen, ui);
  if (screen.text !== undefined)
    return {
      ...typingSheet(menu.title || 'Text', menu.title || 'Text', screen.text, { submit: 'OK' }),
      text: menu.text,
      items: menu.rows.map((row) => sheetRow(row, false)),
    };

  if (isQuestion(screen)) {
    const yes = menu.rows.find((row) => row.line.key === 121)!;
    const ends = menu.text.some((text) => /will (end|exit)|without saving|cheat mode/i.test(text));
    return {
      title: menu.title || 'Are you sure?',
      text: menu.text,
      actions: [action(yes, 'Yes', ends ? { destructive: true } : { primary: true })],
      cancel: 'No',
      size: 'question',
    };
  }

  const file = screen.file !== undefined;
  if (ui.typing && file)
    return typingSheet(menu.title || 'File', 'File name', screen.file!, { submit: 'Set' });
  if (ui.typing && screen.filter !== undefined)
    return typingSheet(menu.title, 'Search for', screen.filter, { submit: 'Search' });

  const actions: GameSheetAction[] = [];
  let rows = menu.rows;
  if (screen.kind === 'quest' && !state.canMove) {
    // Caught: going on is what the player wants now. (The tour teleports out of it.)
    const goesOn = (line: ScreenLine): string | undefined =>
      state.tour
        ? line.key === 52
          ? 'Teleport away'
          : undefined
        : line.key === KEY.F9 && state.casual && state.saves > 0
          ? 'Load checkpoint'
          : line.key === KEY.F5
            ? 'New game'
            : undefined;
    const lead = rows.filter((row) => goesOn(row.line) !== undefined);
    rows = rows.filter((row) => !lead.includes(row));
    for (const row of lead)
      actions.push(action(row, goesOn(row.line)!, { primary: lead.length === 1 || row.line.key === KEY.F9 }));
  }
  if (file) {
    actions.push({ id: 'type', label: 'File name…' });
    if (menu.enter)
      actions.push(action(menu.enter, capital(menu.enter.line.body ?? 'choose'), { primary: true }));
  }
  if (screen.filter !== undefined) actions.push(...filterActions(screen.filter));
  if (screen.kind === 'help' && state.tour && screen.slide) {
    if (state.tourSlide > 0) actions.push({ id: 'previous', label: 'Previous slide', key: 'Backspace' });
    if (!state.tourLast) actions.push({ id: 'next', label: 'Next slide', key: 'PgDn' });
  }
  // A land's help leaves out what its treasure and its orb do; the overview has that too.
  if (screen.kind === 'help' && ui.land)
    for (const [id, name] of [
      [ui.land.treasureId, ui.land.treasure],
      [ui.land.orbId, ui.land.orb],
    ] as const)
      if (id && name) actions.push({ id: `about:${id}`, label: name });
  if (menu.help) actions.push(action(menu.help, 'Help'));

  const length = menu.text.reduce((sum, text) => sum + text.length, 0);
  const text = file && menu.text[0] === screen.file ? menu.text.slice(1) : menu.text;
  return {
    title: menu.title || (screen.kind === 'help' ? 'Help' : 'HyperRogue'),
    ...(file ? { subtitle: screen.file } : screen.filter ? { subtitle: `Only with "${screen.filter}"` } : {}),
    ...(text.length > 0 ? { text } : {}),
    ...(rows.length > 0 ? { items: rows.map((row) => sheetRow(row, file)), select: 'one' as const } : {}),
    ...(actions.length > 0 ? { actions } : {}),
    cancel: screen.exit === 0 ? null : backLabel(screen, menu, state),
    size: rows.length <= 2 && length < 320 ? 'question' : 'list',
  };
}

function backLabel(screen: EngineScreen, menu: Menu, state: SheetState): string {
  if (screen.kind === 'help') return state.tour && screen.slide ? 'Play' : 'Close';
  if (screen.kind === 'quest' && !state.canMove) return 'Look at the map';
  const label = capital((menu.back?.line.body ?? '').trim());
  return !label || label === 'Go back' ? 'Back' : label;
}

function filterActions(filter: string): GameSheetAction[] {
  return [{ id: 'type', label: 'Search…' }, ...(filter ? [{ id: 'all', label: 'Show all' }] : [])];
}

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

function overviewSheet(screen: EngineScreen, ui: SheetUi): Draft {
  if (ui.typing)
    return typingSheet('World overview', 'Search for', screen.filter ?? '', { submit: 'Search' });
  const lands = screen.lands ?? [];
  const row = (land: ScreenLand): GameSheetItem => {
    const detail: TextRun[] = [];
    if (land.treasure) {
      const level = land.level ?? 0;
      detail.push({
        text: `${land.have} ${land.treasure}`,
        // Upstream's marks: its orb appears elsewhere from 10, and more often from 25.
        ...(level >= 25 ? { color: '#ffd500' } : level >= 10 ? { color: '#00d500' } : {}),
      });
      if (land.best) detail.push({ text: ` (best ${land.best})` });
    }
    if (land.orb)
      detail.push({
        text: `${detail.length > 0 ? ' · ' : ''}${land.orb}${land.orbs ? ` (${land.orbs})` : ''}`,
      });
    return {
      id: `code:${land.id}`,
      label: coloured(land.name, land.open ? land.color : undefined),
      ...(detail.length > 0 ? { detail } : {}),
      group: land.open ? 'Lands' : 'Not open yet',
      ...(land.here ? { current: true } : {}),
    };
  };
  const quest =
    screen.hyperstone !== undefined
      ? `Hyperstone Quest ${screen.hyperstone}/${screen.hyperstoneOf}`
      : screen.hell !== undefined
        ? `Lands for Hell ${screen.hell}/${screen.hellOf}`
        : '';
  return {
    title: 'World overview',
    subtitle: [
      `Treasure ${screen.treasure ?? 0}`,
      `${plural(screen.kills ?? 0, 'kill')} (${plural(screen.killTypes ?? 0, 'kind')})`,
      quest,
      screen.filter ? `only with "${screen.filter}"` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    items: [...lands.filter((land) => land.open), ...lands.filter((land) => !land.open)].map(row),
    select: 'one',
    // No help: upstream's F1 here opens the 82nd land's (the key and the land have the same code).
    actions: filterActions(screen.filter ?? ''),
    cancel: 'Back',
  };
}

function tacticsSheet(screen: EngineScreen, ui: SheetUi): Draft {
  if (ui.typing)
    return typingSheet('Pure tactics mode', 'Search for', screen.filter ?? '', { submit: 'Search' });
  const lands = screen.lands ?? [];
  const row = (land: ScreenLand): GameSheetItem => ({
    id: `code:${land.id}`,
    label: coloured(land.name, land.open ? land.color : undefined),
    ...(land.open
      ? {
          detail: `Score ${land.score} ×${land.factor}, over ${plural(land.runs ?? 0, 'game')} in a row${land.best ? ` · best game ${land.best}` : ''}`,
        }
      : { disabled: `Collect ${land.needs}x ${land.treasure} to unlock` }),
    group: land.open ? 'Lands' : 'Locked',
    ...(land.here ? { current: true } : {}),
  });
  return {
    title: 'Pure tactics mode',
    subtitle: screen.filter
      ? `Only with "${screen.filter}"`
      : 'Choose a land to play a series of short games in it.',
    items: [...lands.filter((land) => land.open), ...lands.filter((land) => !land.open)].map(row),
    select: 'one',
    actions: [
      ...filterActions(screen.filter ?? ''),
      ...(screen.playing ? [{ id: 'leave-mode', label: 'Leave this mode', key: '0' }] : []),
      { id: 'help', label: 'Help', key: 'F1' },
    ],
    cancel: 'Back',
  };
}

const ORDERS: { order: ScoreOrder; label: string }[] = [
  { order: 'closest', label: 'games like this one first' },
  { order: 'treasure', label: 'most treasure first' },
  { order: 'kills', label: 'most kills first' },
  { order: 'turns', label: 'longest first' },
  { order: 'latest', label: 'latest first' },
];

function sorted(scores: readonly ScreenScore[], order: ScoreOrder): ScreenScore[] {
  const by: Record<ScoreOrder, (score: ScreenScore) => number> = {
    closest: () => 0,
    treasure: (score) => score.treasure,
    kills: (score) => score.kills,
    turns: (score) => score.turns,
    latest: (score) => (score.now ? Infinity : score.ended),
  };
  const value = by[order];
  // (Infinity minus itself is not a number: the game in progress is only one.)
  return [...scores].sort((a, b) => (value(a) === value(b) ? 0 : value(b) - value(a)));
}

function scoresSheet(screen: EngineScreen, ui: SheetUi): Draft {
  const scores = screen.scores ?? [];
  const at = ORDERS.findIndex(({ order }) => order === ui.scores);
  const next = ORDERS[(at + 1) % ORDERS.length]!;
  return {
    title: 'High scores',
    subtitle: `${plural(screen.total ?? scores.length, 'game')} on this device, ${ORDERS[at]!.label}`,
    items: sorted(scores, ui.scores).map((score, i) => ({
      id: `score:${i}`,
      key: String(i + 1),
      label: `${score.treasure} $$$, ${plural(score.kills, 'kill')}${score.now ? ' (this game)' : ''}`,
      detail: [
        capital(score.where.trim()),
        `${plural(score.turns, 'turn')}, ${score.time}`,
        score.date,
        score.mode,
      ]
        .filter(Boolean)
        .join(' · '),
      ...(score.now ? { current: true } : {}),
    })),
    select: 'none',
    actions: [{ id: `order:${next.order}`, label: `Sort: ${next.label}` }],
    cancel: 'Back',
  };
}

function orbsSheet(screen: EngineScreen): Draft {
  const explaining = screen.explaining === 1;
  const none = (screen.orbs ?? []).length === 0;
  return {
    title: screen.mirroring ? 'Mirror which orb?' : explaining ? 'Read about an orb' : 'Use an orb',
    ...(none ? { text: ['No orbs yet: collecting treasure gives you their powers.'] } : {}),
    items: (screen.orbs ?? []).map((orb) => ({
      id: `code:${orb.id}`,
      key: orb.key,
      label: coloured(orb.name, orb.left > 0 ? orb.color : undefined),
      detail: [orb.info, orb.warning].filter(Boolean).join(' · '),
      ...(orb.left > 0 || explaining ? {} : { disabled: 'None left' }),
    })),
    select: 'one',
    actions: [
      ...(none ? [] : [{ id: 'explain', label: explaining ? 'Use orbs' : 'What they do…', key: '2' }]),
      { id: 'help', label: 'Help', key: 'F1' },
    ],
    cancel: screen.mirroring ? 'Cancel' : 'Back to the game',
  };
}

/** The sheet for the screen on top, without its id; null: none (the map, or a screen the game draws). */
export function sheetFor(screen: EngineScreen, state: SheetState, ui: SheetUi): Draft | null {
  switch (screen.kind) {
    case 'help':
    case 'quest':
    case 'dialog':
      return menuSheet(screen, state, ui);
    case 'overview':
      return overviewSheet(screen, ui);
    case 'tactics':
      return tacticsSheet(screen, ui);
    case 'scores':
      return scoresSheet(screen, ui);
    case 'orbs':
      return orbsSheet(screen);
    default:
      return null;
  }
}

const key = (sym: number, uni = sym): SheetAct => ({ type: 'key', sym, uni });

/** Actions of the sheets that are a key of the game's. */
const ACTION_KEYS: Record<string, SheetAct> = {
  less: key(KEY.LEFT, 0),
  more: key(KEY.RIGHT, 0),
  help: key(KEY.F1, 0),
  next: key(KEY.PAGEDOWN, 0),
  previous: key(KEY.BACKSPACE),
  // '2' and '0'.
  explain: key(50),
  'leave-mode': key(48),
};

/** What an answer to the sheet for `screen` does, in order. */
export function answerTo(screen: EngineScreen, ui: SheetUi, answer: GameSheetAnswer): SheetAct[] {
  if (answer.type === 'cancel') {
    // The typing card belongs to the sheet: going back shows the screen again.
    if (ui.typing) return [{ type: 'ui', ui: { typing: false } }];
    if (isQuestion(screen))
      return [{ type: 'choose', index: lines(screen).findIndex((line) => line.key === 110), key: 110 }];
    return [key(KEY.ESCAPE)];
  }
  if (answer.type === 'text') {
    const typed: SheetAct = { type: 'text', text: answer.text };
    // A text ends with Enter; a value, name or filter goes back to its screen.
    return screen.text !== undefined
      ? [typed, key(KEY.RETURN)]
      : [typed, { type: 'ui', ui: { typing: false } }];
  }
  const { id } = answer;
  const line = /^line:(\d+):(\d+)$/.exec(id);
  if (line) return [{ type: 'choose', index: Number(line[1]), key: Number(line[2]) }];
  const code = /^code:(\d+)$/.exec(id);
  const land = code && screen.lands?.find((entry) => entry.id === Number(code[1]));
  const about = /^about:(\d+)$/.exec(id);
  // From a land's help back to the overview, which opens the other one.
  if (about) return [key(KEY.ESCAPE), key(0, Number(about[1])), { type: 'ui', ui: { land: undefined } }];
  // A code of upstream's for something it drew: sent as a character, so it is not taken for a key.
  if (code)
    return [
      key(Number(code[1]) >= 1000 ? 0 : Number(code[1]), Number(code[1])),
      ...(land && screen.kind === 'overview' ? [{ type: 'ui', ui: { land } } as const] : []),
    ];
  if (id === 'type') return [{ type: 'ui', ui: { typing: true } }];
  if (id === 'all') return [{ type: 'text', text: '' }];
  const order = /^order:(\w+)$/.exec(id);
  if (order) return [{ type: 'ui', ui: { scores: order[1] as ScoreOrder } }];
  const act = ACTION_KEYS[id];
  return act ? [act] : [];
}

/** Screens and cards that differ in this are different sheets (GameSheet.id). */
export function sheetKey(screen: EngineScreen, ui: SheetUi, title: string): string {
  return `${screen.depth} ${screen.kind} ${ui.typing ? 'typing ' : ''}${title}`;
}
