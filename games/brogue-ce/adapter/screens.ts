// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What Brogue is asking or showing, as port/rogue-archive-screens.c describes
 * it at every wait, and the dialogs made from it.
 *
 * The description comes from Brogue's own data (the pack, an item's details,
 * the question asked, the tables of discoveries), so lists are whole and every
 * choice has its key. An answer becomes the keys and clicks Brogue reads;
 * Brogue decides what follows.
 */
import type { GameSheet, GameSheetAction, GameSheetAnswer, GameSheetItem } from '@rogue-archive/game-api';
import { EventType, Key, SAVE_VERSIONS } from './constants.ts';
import { BROGUE_COMMANDS, click } from './input.ts';
import type { BrogueEventTuple } from './protocol.ts';

export interface PackItem {
  /** Its inventory letter. */
  key: string;
  name: string;
  type: string;
  used?: 'in hand' | 'worn';
  /** Made for throwing: darts, javelins. */
  thrown?: boolean;
  /** Detected magic: 1 good, -1 bad, 0 none. */
  magic?: number;
  /** It can answer the question. */
  suits?: boolean;
}

export interface ScreenButton {
  /** Brogue's hotkey (0: none; it is clicked). */
  key: number;
  x: number;
  y: number;
  text: string;
}

interface Feat {
  state: 'open' | 'achieved' | 'failed';
  name: string;
  text: string;
}

export interface Effect {
  id: number;
  name: string;
  left: number;
  max: number;
}

/** Effects a player is glad of; the others (upstream statusEffectCatalog) are trouble. */
export const GOOD_EFFECTS = new Set([
  'Donning Armor',
  'Telepathic',
  'Levitating',
  'Hasted',
  'Immune to Fire',
  'Shielded',
  'Invisible',
]);
/** Those worth counting down: something happens to the player when they end. */
export const COUNTED_EFFECTS = new Set(['Levitating', 'Immune to Fire', 'Telepathic', 'Hasted', 'Darkened']);

/** What the player can see for himself on the map, worked out by Brogue. */
export interface Situation {
  effects?: Effect[];
  /** What Explore would do: go on, nothing (all explored), or refuse and why. */
  explore?: 'more' | 'done' | 'dark' | 'confused' | 'trapped';
  /** The Amulet of Yendor is in the pack: the way is up. */
  amulet?: boolean;
  /** What Swap would put in hand or on. */
  swap?: string;
  /** A shackled monster next to the player, and Brogue's direction to it. */
  captive?: string;
  captiveDir?: number;
  /** Where the key in the pack fits (map coordinates), once the player has seen it. */
  lock?: { x: number; y: number };
  /** The pack holds a staff, wand, charm, potion or scroll. */
  usable?: boolean;
  /** Letter of an unidentified potion known to be harmful. */
  harmful?: string;
}

export type BrogueScreen =
  | ({ kind: 'map' } & Situation)
  | { kind: 'target' }
  | ({ serial: number } & (
      | { kind: 'more' | 'page' | 'grave' | 'archive' | 'help' }
      | { kind: 'notice' | 'alert' | 'confirm'; text: string }
      | { kind: 'inventory'; prompt?: string; actions?: boolean; room: number; pack: PackItem[] }
      | ({ kind: 'item'; text: string; buttons: ScreenButton[] } & PackItem)
      | { kind: 'choice'; text?: string; buttons: ScreenButton[] }
      | {
          kind: 'text';
          prompt: string;
          value: string;
          suffix: string;
          max: number;
          numbers?: boolean;
          file?: boolean;
        }
      | { kind: 'letter'; of?: string; pack: PackItem[] }
      | { kind: 'files'; prompt: string; suffix: string }
      | {
          kind: 'discoveries';
          kinds: {
            type: string;
            name: string;
            known?: boolean;
            text?: string;
            percent?: number;
            magic: number;
          }[];
        }
      | { kind: 'feats'; feats: Feat[] }
      | { kind: 'scores'; newest?: number; scores: { score: number; date: string; text: string }[] }
      | { kind: 'stats'; runs: RunRecord[] }
      | {
          kind: 'death';
          killer: string;
          phrase?: boolean;
          depth: number;
          deepest: number;
          turns: number;
          gold: number;
          treasure?: boolean;
          amulet?: boolean;
          feats: Feat[];
        }
      | {
          kind: 'victory';
          super?: boolean;
          page: number;
          gold?: number;
          total?: number;
          items?: (PackItem & { title?: string; value: number })[];
          feats?: Feat[];
        }
    ));

/** A finished game in Brogue's history: result, score, gold, lumenstones, turns, deepest level. */
export type RunRecord = [string, number, number, number, number, number];

/** A save or recording, from its name, date and 36-byte header. */
export interface SavedGame {
  path: string;
  name: string;
  /** The game in progress, which Brogue keeps by itself. */
  inProgress: boolean;
  modifiedAt: number;
  variant: string | null;
  /** The version it was made with ("1.16.0"). */
  version: string;
  /** Brogue opens saves of its own minor version only. */
  opens: boolean;
  mode: 'normal' | 'wizard' | 'easy';
  seed: string;
  turns: number;
  deepest: number;
}

const HEADER_BYTES = 36;
const VARIANTS: Record<string, string> = { CE: 'Brogue', RB: 'Rapid Brogue', BB: 'Bullet Brogue' };
const MODES = ['normal', 'wizard', 'easy'] as const;

/** Reads a save's header (Recordings.c writeHeaderInfo): version, mode, seed, turns, deepest level. */
export function readSavedGame(path: string, header: Uint8Array, modifiedAt: number): SavedGame {
  const number = (at: number, length: number) => {
    let value = 0n;
    for (let i = 0; i < length; i++) value = value * 256n + BigInt(header[at + i] ?? 0);
    return value;
  };
  const name = path.replace(/\.brogue(save|rec)$/, '');
  const version = String.fromCharCode(...header.subarray(0, 15)).replace(/\0.*$/s, '');
  const whole = header.length >= HEADER_BYTES;
  const ours = SAVE_VERSIONS[version.slice(0, 2)];
  return {
    path,
    name,
    inProgress: path.endsWith('.broguesave') && /^LastGame( \(\d+\))?$/.test(name),
    modifiedAt,
    variant: whole ? (VARIANTS[version.slice(0, 2)] ?? null) : null,
    version: version.slice(3),
    opens: !whole || !ours || version.slice(3).startsWith(`${ours}.`),
    mode: MODES[header[15] ?? 0] ?? 'normal',
    seed: number(16, 8).toString(),
    turns: Number(number(24, 4)),
    deepest: Number(number(28, 4)),
  };
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** "Depth 3 · 1,204 turns · Rapid Brogue · Dec 28, 10:12" */
export function describeSavedGame(game: SavedGame): string {
  const date = new Date(game.modifiedAt).toLocaleString('en', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return [
    ...(game.deepest > 0 ? [`Depth ${game.deepest}`, plural(game.turns, 'turn')] : []),
    ...(game.variant && game.variant !== 'Brogue' ? [game.variant] : []),
    ...(game.mode !== 'normal' ? [game.mode === 'easy' ? 'Easy' : 'Wizard'] : []),
    date,
    ...(game.opens ? [] : [`made with ${game.version}, which this version can't open`]),
  ].join(' · ');
}

/** The saves of one kind, newest first, as Brogue lists them. */
export const savedGames = (files: readonly SavedGame[], suffix: string): SavedGame[] =>
  files.filter((file) => file.path.endsWith(suffix)).sort((a, b) => b.modifiedAt - a.modifiedAt);

/** The game to go on with: the one saved last, by the player or by Brogue, that this version opens. */
export const gameToContinue = (files: readonly SavedGame[]): SavedGame | null =>
  savedGames(files, '.broguesave').find((file) => file.turns > 0 && file.opens) ?? null;

/** A dialog's own state while Brogue keeps asking the same thing: the next item is to be looked at, not chosen. */
export interface SheetView {
  serial: number;
  details?: boolean;
}

export type SheetResult =
  | { view: SheetView }
  | {
      events: BrogueEventTuple[];
      /** The file for Brogue's file question. */
      file?: string;
      /** A command to give once the page is closed. */
      command?: string;
    }
  | null;

const key = (code: number, shift = false): BrogueEventTuple => [
  EventType.KEYSTROKE,
  code,
  0,
  0,
  shift ? 1 : 0,
];
const letter = (char: string, shift = false) => key(char.charCodeAt(0), shift);
const ESCAPE = key(Key.ESCAPE);
const SPACE = letter(' ');
const RETURN = key(Key.RETURN);

export interface Confirmation {
  yes: string;
  no: string;
  /** Going on can hurt or lose something: the way back is highlighted. */
  danger: boolean;
}

/** Brogue's yes/no questions, with answers that say what they do (all confirm() calls upstream). */
const CONFIRMATIONS: [RegExp, string, string?, boolean?][] = [
  [/^Venture into flame/, 'Into the fire', 'Stay'],
  [/^Venture into dangerous gas/, 'Into the gas', 'Stay'],
  [/^Risk stumbling into lava/, 'Risk it', 'Stay'],
  [/^Dive into the depths/, 'Jump', 'Stay'],
  [/^Step onto the pressure plate/, 'Step on it', 'Stay'],
  [/^Degrade your /, 'Attack', "Don't"],
  [/^Are you sure you want to attack /, 'Attack', "Don't"],
  [/^Free the captive /, 'Free', 'Leave', false],
  [/^Are you sure you want to throw your /, 'Throw', "Don't"],
  [/^Blink across lava/, 'Blink', "Don't"],
  [/^You're not hungry enough/, 'Eat', 'Keep it'],
  [/^Really read /, 'Read', "Don't"],
  [/^Really drink /, 'Drink', "Don't"],
  [/^Inscribe this particular item/, 'This one', 'All of its kind', false],
  [/^Save this game and exit/, 'Save', 'Keep playing', false],
  [/^Quit and abandon this game/, 'Abandon game', 'Keep playing'],
  [/^End this game and begin a new game/, 'New game', 'Keep playing'],
  [/^Turn on autopilot/, 'Turn on', "Don't", false],
  [/^Reset recent stats/, 'Reset', 'Keep them'],
  [/^File of that name already exists/, 'Overwrite', 'Other name'],
  [/^Rewind\?/, 'Rewind', "Don't", false],
  [/^Close recording and begin a new game/, 'New game', 'Keep watching', false],
  [/^Make the .* your ally/, 'Ally', 'Enemy', false],
  [/^Identify the item\?/, 'Identify', "Don't", false],
  [/^Succumb to demonic temptation/, 'Easy Mode', 'Resist'],
];

export function confirmation(text: string): Confirmation {
  const found = CONFIRMATIONS.find(([pattern]) => pattern.test(text));
  return { yes: found?.[1] ?? 'Yes', no: found?.[2] ?? 'No', danger: found?.[3] ?? true };
}
/** For the drift check: every question the page has its own answers for. */
export const KNOWN_CONFIRMATIONS = CONFIRMATIONS.map(([pattern]) => pattern);

/** Command ids for the keys of an item's buttons (IO.c printCarriedItemDetails). */
const ITEM_COMMANDS: Record<string, string> = {
  a: 'apply',
  e: 'equip',
  r: 'unequip',
  d: 'drop',
  t: 'throw',
  c: 'call',
  R: 'relabel',
};
const APPLY_LABELS: Record<string, string> = {
  food: 'Eat',
  potion: 'Drink',
  scroll: 'Read',
  staff: 'Use',
  wand: 'Use',
  charm: 'Use',
};

/** The commands Brogue offers with an item's details. */
export const itemCommands = (screen: Extract<BrogueScreen, { kind: 'item' }>): string[] =>
  screen.buttons.flatMap((button) => ITEM_COMMANDS[String.fromCharCode(button.key)] ?? []);

const forThrowing = (item: Pick<PackItem, 'type' | 'magic' | 'thrown'>) =>
  item.thrown === true || (item.type === 'potion' && item.magic === -1);

/** What an item is most likely picked for. A potion known to be harmful is for throwing. */
export function likelyItemCommand(
  item: Pick<PackItem, 'type' | 'magic' | 'thrown'>,
  ids: readonly string[],
): string | undefined {
  const order = forThrowing(item) ? ['throw', 'drop'] : ['apply', 'equip', 'unequip', 'throw', 'drop'];
  return order.find((id) => ids.includes(id));
}

const GROUPS: Record<string, string> = {
  weapon: 'Weapons',
  armor: 'Armor',
  potion: 'Potions',
  scroll: 'Scrolls',
  staff: 'Staffs',
  wand: 'Wands',
  ring: 'Rings',
  charm: 'Charms',
  food: 'Food',
};

const MAGIC: Record<string, string> = { '1': 'good magic', '-1': 'bad magic', '0': 'no magic' };

const packRow = (item: PackItem): GameSheetItem => {
  const detail = [item.used, item.magic === undefined ? null : MAGIC[item.magic]].filter(Boolean).join(' · ');
  return {
    id: item.key,
    key: item.key,
    label: item.name,
    ...(detail ? { detail } : {}),
    group: item.used ? 'In use' : (GROUPS[item.type] ?? 'Other things'),
  };
};

/**
 * The pack by class, what is in use first, as in Brogue's list. To throw or
 * drop something, what is in use comes last, and to throw, what is made for it first.
 */
function packRows(items: readonly PackItem[], prompt = ''): GameSheetItem[] {
  const parting = /^(Throw|Drop) /.test(prompt);
  const order = [
    ...(parting ? [] : ['In use']),
    'For throwing',
    ...Object.values(GROUPS),
    'Other things',
    ...(parting ? ['In use'] : []),
  ];
  return items
    .map((item) => {
      const row = packRow(item);
      return prompt.startsWith('Throw ') && !item.used && forThrowing(item)
        ? { ...row, group: 'For throwing' }
        : row;
    })
    .sort((a, b) => order.indexOf(a.group!) - order.indexOf(b.group!));
}

const paragraphs = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** "Throw what? (a-z, shift for more info; or <esc> to cancel)" → "Throw what?" */
export const question = (prompt: string) =>
  prompt.replace(/\s*\((?:a-z|<esc>|or <esc>)[^)]*\)\s*:?\s*$/, '').trim();

/** A button's text as a label: without its "a) ", which the row shows as the key, and the place for a symbol. */
const cleanLabel = (text: string) =>
  text
    .replaceAll('*', '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[a-z]\) /, '');

/** Brogue's statistics (MainMenu.c addRuntoGameStats): all games, and those since the last reset. */
export function gameStats(runs: readonly RunRecord[]): string[] {
  const reset = runs.findLastIndex(([result]) => result === '');
  const all = runs.filter(([result]) => result !== '');
  const recent = runs.slice(reset + 1);
  const won = ([result]: RunRecord) => result === 'Escaped' || result === 'Mastered';
  const mastered = ([result]: RunRecord) => result === 'Mastered';
  const longest = (list: readonly RunRecord[], is: (run: RunRecord) => boolean) =>
    list.reduce(
      (best, run) =>
        is(run) ? { now: best.now + 1, max: Math.max(best.max, best.now + 1) } : { now: 0, max: best.max },
      {
        now: 0,
        max: 0,
      },
    );
  const most = (list: readonly RunRecord[], at: 1 | 2 | 3 | 5) =>
    list.reduce((best, run) => Math.max(best, run[at]), 0);
  const average = (list: readonly RunRecord[]) =>
    list.length ? list.reduce((sum, run) => sum + run[5], 0) / list.length : 0;
  const shortest = (list: readonly RunRecord[]) => {
    const wins = list.filter(won).map((run) => run[4]);
    return wins.length ? String(Math.min(...wins)) : '-';
  };
  const row = (label: string, value: (list: readonly RunRecord[]) => string | number) =>
    `${label.padEnd(18)}${String(value(all)).padStart(9)}${String(value(recent)).padStart(8)}`;
  const count = (is: (run: RunRecord) => boolean) => (list: readonly RunRecord[]) => list.filter(is).length;
  return [
    `${''.padEnd(18)}${'All time'.padStart(9)}${'Recent'.padStart(8)}`,
    row('Games played', (list) => list.length),
    row('Won', count(won)),
    row('Win rate', (list) => `${(list.length ? (100 * count(won)(list)) / list.length : 0).toFixed(1)}%`),
    row(
      'Escaped',
      count(([result]) => result === 'Escaped'),
    ),
    row('Mastered', count(mastered)),
    row('High score', (list) => most(list, 1)),
    row('Most gold', (list) => most(list, 2)),
    row('Most lumenstones', (list) => most(list, 3)),
    row('Deepest level', (list) => most(list, 5)),
    row('Average depth', (list) => average(list).toFixed(1)),
    row('Shortest win', shortest),
    row('Win streak', (list) => longest(list, won).max),
    row('Mastery streak', (list) => longest(list, mastered).max),
  ];
}

const featRows = (feats: readonly Feat[]): GameSheetItem[] => {
  const groups = { achieved: 'Achieved', open: 'Still open', failed: 'Failed' };
  return (['achieved', 'open', 'failed'] as const).flatMap((state) =>
    feats
      .filter((feat) => feat.state === state)
      .map((feat) => ({ id: feat.name, label: feat.name, detail: feat.text, group: groups[state] })),
  );
};

/** "Killed by a goblin on depth 3" (RogueMain.c gameOver). */
export function causeOfDeath(death: { killer: string; phrase?: boolean; depth: number }): string {
  const cause = death.phrase
    ? death.killer
    : `Killed by a${/^[aeiou]/i.test(death.killer) ? 'n' : ''} ${death.killer}`;
  return `${cause} on depth ${death.depth}`;
}

/**
 * The dialog for what Brogue is asking or showing, or null when it is played
 * on the map (moving, targeting, --MORE--).
 */
export function sheetFor(
  screen: BrogueScreen,
  view: SheetView | null = null,
  files: readonly SavedGame[] = [],
): GameSheet | null {
  if (screen.kind === 'map' || screen.kind === 'target') return null;
  if (view?.serial !== screen.serial) view = null;
  const id = `${screen.kind}-${screen.serial}`;
  switch (screen.kind) {
    case 'more':
    case 'page':
    case 'grave':
    case 'archive':
      return null;
    case 'inventory': {
      const asked = screen.prompt !== undefined;
      if (view?.details)
        return {
          id: `${id}-details`,
          title: 'Look at what?',
          items: packRows(screen.pack),
          select: 'one',
          cancel: 'Back',
        };
      if (!asked)
        return {
          id,
          title: 'Pack',
          subtitle: screen.room > 0 ? `Room for ${plural(screen.room, 'more item')}` : 'Your pack is full',
          items: packRows(screen.pack),
          select: 'one',
          cancel: 'Close',
        };
      const items = packRows(
        screen.pack.filter((item) => item.suits),
        screen.prompt,
      );
      return {
        id,
        title: question(screen.prompt!),
        ...(items.length ? { items } : { text: ['Nothing in your pack is right for this.'] }),
        select: 'one',
        actions: [{ id: 'details', label: 'Look at an item' }],
        // A scroll already read insists on an item (Items.c readScroll).
        cancel: screen.actions || items.length === 0 ? 'Cancel' : null,
      };
    }
    case 'item': {
      const ids = itemCommands(screen);
      const likely = likelyItemCommand(screen, ids);
      const actions: GameSheetAction[] = ids.map((command) => ({
        id: command,
        label:
          command === 'apply'
            ? (APPLY_LABELS[screen.type] ?? 'Use')
            : command === 'call'
              ? 'Name it'
              : command === 'relabel'
                ? 'New letter'
                : BROGUE_COMMANDS.find((candidate) => candidate.id === command)!.label,
        key: BROGUE_COMMANDS.find((candidate) => candidate.id === command)!.shortcut,
        ...(command === likely ? { primary: true } : {}),
      }));
      actions.sort((a, b) => Number(b.primary ?? false) - Number(a.primary ?? false));
      return {
        id,
        title: screen.name,
        ...(screen.used ? { subtitle: screen.used } : {}),
        // It begins with the item's name, and its letter.
        text: paragraphs(screen.text).filter((line, index) => index > 0 || !line.startsWith(screen.name)),
        actions,
        cancel: 'Back',
      };
    }
    case 'confirm': {
      const { yes, no, danger } = confirmation(screen.text);
      return {
        id,
        title: screen.text,
        actions: [
          { id: 'yes', label: yes, key: 'y', ...(danger ? { destructive: true } : { primary: true }) },
        ],
        cancel: no,
        size: 'question',
      };
    }
    case 'choice': {
      // The variants and modes are described above their buttons, each under its name.
      const lines = paragraphs(screen.text ?? '');
      const about = (label: string) => {
        const heading = lines.findIndex((line) => line === label || line === `${label} Mode`);
        return heading >= 0 ? lines[heading + 1] : undefined;
      };
      const labels = screen.buttons.map((button) => cleanLabel(button.text));
      const described = labels.length > 0 && labels.every((label) => about(label));
      return {
        id,
        title: !described ? 'Choose' : labels.includes('Normal') ? 'Mode' : 'Variant',
        ...(described || lines.length === 0 ? {} : { text: lines }),
        items: screen.buttons.map((button, index) => ({
          id: String(index),
          ...(button.key > 32 && button.key < 127 ? { key: String.fromCharCode(button.key) } : {}),
          label: labels[index]!,
          ...(described ? { detail: about(labels[index]!)! } : {}),
        })),
        select: 'one',
        cancel: 'Back',
      };
    }
    case 'text': {
      const { title, label, submit, refuse } = typing(screen.prompt);
      return {
        id,
        title,
        input: {
          label,
          value: screen.value,
          ...(screen.numbers ? { numeric: true } : {}),
          maxLength: screen.max,
          submit: submit ?? 'OK',
        },
        cancel: refuse ?? 'Cancel',
        size: 'question',
      };
    }
    case 'letter': {
      const holders = new Map(screen.pack.map((item) => [item.key, item.name]));
      const items = Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)).map((char) => ({
        id: char,
        key: char,
        label: holders.get(char) ?? 'Free',
        ...(char === screen.of ? { current: true, detail: 'its letter now' } : {}),
      }));
      const of = screen.of ? holders.get(screen.of) : undefined;
      return {
        id,
        title: 'New letter',
        ...(of ? { subtitle: of } : {}),
        text: ['An item that has the letter already takes the old one.'],
        items,
        select: 'one',
        cancel: 'Cancel',
      };
    }
    case 'files': {
      const saves = savedGames(files, screen.suffix);
      return {
        id,
        title: screen.suffix === '.broguerec' ? 'Recordings' : 'Saved games',
        items: saves.map((file) => ({
          id: file.path,
          label: file.inProgress ? 'Game in progress' : file.name,
          detail: describeSavedGame(file),
        })),
        select: 'one',
        cancel: 'Back',
      };
    }
    case 'alert':
      return { id, title: screen.text.trim(), cancel: 'OK', size: 'question' };
    case 'notice':
      return { id, title: 'Playback is out of sync', text: paragraphs(screen.text), cancel: 'Continue' };
    case 'help':
      return {
        id,
        title: 'Commands',
        subtitle: 'Tap one to use it.',
        items: HELP_COMMANDS.map((command) => ({
          id: command.id,
          ...(command.shortcut ? { key: command.shortcut } : {}),
          label: command.label,
          ...(command.description ? { detail: command.description } : {}),
          ...(command.category ? { group: command.category } : {}),
        })),
        select: 'one',
        cancel: 'Close',
      };
    case 'discoveries':
      return {
        id,
        title: 'Discoveries',
        items: screen.kinds.map((kind, index) => ({
          id: String(index),
          label: capital(kind.name),
          group: GROUPS[kind.type] ?? kind.type,
          detail: kind.known
            ? (kind.text ?? 'Known')
            : [
                'Not found yet',
                ...(kind.percent !== undefined ? [`${kind.percent}% of those left`] : []),
                ...(kind.magic === -1 ? ['harmful'] : kind.magic === 1 ? ['helpful'] : []),
              ].join(' · '),
        })),
        select: 'none',
        cancel: 'Close',
      };
    case 'feats':
      return { id, title: 'Feats', items: featRows(screen.feats), select: 'none', cancel: 'Close' };
    case 'scores':
      return {
        id,
        title: 'High scores',
        ...(screen.scores.length
          ? {
              items: screen.scores.map((entry, index) => ({
                id: String(index),
                key: String(index + 1),
                label: entry.score.toLocaleString('en'),
                detail: `${entry.date} · ${entry.text}`,
                ...(index === screen.newest ? { current: true } : {}),
              })),
            }
          : { text: ['No scores yet.'] }),
        select: 'none',
        cancel: 'Continue',
      };
    case 'stats': {
      const reset = screen.runs.findLastIndex(([result]) => result === '');
      return {
        id,
        title: 'Game stats',
        text: gameStats(screen.runs),
        preformatted: true,
        // Brogue offers it only when there is something to reset.
        ...(screen.runs.length > reset + 1
          ? { actions: [{ id: 'reset', label: 'Reset recent', key: 'R', destructive: true }] }
          : {}),
        cancel: 'Close',
      };
    }
    case 'death':
      return {
        id,
        title: 'You die...',
        subtitle: causeOfDeath(screen),
        text: [
          [
            screen.treasure
              ? `Treasure worth ${screen.gold.toLocaleString('en')} gold`
              : `${screen.gold.toLocaleString('en')} gold`,
            plural(screen.turns, 'turn'),
            ...(screen.deepest > screen.depth ? [`deepest: ${screen.deepest}`] : []),
            ...(screen.amulet ? ['amulet in hand'] : []),
          ].join(' · '),
          ...screen.feats
            .filter((feat) => feat.state === 'achieved')
            .map((feat) => `${feat.name}: ${feat.text}`),
        ],
        actions: [{ id: 'pack', label: 'Look at your pack', key: 'i' }],
        cancel: 'Continue',
      };
    case 'victory':
      if (screen.page <= 2)
        return {
          id,
          title: screen.super ? 'You have transcended the Dungeons of Doom!' : 'You have escaped!',
          text: [
            screen.page === 1
              ? screen.super
                ? 'Light streams through the portal, and you are teleported out of the dungeon.'
                : 'You are bathed in sunlight as you throw open the heavy doors.'
              : screen.super
                ? 'You retire in splendor, forever renowned for your remarkable triumph.'
                : 'You sell your treasures and live out your days in fame and glory.',
          ],
          cancel: 'Continue',
          size: 'question',
        };
      if (screen.items)
        return {
          id,
          title: 'Your treasures',
          subtitle: `Worth ${(screen.total ?? 0).toLocaleString('en')} in all`,
          items: [
            { id: 'gold', label: 'Gold', detail: (screen.gold ?? 0).toLocaleString('en') },
            ...screen.items.map((item) => ({
              id: item.key,
              label: item.title ?? item.name,
              ...(item.value > 0 ? { detail: item.value.toLocaleString('en') } : {}),
            })),
          ],
          select: 'none',
          cancel: 'Continue',
        };
      return {
        id,
        title: 'Achievements',
        ...(screen.feats?.length
          ? { items: screen.feats.map((feat) => ({ id: feat.name, label: feat.name, detail: feat.text })) }
          : { text: ['None this time.'] }),
        select: 'none',
        cancel: 'Continue',
      };
  }
}

/** What each of Brogue's prompts for typed text is about. */
function typing(prompt: string): { title: string; label: string; submit?: string; refuse?: string } {
  if (prompt.startsWith('Save recording as'))
    return { title: 'Keep a recording of this game?', label: 'Name', submit: 'Save', refuse: "Don't save" };
  if (prompt.startsWith('Save game as')) return { title: 'Name this save', label: 'Name', submit: 'Save' };
  if (prompt.startsWith('Generate dungeon with seed'))
    return { title: 'New seeded game', label: 'Seed number', submit: 'Start' };
  if (prompt.startsWith('Go to turn')) return { title: 'Go to turn', label: 'Turn number', submit: 'Go' };
  // Items.c inscribeItem: 'inscribe: <item> "'; call: 'call them: "'.
  const inscribed = /^inscribe: (.+?)\s*"?\s*$/.exec(prompt)?.[1];
  if (inscribed) return { title: `Inscribe ${inscribed}`, label: 'Inscription' };
  if (prompt.startsWith('call them')) return { title: 'What do you call them?', label: 'Name' };
  const text = capital(question(prompt).replace(/[:"\s]+$/, ''));
  return { title: text, label: text };
}

const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

/** What the Commands page lists: everything a player can use on the map. */
const HELP_COMMANDS = BROGUE_COMMANDS.filter(
  (command) =>
    !['Movement', 'Playback', 'Prompts'].includes(command.category ?? '') &&
    !['rest-100', 'throw-harmful', 'use-key', 'help'].includes(command.id),
);

/** What Brogue does next for an answer: its keys, or another view of the same question. */
export function answerSheet(
  screen: BrogueScreen,
  view: SheetView | null,
  answer: GameSheetAnswer,
): SheetResult {
  if (screen.kind === 'map' || screen.kind === 'target') return null;
  if (view?.serial !== screen.serial) view = null;
  const cancelled = answer.type === 'cancel';
  switch (screen.kind) {
    case 'inventory':
      if (answer.type === 'action') return { view: { serial: screen.serial, details: true } };
      if (answer.type === 'item') return { events: [letter(answer.id, view?.details ?? false)] };
      return view?.details ? { view: { serial: screen.serial } } : { events: [ESCAPE] };
    case 'item': {
      if (answer.type !== 'action') return { events: [ESCAPE] };
      const command = BROGUE_COMMANDS.find((candidate) => candidate.id === answer.id);
      return command ? { events: [key(command.keyCode)] } : null;
    }
    case 'confirm':
      return { events: [answer.type === 'action' ? letter('y') : ESCAPE] };
    case 'choice': {
      if (answer.type !== 'item') return { events: [ESCAPE] };
      const button = screen.buttons[Number(answer.id)];
      if (!button) return null;
      if (button.key > 0) return { events: [key(button.key)] };
      return { events: click(button.x + 1, button.y) };
    }
    case 'text': {
      if (answer.type !== 'text') return { events: [ESCAPE] };
      const typed = [...answer.text].filter((char) => char >= ' ' && char <= '~').slice(0, screen.max);
      return {
        events: [
          ...Array.from(screen.value, () => key(Key.DELETE)),
          ...typed.map((char) => letter(char)),
          RETURN,
        ],
      };
    }
    case 'letter':
      return { events: [answer.type === 'item' ? letter(answer.id) : ESCAPE] };
    case 'files':
      return answer.type === 'item' ? { events: [ESCAPE], file: answer.id } : { events: [ESCAPE] };
    case 'alert':
      return { events: [RETURN] };
    case 'help':
      return answer.type === 'item' ? { events: [ESCAPE], command: answer.id } : { events: [ESCAPE] };
    case 'stats':
      return { events: [cancelled ? ESCAPE : letter('R')] };
    case 'death':
      return { events: [cancelled ? SPACE : letter('i')] };
    default:
      return { events: [SPACE] };
  }
}
