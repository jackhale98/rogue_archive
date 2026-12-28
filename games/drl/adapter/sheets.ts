// SPDX-License-Identifier: GPL-2.0-only
/**
 * DRL's menus, questions and texts as the shell's sheets (docs/architecture/
 * game-api.md, "Sheets"), built from what the engine says is on top
 * (adapter/engine.ts), and the player's answers as what the engine does with
 * them: the entry selected in DRL's own window and its key's event
 * (port/rahost.pas ra_drl_act), so nothing is typed blind.
 *
 * DRL's inventory and equipment show the selected item beside the list and
 * take several keys for it; on a phone that is a card of its own: a tap on
 * an item opens it, with DRL's own actions. The cards are this file's; the
 * rest opens and closes with the engine's layers.
 */
import type {
  GameSheet,
  GameSheetAction,
  GameSheetAnswer,
  GameSheetItem,
  TextRun,
} from '@rogue-archive/game-api';
import {
  ioColour,
  parseTags,
  plainText,
  reflow,
  textLines,
  untable,
  type EngineItem,
  type EngineLayer,
  type EngineMainMenu,
  type EngineState,
  type EngineTrait,
} from './engine.ts';

/** Valkyrie's and DRL's interface events (viotypes.pas VTIG_IE_, dfdata.pas TIG_EV_, UI_BINDING_). */
export const EVENT = {
  DROP: 1,
  INVENTORY: 2,
  EQUIPMENT: 3,
  CHARACTER: 4,
  TRAITS: 5,
  MORE: 6,
  SWAP: 8,
  UP: 129,
  DOWN: 130,
  LEFT: 131,
  RIGHT: 132,
  CANCEL: 137,
  CONFIRM: 139,
  /** 1; the other digits follow. */
  DIGIT: 161,
} as const;

/** Something for the engine to do (adapter/protocol.ts). */
export type EngineAct =
  | { type: 'act'; window: string; index: number; event: number; shift?: boolean }
  /** Ends a text that waits to be read. */
  | { type: 'continue' }
  | { type: 'keys'; keys: number[] };

const act = (window: string, index: number, event: number, shift = false): EngineAct => ({
  type: 'act',
  window,
  index,
  event,
  ...(shift ? { shift } : {}),
});
const press = (event: number): EngineAct => act('', -1, event);

/** The entries of DRL's game menu (drlingamemenuview.pas), in its order. */
export const GAME_MENU = [
  { label: 'Continue' },
  { label: 'Help' },
  { label: 'Settings' },
  { label: 'Message history' },
  { label: 'Assemblies' },
  { label: 'Abandon run', detail: 'Ends this game for good.' },
  { label: 'Save & Quit', detail: 'Back to the main menu; Continue game goes on from here.' },
];

/** The screens of the player, which DRL switches between (left and right). */
const PANELS: { kind: string; label: string; key: string; event: number }[] = [
  { kind: 'inventory', label: 'Inventory', key: 'i', event: EVENT.INVENTORY },
  { kind: 'equipment', label: 'Equipment', key: 'e', event: EVENT.EQUIPMENT },
  { kind: 'character', label: 'Character', key: 'p', event: EVENT.CHARACTER },
  { kind: 'traits', label: 'Traits', key: 'y', event: EVENT.TRAITS },
];

const runs = (text: string, color?: string): readonly TextRun[] =>
  parseTags(text).map((run) => (run.color || !color ? run : { ...run, color }));

/** Several lines as one quiet one. */
const joined = (...texts: (string | undefined)[]): string =>
  texts
    .flatMap((text) => (text ?? '').split('\n'))
    .map((line) => untable(plainText(line)))
    .filter(Boolean)
    .join(' · ');

const paragraphs = (lines: readonly string[]): TextRun[][] => reflow(lines).map(parseTags);

function panels(current: string): GameSheetAction[] {
  return PANELS.filter((panel) => panel.kind !== current).map((panel) => ({
    id: `panel:${panel.event}`,
    label: panel.label,
    key: panel.key,
  }));
}

function itemRow(item: EngineItem, index: number): GameSheetItem {
  if (item.name === undefined)
    return { id: String(index), label: '(empty)', detail: `${item.place ?? ''}: choose an item` };
  return {
    id: String(index),
    ...(item.slot ? { key: String(item.slot) } : {}),
    label: runs(item.name, ioColour(item.color)),
    detail: joined(item.place, item.stats),
  };
}

/** The base sheet of a layer; null when DRL's own drawing (or the dock) is right for it. */
function layerSheet(top: EngineLayer, state: EngineState): Omit<GameSheet, 'id'> | null {
  switch (top.kind) {
    case 'choice': {
      const long = top.items.length > 5 || top.items.some((item) => item.desc);
      return {
        title: plainText(top.title) || 'Choose',
        text: textLines(top.header),
        items: top.items.map((item, i) => ({
          id: String(i),
          label: runs(item.name),
          ...(item.desc ? { detail: runs(item.desc) } : {}),
          ...(item.on ? {} : { disabled: 'Not available' }),
        })),
        select: 'one',
        cancel: top.escape ? 'Cancel' : null,
        size: long ? 'list' : 'question',
      };
    }
    case 'confirm':
      return {
        title: top.abandon ? 'Abandon this run?' : 'Are you sure?',
        text: textLines(top.text),
        actions: [
          {
            id: 'yes',
            label: plainText(top.yes),
            ...(top.abandon ? { destructive: true } : { primary: true }),
          },
        ],
        cancel: plainText(top.no) || 'Cancel',
        size: 'question',
      };
    case 'inventory': {
      const all = top.mode === 'all' || top.mode === undefined;
      return {
        title: all ? 'Inventory' : plainText(top.title),
        ...(all ? { subtitle: `${top.items.length} carried` } : {}),
        ...(top.items.length
          ? {}
          : {
              text: [
                top.mode === 'swap'
                  ? 'You carry nothing that fits there.'
                  : all
                    ? 'You carry nothing.'
                    : 'You carry nothing for that.',
              ],
            }),
        items: top.items.map(itemRow),
        select: 'one',
        ...(all ? { actions: panels('inventory') } : {}),
        cancel: 'Close',
      };
    }
    case 'equipment':
      return {
        title: 'Equipment',
        items: top.items.map(itemRow),
        select: 'one',
        ...(top.resist.length
          ? {
              text: [
                `Resistances: ${top.resist
                  .map((row) => {
                    const parts = row.torso === row.all && row.feet === row.all;
                    const where = parts ? '' : ` (torso ${row.torso}%, feet ${row.feet}%)`;
                    return `${plainText(row.name).trim().toLowerCase()} ${row.all}%${where}`;
                  })
                  .join(', ')}.`,
              ],
            }
          : {}),
        actions: panels('equipment'),
        cancel: 'Close',
      };
    case 'character':
      return {
        title: plainText(top.title) || 'Character',
        text: top.parts.flatMap((part, i) => [
          ...(i ? [''] : []),
          ...part.lines.map((line) => parseTags(untable(line))),
        ]),
        actions: panels('character'),
        cancel: 'Close',
        size: 'full',
      };
    case 'traits':
      return {
        title: top.choose ? (top.first ? 'Choose your first trait' : 'Choose a trait') : 'Traits',
        ...(top.choose && !top.first && state.player
          ? { subtitle: `You are now level ${state.player.level}` }
          : {}),
        items: top.items.map((trait, i) => ({
          id: String(i),
          label: trait.level > 0 ? `${plainText(trait.name)} (${trait.level})` : plainText(trait.name),
          detail: runs(trait.desc.split('\n')[0]!),
          group: trait.master ? 'Master traits' : 'Traits',
          ...(top.choose && !trait.on ? { disabled: traitReason(trait) } : {}),
        })),
        select: 'one',
        ...(top.choose ? {} : { actions: panels('traits') }),
        cancel: top.choose ? (top.first ? 'Back' : null) : 'Close',
      };
    case 'info':
      return {
        title: plainText(top.title) || 'More',
        text: [
          ...textLines(top.text),
          ...top.parts.flatMap((part) => [
            '',
            ...part.lines.flatMap((line) => textLines(line.split('\n').map(untable).join('\n'))),
          ]),
        ],
        cancel: 'Close',
      };
    case 'messages':
      return {
        title: 'Message history',
        subtitle: 'Newest first',
        text: top.lines.length ? [...top.lines].reverse().map(parseTags) : ['No messages yet.'],
        cancel: 'Close',
      };
    case 'assemblies':
      return {
        title: 'Known assemblies',
        text: assemblyLines(top.lines),
        cancel: 'Close',
        size: 'full',
      };
    case 'help':
      return top.items
        ? {
            title: 'Help',
            items: top.items.map((label, i) => ({ id: String(i), label: plainText(label) })),
            select: 'one',
            cancel: 'Close',
          }
        : {
            title: plainText(top.title ?? '') || 'Help',
            text: paragraphs(top.lines ?? []),
            cancel: 'Back',
            size: 'full',
          };
    case 'pages': {
      const page = top.pages?.[top.page ?? 0];
      if (!top.pages || !page) return null;
      const many = top.pages.length > 1;
      return {
        title: plainText(top.title ?? '') || 'DRL',
        ...(page.title || many
          ? {
              subtitle: [
                plainText(page.title),
                many ? `page ${(top.page ?? 0) + 1} of ${top.pages.length}` : '',
              ]
                .filter(Boolean)
                .join(', '),
            }
          : {}),
        text: [...(page.header ? textLines(page.header) : []), ...page.lines.map(parseTags)],
        preformatted: true,
        ...(many
          ? {
              actions: [
                { id: 'left', label: 'Previous page', key: '←' },
                { id: 'right', label: 'Next page', key: '→' },
              ],
            }
          : {}),
        cancel: 'Close',
        size: 'full',
      };
    }
    case 'rank':
      return {
        title: 'Congratulations!',
        text: top.lines.flatMap((line) => textLines(line)),
        cancel: 'Continue',
        size: 'question',
      };
    case 'plot':
      return {
        title: state.player?.place ?? 'DRL',
        text: paragraphs(top.text.split('\n')),
        cancel: 'Continue',
      };
    case 'menu':
      return {
        title: 'Game menu',
        ...(state.player ? { subtitle: `${state.player.name}, ${state.player.place ?? ''}` } : {}),
        items: GAME_MENU.map((entry, i) => ({ id: String(i), ...entry })),
        select: 'one',
        cancel: 'Close',
      };
    case 'main':
      return mainSheet(top);
    default:
      return null;
  }
}

/** DRL's list of assemblies (drlassemblyview.pas): what the player has made, then the rest in a line. */
function assemblyLines(lines: readonly string[]): (string | readonly TextRun[])[] {
  const out: (string | readonly TextRun[])[] = [];
  let missing: string[] = [];
  let unknown = 0;
  const rest = () => {
    if (missing.length) out.push(`Not made yet: ${missing.join(', ')}.`);
    if (unknown) out.push(`${unknown} not discovered yet.`);
    missing = [];
    unknown = 0;
  };
  for (const line of lines) {
    const text = plainText(line).trim();
    const none = text.endsWith('(-)');
    if (!text) continue;
    if (!/^\s/.test(plainText(line))) {
      rest();
      if (out.length) out.push('');
      out.push(parseTags(line));
    } else if (none && text.startsWith('--')) unknown++;
    else if (none) missing.push(text.slice(0, -3).trim());
    else out.push(...textLines(line));
  }
  rest();
  return out.length ? out : ['None yet.'];
}

function traitReason(trait: EngineTrait): string {
  const parts = [];
  if (trait.requires) parts.push(`Requires ${plainText(trait.requires)}`);
  if (trait.blocks) parts.push(`Not with ${plainText(trait.blocks)}`);
  return parts.join('. ') || 'Not available';
}

/** The entries of DRL's main menu that apply, with their places in it (drlmainmenuview.pas UpdateMenu). */
export function mainMenuEntries(top: EngineMainMenu): { index: number; label: string }[] {
  const labels = [
    top.save ? 'Continue game' : 'New game',
    'High scores',
    'Player statistics',
    'Help',
    'Settings',
    ...(top.store ? ['Jupiter Hell Classic (opens Steam)'] : []),
  ];
  // Exit, DRL's last, is the shell's Back.
  return labels.map((label, index) => ({ index, label }));
}

function mainSheet(top: EngineMainMenu): Omit<GameSheet, 'id'> | null {
  const entries = (top.items ?? []).map((item, i): GameSheetItem => ({
    id: String(i),
    label: plainText(item.name),
    detail: joined(top.mode === 'challenge' && item.extra ? `Rating: ${item.extra}` : undefined, item.desc),
    ...(item.on
      ? {}
      : { disabled: (top.mode !== 'challenge' && plainText(item.extra ?? '')) || 'Not unlocked yet' }),
  }));
  switch (top.mode) {
    case 'menu':
      return {
        title: 'DRL',
        items: mainMenuEntries(top).map(({ index, label }) => ({ id: String(index), label })),
        select: 'one',
        cancel: null,
      };
    case 'text':
      return {
        title: top.title ? plainText(top.title).trim().split('\n')[0]!.trim() : 'DRL',
        text: textLines(top.text ?? ''),
        cancel: 'Continue',
        size: 'full',
      };
    case 'newgame':
      return {
        title: 'New game',
        ...(top.seed ? { subtitle: `Seed ${top.seed}` } : {}),
        items: [
          { id: '0', label: 'Regular game', detail: 'The normal rules.' },
          {
            id: '1',
            label: 'Challenge game',
            detail: 'A challenge that changes the rules.',
            ...(top.challenges ? {} : { disabled: 'Not unlocked yet' }),
          },
          ...(top.seed
            ? []
            : [
                {
                  id: '2',
                  label: 'Seeded game',
                  detail: 'The same game for the same seed; no Platinum or higher badges.',
                },
              ]),
        ],
        select: 'one',
        cancel: 'Back',
      };
    case 'difficulty':
      return { title: 'Difficulty', items: entries, select: 'one', cancel: 'Back' };
    case 'class':
      return { title: 'Class', items: entries, select: 'one', cancel: 'Back' };
    case 'challengetype':
      return { title: 'Kind of challenge', items: entries, select: 'one', cancel: 'Back' };
    case 'challenge':
      return {
        title: plainText(top.title ?? '') || 'Challenge',
        items: entries,
        select: 'one',
        cancel: 'Back',
      };
    case 'fair':
      return {
        title: 'Are you sure?',
        text: ["This difficulty level isn't even remotely fair!"],
        actions: [{ id: '0', label: 'Bring it on!', destructive: true }],
        cancel: 'Cancel',
        size: 'question',
      };
    case 'name':
      return {
        title: 'Your name',
        text: ['Leave it empty for a random one.'],
        input: {
          label: 'Name',
          submit: 'Start',
          ...(top.max ? { maxLength: top.max } : {}),
        },
        cancel: 'Back',
        size: 'question',
      };
    case 'seed':
      return {
        title: 'Seed',
        ...(top.invalid ? { text: ['A seed is a number from 1 to 999999.'] } : {}),
        input: { label: 'A number from 1 to 999999', numeric: true, maxLength: 6, submit: 'OK' },
        cancel: 'Back',
        size: 'question',
      };
    case 'badsave':
      return {
        title: 'The saved game is damaged',
        text: ['DRL could not read it and has removed it. Your scores are intact.'],
        cancel: 'Continue',
        size: 'question',
      };
    case 'savecompat':
      return {
        title: 'The saved game does not fit',
        text: [
          'It was saved by another version of DRL, or with other mods, and cannot be continued here.',
          'Delete it to start a new game: your scores, statistics and settings stay.',
        ],
        actions: [{ id: '1', label: 'Delete it', destructive: true }],
        cancel: 'Keep it',
        size: 'question',
      };
    default:
      return null;
  }
}

/** The card open on top of a list: an item's or a trait's, or the choice of its quick slot. */
type Card = { index: number; part: 'card' | 'quick' };

/** Everything that tells one screen of the engine from the next. */
function layerKey(top: EngineLayer): string {
  const parts: (string | number | undefined)[] = [top.kind, top.id, top.window];
  if (top.kind === 'main') parts.push(top.mode, top.title);
  if (top.kind === 'choice') parts.push(top.title, top.header);
  if (top.kind === 'confirm' || top.kind === 'plot') parts.push(top.text);
  if (top.kind === 'inventory') parts.push(top.mode, top.place);
  if (top.kind === 'info') parts.push(top.title);
  if (top.kind === 'help') parts.push(top.title);
  if (top.kind === 'traits') parts.push(String(top.choose), String(top.first));
  return parts.join('|');
}

export class DrlSheets {
  #state: EngineState | null = null;
  #serial = 0;
  #key: string | null = null;
  #card: Card | null = null;
  /** An answer given while DRL does not take one yet (a choice's delay). */
  #held: { serial: number; acts: EngineAct[] } | null = null;
  /** The quick slots, opened from the dock: this file's own, over the map. */
  #quick = false;

  /** The sheet for the engine's state, or null for none; undefined: leave what is up (a command runs). */
  update(state: EngineState | null): GameSheet | null | undefined {
    const top = state?.top ?? null;
    if (top?.kind === 'pending') return undefined;
    this.#state = state;
    const key = top ? layerKey(top) : null;
    if (key !== this.#key) {
      this.#key = key;
      this.#serial++;
      this.#card = null;
      this.#held = null;
      this.#quick = false;
    }
    if (!state) return null;
    if (!top) {
      if (!state.player?.quick.length) this.#quick = false;
      return this.#quick ? this.#quickSlots(state) : null;
    }
    const list = 'items' in top ? top.items : undefined;
    if (this.#card && (!list || this.#card.index >= list.length)) this.#card = null;
    return this.#sheet(top, state);
  }

  /** What to do once DRL takes an answer it was not ready for. */
  takeHeld(state: EngineState | null): EngineAct[] {
    const top = state?.top;
    if (!this.#held || !top || (top.kind === 'choice' && top.wait)) return [];
    const { serial, acts } = this.#held;
    this.#held = null;
    return serial === this.#serial ? acts : [];
  }

  /** The quick slots as a list, from the map; null when there is nothing in them. */
  openQuickSlots(): GameSheet | null {
    const state = this.#state;
    if (!state || state.top || !state.player?.quick.length) return null;
    this.#serial++;
    this.#quick = true;
    return this.#quickSlots(state);
  }

  #quickSlots(state: EngineState): GameSheet {
    return {
      id: this.#id(),
      title: 'Quick slots',
      items: state.player!.quick.map((entry) => ({
        id: String(entry.slot),
        key: String(entry.slot),
        label: plainText(entry.name),
        ...(entry.count > 1 ? { detail: `${entry.count} carried` } : {}),
      })),
      select: 'one',
      cancel: 'Close',
    };
  }

  #id(): string {
    const card = this.#card;
    return `drl-${this.#serial}${card ? `-${card.part}-${card.index}` : ''}`;
  }

  #sheet(top: EngineLayer, state: EngineState): GameSheet | null {
    const id = this.#id();
    const card = this.#card;
    if (card && top.kind === 'traits') return { id, ...traitCard(top.items[card.index]!, top.choose) };
    if (card && (top.kind === 'inventory' || top.kind === 'equipment')) {
      const item = top.items[card.index]!;
      if (item.name !== undefined)
        return {
          id,
          ...(card.part === 'quick' ? quickCard(item, state) : itemCard(item, top.kind)),
        };
      this.#card = null;
      return { id: this.#id(), ...layerSheet(top, state)! };
    }
    const sheet = layerSheet(top, state);
    return sheet && { id, ...sheet };
  }

  /** The player's answer: what the engine should do, and the sheet to show now if that changed here. */
  answer(sheetId: string, answer: GameSheetAnswer): { acts: EngineAct[]; sheet?: GameSheet | null } {
    const state = this.#state;
    const top = state?.top;
    if (!state || sheetId !== this.#id()) return { acts: [] };
    if (this.#quick && !top) {
      this.#quick = false;
      const slot = answer.type === 'item' ? answer.id.charCodeAt(0) : 0;
      return { acts: slot >= 49 && slot <= 57 ? [{ type: 'keys', keys: [slot] }] : [], sheet: null };
    }
    if (!top) return { acts: [] };
    const card = this.#card;
    if (card) {
      if (answer.type === 'cancel')
        return this.#open(card.part === 'quick' ? { ...card, part: 'card' } : null);
      return this.#answerCard(top, card, answer);
    }
    const acts = this.#answerList(top, answer);
    if (!Array.isArray(acts)) return this.#open(acts);
    if (top.kind === 'choice' && top.wait) {
      this.#held = { serial: this.#serial, acts };
      return { acts: [] };
    }
    return { acts };
  }

  /** Shows a card (or the list again): this file's own step, the engine's screen stays. */
  #open(card: Card | null): { acts: EngineAct[]; sheet?: GameSheet } {
    this.#card = card;
    const sheet = this.#state?.top ? this.#sheet(this.#state.top, this.#state) : null;
    return sheet ? { acts: [], sheet } : { acts: [] };
  }

  #answerCard(
    top: EngineLayer,
    card: Card,
    answer: GameSheetAnswer,
  ): { acts: EngineAct[]; sheet?: GameSheet } {
    const window = top.window ?? '';
    const id = answer.type === 'item' || answer.type === 'action' ? answer.id : '';
    if (card.part === 'quick') {
      const slot = Number(id);
      if (!(slot >= 1 && slot <= 9)) return { acts: [] };
      const back = this.#open(null);
      return { ...back, acts: [act(window, card.index, EVENT.DIGIT + slot - 1)] };
    }
    switch (id) {
      case 'quick':
        return this.#open({ ...card, part: 'quick' });
      case 'ok':
        return { acts: [act(window, card.index, EVENT.CONFIRM)] };
      case 'drop':
        // The list again, which DRL returns to after a drop from the inventory.
        return { ...this.#open(null), acts: [act(window, card.index, EVENT.DROP)] };
      case 'unload':
        return { ...this.#open(null), acts: [act(window, card.index, EVENT.DROP, true)] };
      case 'swap':
        return { acts: [act(window, card.index, EVENT.SWAP)] };
      case 'more':
        return { acts: [act(window, card.index, EVENT.MORE)] };
    }
    return { acts: [] };
  }

  /** What a base sheet's answer does; a Card (or null) opens one instead. */
  #answerList(top: EngineLayer, answer: GameSheetAnswer): EngineAct[] | Card {
    const window = top.window ?? '';
    if (answer.type === 'action' && answer.id.startsWith('panel:'))
      return [press(Number(answer.id.slice('panel:'.length)))];
    if (answer.type === 'text') {
      // A fresh field in DRL too: nothing to delete first.
      const typed = [...answer.text]
        .map((char) => char.charCodeAt(0))
        .filter((code) => code >= 32 && code < 127);
      return [{ type: 'keys', keys: [...typed, 13] }];
    }
    if (answer.type === 'cancel') {
      if (top.kind === 'rank' || top.kind === 'plot') return [{ type: 'continue' }];
      if (top.kind === 'main' && top.mode === 'text') return [press(EVENT.CONFIRM)];
      return [press(EVENT.CANCEL)];
    }
    if (answer.id === 'left') return [press(EVENT.LEFT)];
    if (answer.id === 'right') return [press(EVENT.RIGHT)];
    if (answer.id === 'yes') return [act(window, 1, EVENT.CONFIRM)];
    const index = Number(answer.id);
    if (!Number.isInteger(index) || index < 0) return [];
    switch (top.kind) {
      case 'traits':
        return { index, part: 'card' };
      case 'inventory':
        if (top.mode === 'all' || top.mode === undefined) return { index, part: 'card' };
        break;
      case 'equipment':
        // An empty slot: DRL asks what to put there.
        if (top.items[index]?.name !== undefined) return { index, part: 'card' };
        break;
    }
    return [act(window, index, EVENT.CONFIRM)];
  }
}

function itemCard(item: EngineItem, kind: 'inventory' | 'equipment'): Omit<GameSheet, 'id'> {
  const actions: GameSheetAction[] = [];
  if (kind === 'equipment') {
    actions.push({ id: 'ok', label: 'Take off', key: 'Enter', primary: true });
    actions.push({ id: 'swap', label: 'Swap for…', key: 'Tab' });
  } else if (item.act) {
    actions.push({ id: 'ok', label: item.act === 'use' ? 'Use' : 'Wear', key: 'Enter', primary: true });
  }
  actions.push({ id: 'drop', label: 'Drop', key: 'Backspace' });
  if (kind === 'inventory' && item.ranged) actions.push({ id: 'unload', label: 'Unload and drop' });
  if (item.act)
    actions.push({
      id: 'quick',
      label: item.slot ? `Quick slot ${item.slot}…` : 'Quick slot…',
      key: '1-9',
    });
  if (item.act === 'wear') actions.push({ id: 'more', label: 'More', key: 'm' });
  return {
    title: plainText(item.name ?? ''),
    ...(item.place ? { subtitle: item.place } : {}),
    text: [
      ...(item.perks ? textLines(item.perks) : []),
      ...(item.stats ? textLines(item.stats.split('\n').map(untable).join('\n')) : []),
      ...(item.stats || item.perks ? [''] : []),
      ...textLines(item.desc ?? ''),
    ],
    actions,
    cancel: 'Back',
  };
}

function quickCard(item: EngineItem, state: EngineState): Omit<GameSheet, 'id'> {
  const taken = new Map((state.player?.quick ?? []).map((entry) => [entry.slot, entry.name]));
  return {
    title: 'Quick slot',
    subtitle: `${plainText(item.name ?? '')}: one tap from the map`,
    items: Array.from({ length: 9 }, (_, i) => ({
      id: String(i + 1),
      key: String(i + 1),
      label: taken.get(i + 1) ?? '(empty)',
      ...(item.slot === i + 1
        ? { detail: 'This item: choose it again to clear the slot', current: true }
        : {}),
    })),
    select: 'one',
    cancel: 'Back',
  };
}

function traitCard(trait: EngineTrait, choose: boolean | undefined): Omit<GameSheet, 'id'> {
  // DRL's own form for the tags: "[health]".
  const subtitle = [trait.level > 0 ? `Level ${trait.level}` : '', plainText(trait.tags ?? '')]
    .filter(Boolean)
    .join(' ');
  return {
    title: plainText(trait.name),
    ...(subtitle ? { subtitle } : {}),
    text: [
      ...(trait.quote ? [parseTags(`{Y${trait.quote}}`), ''] : []),
      ...textLines(trait.desc),
      ...(trait.requires ? ['', `Requires: ${plainText(trait.requires)}`] : []),
      ...(trait.blocks ? [`Rules out: ${plainText(trait.blocks)}`] : []),
      ...(trait.master ? ['You can have only one master trait.'] : []),
    ],
    ...(choose
      ? { actions: [{ id: 'ok', label: `Choose ${plainText(trait.name)}`, key: 'Enter', primary: true }] }
      : {}),
    cancel: 'Back',
  };
}
