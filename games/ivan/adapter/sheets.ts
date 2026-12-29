// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The game's menus, lists, questions and texts as native dialogs. What is asked
 * comes as data (ask.ts); this says how it reads on a page, and which event an
 * answer is. The ids of rows and buttons are the answers: `pick:3`, `key:27`,
 * `text:12`.
 */
import type {
  GameSheet,
  GameSheetAction,
  GameSheetAnswer,
  GameSheetFacts,
  GameSheetItem,
} from '@rogue-archive/game-api';
import type { Ask, ListEntry, Question, Scene, Status } from './ask.ts';
import { answerText, KEY, keyEvent, pickEvent, type EngineEvent } from './input.ts';
import type { Saved } from './protocol.ts';
import { ago, capital, cells, clock, namedKeys, paragraphs, question, run } from './text.ts';

type Kind<K extends Question['kind']> = Extract<Question, { kind: K }>;

const code = (char: string): number => char.charCodeAt(0);
const CONTINUE: GameSheetAction = { id: 'key:32', label: 'Continue', key: 'Space', primary: true };

/** The settings that change nothing here, or would change the keys the buttons stand for (docs in PORTING.md). */
export const NO_USE = new Set([
  '* Window width in pixels',
  '* Window height in pixels',
  'Select window scaling factor',
  'Full screen mode',
  '* Scaling quality',
  'Use xBRZScale to stretch graphics',
  'Stretch squares around player with xBRZ',
  'Silhouette scaling factor',
  'Alternative silhouette mode',
  'Alternative silhouette background',
  'Use alternative position of stretched lists',
  'List width for alternative stretched lists',
  'Page length in entries for non-selectable menus',
  '* Select graphics scaling factor',
  '* Select font',
  'Use extra main menu graphics',
  'play in 3D',
  'Use isometric mode in 3D',
  'Show hidden things in ISO mode',
  'Show mini-map in FPP mode',
  'Anaglyph depth of FPP mode',
  'Use sound effects',
  'Use MIDI soundtrack',
  'Music Volume',
  'Soud Effects (SFX) Volume',
  'Movement control scheme',
  'Custom command and movement',
  'Sort savegame files by dungeon IDs',
  'Highlight color of selected entry',
  'Enable mouse cursor on lists',
  'Import old savegames (v131 up, experimental)',
]);
/** The lists the port knows by their title (tests/conformance/key-coverage.ts looks for these in the source). */
export const TITLES = {
  settings: 'Which setting do you wish to configure?',
  saves: 'Choose a file and be sorry:',
  history: 'Message history',
  keys: 'Keyboard Layout',
};
/** The items of the main menu, by the game's words. */
export const MAIN_MENU = ['Start Game', 'Continue Game', 'Configuration', 'Highscores', 'Quit'];
const MAIN_LABELS: Record<string, string> = {
  'Start Game': 'New game',
  'Continue Game': 'Continue game',
  Configuration: 'Options',
  Highscores: 'High scores',
};
/** The keys of the map screen, which only its help names. */
const MAP_KEYS: Record<string, string> = {
  t: 'Show or hide notes',
  l: 'Look around',
  r: 'Next kind of note',
  d: 'Delete a note',
  e: 'Write a note',
};

export const isMainMenu = (ask: Question): ask is Kind<'menu'> =>
  ask.kind === 'menu' && ask.items.includes(MAIN_MENU[0]!);

/** Null: the map shows it, and the dock answers (dock.ts). */
export function sheetFor({ wait, ask, messages, view }: Ask, saved: Saved): GameSheet | null {
  const id = `${wait}`;
  const said = messages.map(({ text, times }) => (times > 1 ? `${text} (x${times})` : text));
  switch (ask.kind) {
    case 'command':
    case 'direction':
    case 'position':
      return null;
    case 'any':
      if (view) return null;
      return { id, title: question(ask.topic) || 'IVAN', text: said, actions: [CONTINUE], cancel: null };
    case 'menu':
      return isMainMenu(ask) ? mainMenu(id, ask, saved) : menu(id, ask);
    case 'yesno':
      return yesNo(id, ask, said);
    case 'keys':
      return ask.overview ? null : keys(id, ask.topic, said, ask.keys);
    case 'key':
      // Walking on has its own buttons, and what is not known has the keyboard.
      return isGo(ask) || namedKeys(ask.topic).length === 0 ? null : keys(id, ask.topic, said);
    case 'list':
      return list(id, ask);
    case 'text':
      return {
        id,
        // The last answer stands in the field already.
        title: question(ask.topic.replace(/\s*\(\d+-\d+ letters\)/, '').replace(` [${ask.value}]`, '')),
        text: said,
        input: {
          label: ask.max > 0 && ask.min > 0 ? `${ask.min} to ${ask.max} letters` : 'Text',
          value: ask.value,
          maxLength: ask.max,
          submit: 'OK',
        },
        cancel: ask.cancel ? 'Cancel' : null,
        size: 'question',
      };
    case 'number':
      return {
        id,
        title: question(ask.topic),
        input: { label: 'Number', numeric: true, maxLength: 9, submit: 'OK' },
        cancel: 'Cancel',
        size: 'question',
      };
    case 'range':
      return {
        id,
        title: question(ask.topic),
        input: {
          label: `${ask.min} to ${ask.max}`,
          value: `${ask.value}`,
          numeric: true,
          maxLength: `${ask.max}`.length,
          submit: 'OK',
        },
        actions:
          ask.value === ask.max ? [] : [{ id: `text:${ask.max}`, label: `The most (${ask.max})`, key: '' }],
        cancel: 'Cancel',
        size: 'question',
      };
    case 'page': {
      const [title = '', ...rest] = paragraphs(ask.text.split('\n'));
      // A page with one line is a headline; a story has none.
      const headline = rest.length === 0 && title.length < 80;
      return {
        id,
        title: headline ? title : 'Iter Vehemens ad Necem',
        text: [...said, ...(headline ? [] : [title, ...rest])],
        actions: [CONTINUE],
        cancel: null,
        size: headline && said.length < 4 ? 'question' : 'full',
      };
    }
    case 'alert':
      return {
        id,
        title: capital(ask.text),
        text: ask.lines,
        actions: ask.confirm
          ? [
              { id: `key:${code('y')}`, label: 'Yes', key: 'y' },
              { id: `key:${KEY.escape}`, label: 'No', key: 'n', primary: true },
            ]
          : [CONTINUE],
        cancel: null,
        size: 'question',
      };
    case 'help': {
      const [first = 'Help', ...rest] = ask.lines;
      return {
        id,
        title: first.replace(/^\[|:?\]$/g, ''),
        text: rest.map((line) => line.trim()).filter((line) => line !== ''),
        actions: [{ ...CONTINUE, label: 'Close' }],
        cancel: null,
        size: 'full',
      };
    }
    case 'unknown':
      return null;
  }
}

export const isGo = (ask: Question): boolean => ask.kind === 'key' && /fast-walk/.test(ask.topic);

function mainMenu(id: string, ask: Kind<'menu'>, saved: Saved): GameSheet {
  const order = saved.games > 0 ? [1, 0, 3, 2, 4] : [0, 3, 2, 4];
  return {
    id,
    title: 'IVAN',
    subtitle: 'Iter Vehemens ad Necem',
    actions: order
      .filter((i) => ask.items[i] !== undefined)
      .map((i, place) => {
        const item = ask.items[i]!;
        return {
          id: `pick:${i}`,
          label: MAIN_LABELS[item] ?? item,
          key: `${i + 1}`,
          ...(place === 0 ? { primary: true } : {}),
        };
      }),
    cancel: null,
    size: 'question',
  };
}

function menu(id: string, ask: Kind<'menu'>): GameSheet {
  return {
    id,
    title: capital(ask.topic.join(' ')) || 'IVAN',
    actions: ask.items.map((item, i) => ({
      id: `pick:${i}`,
      label: item,
      key: `${i + 1}`,
      ...(i === 0 ? { primary: true } : {}),
    })),
    cancel: null,
    size: 'question',
  };
}

/** What the game asks once more before it, because it harms or cannot be taken back. */
const GRAVE =
  /are you sure|hostile|\bstill\b|anyway|illegal|never|give up|quit|abandon|steal|dissolving|punish|undone/i;

function yesNo(id: string, ask: Kind<'yesno'>, said: string[]): GameSheet {
  // The game warns of these; the way back leads.
  const grave = GRAVE.test(ask.topic);
  return {
    id,
    title: question(ask.topic),
    text: said,
    actions: [
      {
        id: `key:${code('y')}`,
        label: 'Yes',
        key: 'y',
        ...(grave ? { destructive: true } : { primary: true }),
      },
      { id: `key:${code('n')}`, label: 'No', key: 'n', ...(grave ? { primary: true } : {}) },
    ],
    cancel: null,
    size: 'question',
  };
}

function keys(id: string, topic: string, said: string[], known?: number[]): GameSheet {
  const named = namedKeys(topic).filter(({ key }) => !known || known.includes(code(key)));
  // A question whose words the page does not understand still has its keys.
  const answers = named.length
    ? named
    : (known ?? [])
        .filter((key) => key > 0x20 && key < 0x7f)
        .map((key) => ({ key: String.fromCharCode(key), label: String.fromCharCode(key) }));
  return {
    id,
    title: question(topic).replace(/\((\S)\)/g, '$1'),
    text: said,
    actions: answers.map(({ key, label }) => ({ id: `key:${code(key)}`, label, key })),
    cancel: 'Cancel',
    size: 'question',
  };
}

export const overviewKeys = (ask: Kind<'keys'>): { key: string; label: string }[] =>
  ask.keys
    .map((key) => String.fromCharCode(key))
    .filter((key) => key in MAP_KEYS)
    .map((key) => ({ key, label: MAP_KEYS[key]! }));

// ---------------------------------------------------------------------------
// Lists

/** "a balsa spear [650g, fragile]": the name, and what the game puts behind it. */
function itemText(text: string): { label: string; detail?: string } {
  const [, name, more] = /^(.*\S)\s*\[([^[\]]+)\]\s*$/.exec(text) ?? [];
  return name === undefined ? { label: text.trim() } : { label: name, detail: more! };
}

function list(id: string, ask: Kind<'list'>): GameSheet {
  const [first, ...others] = ask.title.map(({ text }) => text);
  // "Your inventory (total weight: 850g)"
  const [, name, aside] = /^(.*\S) \(([^()]+)\)$/.exec(question(first ?? '')) ?? [];
  const title = name ?? (question(first ?? '') || 'High scores');
  const lines = [...(aside ? [capital(aside)] : []), ...others.filter((line) => line.trim() !== '')];
  const header = lines.length > 0 && cells(lines.at(-1)!).length > 1 ? cells(lines.pop()!) : null;
  const base = {
    id,
    title,
    ...(lines.length > 0 ? { subtitle: paragraphs(lines).join(' ') } : {}),
    cancel: 'Close',
  };
  if (first?.startsWith(TITLES.history)) return { ...base, text: history(ask.entries), size: 'full' };
  if (first?.startsWith(TITLES.saves)) return saves(base, ask);

  // An item's page: what it is, an empty line, and what can be done with it. The
  // page of keys starts with lines of its own, too; one or two would be headings.
  const blank = ask.entries.findIndex(({ text }) => text.trim() === '');
  const start = ask.entries.findIndex(({ pick }) => pick !== undefined);
  const about = blank >= 0 && blank < start ? ask.entries.slice(0, blank) : [];
  if (about.length === 0 && start > 2) about.push(...ask.entries.slice(0, start));
  const rows = ask.entries.slice(about.length).filter(({ text }) => text.trim() !== '');

  const settings = first?.startsWith(TITLES.settings) ?? false;
  const items: GameSheetItem[] = [];
  let heading = '';
  let parent = '';
  rows.forEach((entry, i) => {
    if (ask.selectable && entry.pick === undefined) {
      // Two headings in a row: the first is that of a whole part ("Items on the ground").
      if (rows[i + 1]?.pick === undefined && rows[i + 1] !== undefined) parent = question(entry.text);
      else heading = question(entry.text);
      return;
    }
    const row = settings ? setting(entry) : (god(entry) ?? tableRow(entry, header) ?? named(entry));
    if (!row) return;
    const group = [parent, heading].filter(Boolean).join(': ');
    items.push({
      id: entry.pick === undefined ? `row:${i}` : `pick:${entry.pick}`,
      ...row,
      ...(group ? { group } : {}),
      ...(ask.selectable && entry.pick === ask.selected && entry.pick !== 0 ? { selected: true } : {}),
    });
  });

  // "n = nothing (end the game)": answers rather than rows.
  if (rows.length > 0 && rows.every(({ text }) => /^\S = /.test(text)))
    return {
      ...base,
      actions: items.map(({ id: answer, key, label }) => {
        const over = /^nothing/i.test(String(label));
        return {
          id: answer,
          label: over ? 'End the game' : String(label),
          ...(key ? { key } : {}),
          ...(over ? { primary: true } : {}),
        };
      }),
      cancel: null,
      size: 'question',
    };
  return {
    ...base,
    ...(about.length > 0 ? { text: about.map(({ text }) => text.replace(/\s+/g, ' ')) } : {}),
    ...(rows.length === 0 && about.length === 0 ? { text: ['Nothing.'] } : {}),
    items,
    select: ask.selectable ? 'one' : 'none',
    ...(ask.selectable
      ? {}
      : {
          actions: [{ id: `key:${KEY.escape}`, label: 'Continue', key: 'Esc', primary: true }],
          cancel: null,
        }),
    size: about.length > 0 && rows.length < 9 ? 'question' : 'list',
  };
}

type Row = Pick<GameSheetItem, 'label' | 'detail' | 'key' | 'current'>;

/** "r: read", "n = nothing", ".    wait a turn", or a thing with its weight. */
function named({ text, color, help }: ListEntry): Row {
  const [, key, what] = /^(\S)(?:: | = | {3,})(\S.*)$/.exec(text) ?? [];
  if (key !== undefined) return { key, label: capital(what!) };
  const { label, detail } = itemText(text);
  // Help that is more than the thing's own page: a recipe, a command.
  const more =
    detail ?? (help && !help.startsWith(text) && help.length < 240 ? help.replace(/\s+/g, ' ') : null);
  return { label: [run(label, color)], ...(more && !GENERAL.test(more) ? { detail: more } : {}) };
}
/** Help about a list, which each of its rows carries. */
const GENERAL = /^(Your |The brave)/;

/** "L+  Legifer": the alignment in the game's signs, the name, and in the help what the god is of. */
function god({ text, help }: ListEntry): Row | null {
  const [, signs, name, more] = /^([LNC][+=-]{0,2})\s+(\w+)\s*(.*)$/.exec(text) ?? [];
  if (name === undefined || !help?.startsWith(`${name}, `)) return null;
  return {
    label: name,
    detail: [help.slice(name.length + 2), signs, more].filter(Boolean).join(' · '),
  };
}

/** A row with columns, under the names the header gives them. */
function tableRow({ text, color }: ListEntry, header: string[] | null): Row | null {
  // "helmet:   -", where the longest name leaves one space only.
  const [, slot, thing] = /^([a-z][a-z ]+):\s+(\S.*)$/.exec(text) ?? [];
  if (slot !== undefined) {
    const { label, detail } = itemText(thing!);
    return {
      label: capital(slot),
      detail: thing === '-' ? 'nothing' : detail ? `${label} (${detail})` : label,
    };
  }
  const [name, ...values] = cells(text);
  // Rank, points and what became of a character: these columns have no names.
  if (!header && values.length === 2 && /^\d+$/.test(name!) && /^-?\d+$/.test(values[0]!))
    return { label: [run(values[1]!, color)], detail: `Number ${name}, ${values[0]} points` };
  if (values.length === 0 || /^\S$/.test(name!)) return null;
  const names = header?.slice(1) ?? [];
  const told = values.map((value, i) => (names.length > 1 && names[i] ? `${names[i]} ${value}` : value));
  return { label: [run(capital(name!), color)], detail: told.join(' · ') };
}

function setting({ text, help = '' }: ListEntry): Row | null {
  const [name, ...value] = cells(text);
  if (NO_USE.has(name!)) return null;
  const about = help.slice(help.indexOf('\n') + 1).trim();
  return {
    label: name!.replace(/^\* /, ''),
    detail: [
      { text: value.join(' ').replace(/^-$/, '') || 'none' },
      ...(about ? [{ text: ` · ${about.replace(/\s+/g, ' ')}` }] : []),
    ],
  };
}

/** "12:00 You wake" and the lines under it, which start with spaces. */
function history(entries: readonly ListEntry[]): string[] {
  const lines: string[] = [];
  for (const { text } of entries)
    if (/^ {3}/.test(text) && lines.length > 0) lines[lines.length - 1] += ` ${text.trim()}`;
    else lines.push(text.trim());
  // The newest first: a page opens at its top.
  return lines.reverse();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function saves(base: Omit<GameSheet, 'title'>, ask: Kind<'list'>): GameSheet {
  return {
    ...base,
    title: 'Which game?',
    items: ask.entries.map(({ text, pick }) => {
      const [, year, month, day, time, name, rest] =
        /^(\d{4})\/(\d\d)\/(\d\d)-(\d\d:\d\d):\d\d (\w+?)_\d{8}_\d{6}(.*)$/.exec(text) ?? [];
      if (name === undefined) return { id: `pick:${pick}`, label: text };
      const when = `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}, ${time}`;
      return {
        id: `pick:${pick}`,
        label: name.replace(/_/g, ' '),
        detail: [
          when,
          ...(/AutoSave/.test(rest!) ? ['in the middle of the game'] : []),
          ...(/backup/.test(rest!) ? ['with a backup'] : []),
        ].join(', '),
      };
    }),
    select: 'one',
    cancel: 'Back',
    size: 'list',
  };
}

// ---------------------------------------------------------------------------
// The character

const ATTRIBUTES: Record<string, string> = {
  AStr: 'Arm strength',
  LStr: 'Leg strength',
  Str: 'Strength',
  Dex: 'Dexterity',
  Agi: 'Agility',
  End: 'Endurance',
  Per: 'Perception',
  Int: 'Intelligence',
  Wis: 'Wisdom',
  Will: 'Willpower',
  Cha: 'Charisma',
  Mana: 'Mana',
};
const MOODS: Record<number, string> = {
  4: 'greeted you as a champion',
  3: 'was extremely pleased',
  2: 'was very pleased',
  1: 'was pleased',
  0: 'was content',
  [-1]: 'was angry',
  [-2]: 'was very angry',
  [-3]: 'was extremely angry',
  [-4]: 'hated you',
};

/** Everything the game's panel shows, which has no room on a phone, and the gods. */
export function characterSheet(status: Status, scene: Scene | null): GameSheet {
  const { body, attributes, notes } = status;
  const facts: GameSheetFacts[] = [
    {
      facts: [
        { label: 'Health', value: status.condition ?? `${status.hp} of ${status.maxHp}` },
        ...(notes.length > 0
          ? [
              {
                label: 'State',
                value: notes.flatMap(({ text, color }, i) => [
                  ...(i > 0 ? [{ text: ', ' }] : []),
                  run(text.replace(/!$/, ''), color),
                ]),
              },
            ]
          : []),
        { label: 'Place', value: status.place },
        {
          label: 'Time',
          value: `Day ${status.day}, ${clock(status.hour, status.minute)}, turn ${status.turn}`,
        },
      ],
    },
    {
      heading: 'Body',
      facts: body.map(({ name, hp, maxHp, usable }) => ({
        label: capital(name),
        value:
          hp === undefined
            ? [{ text: 'missing', color: '#ff5555' }]
            : hp < maxHp! || !usable
              ? [{ text: `${hp}/${maxHp}${usable ? '' : ', unusable'}`, color: '#ffbb55' }]
              : `${hp}/${maxHp}`,
      })),
    },
    {
      heading: 'Attributes',
      facts: attributes.map(({ name, value, base, color }) => ({
        label: ATTRIBUTES[name] ?? name,
        value:
          base === undefined
            ? [run(`${value}`, color)]
            : [run(`${value}`, color), { text: ` (normally ${base})` }],
      })),
    },
    {
      heading: 'Also',
      facts: [
        { label: 'Gold', value: `${status.gold}` },
        { label: 'Height', value: `${status.height} cm` },
        { label: 'Weight', value: `${status.weight} kg` },
      ],
    },
  ];
  if (scene && scene.gods.length > 0)
    facts.push({
      heading: 'Gods you know',
      facts: scene.gods.map(({ name, prayed, mood }) => ({
        label: name,
        value: [
          prayed === undefined ? 'not prayed to' : `prayed ${ago(prayed)}`,
          ...(mood === undefined ? [] : [MOODS[mood]!]),
        ].join(', '),
      })),
    });
  return {
    id: 'character',
    title: status.name,
    subtitle: capital(status.title.trim()),
    facts,
    actions: [
      { id: 'command:equipment', label: 'Equipment', key: 'E' },
      { id: 'command:skills', label: 'Weapon skills', key: '@' },
    ],
    cancel: 'Close',
    size: 'full',
  };
}

// ---------------------------------------------------------------------------
// Answers

/** What an answer to a sheet of `ask` is for the game; null for one that does not fit. */
export function eventsFor({ wait, ask }: Ask, answer: GameSheetAnswer): EngineEvent[] | null {
  if (answer.type === 'cancel') return [keyEvent(KEY.escape)];
  if (answer.type === 'text') {
    const text = answer.text.trim();
    if (ask.kind === 'text') return text.length < ask.min ? null : answerText(wait, text);
    if (ask.kind === 'number') return /^\d+$/.test(text) ? answerText(wait, text) : null;
    if (ask.kind === 'range')
      return /^\d+$/.test(text)
        ? answerText(wait, `${Math.min(Math.max(Number(text), ask.min), ask.max)}`)
        : null;
    return null;
  }
  const [what, value = ''] = answer.id.split(':');
  if (what === 'pick') return [pickEvent(wait, Number(value))];
  if (what === 'key') return [keyEvent(Number(value))];
  if (what === 'text') return answerText(wait, value);
  return null;
}
