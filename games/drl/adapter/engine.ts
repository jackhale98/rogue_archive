// SPDX-License-Identifier: GPL-2.0-only
/**
 * What DRL's engine tells the page about itself (port/rahost.pas,
 * ra_drl_state): its session, the layer that takes the keys with all it
 * shows, and the player's situation; the types, and small readers of them.
 * Nothing here reads the drawn screen.
 */
import type { GameExitPrompt, TextRun } from '@rogue-archive/game-api';

/** TDRLState: where DRL's own program is. */
export type EngineSession =
  'none' | 'start' | 'menu' | 'loading' | 'playing' | 'ending' | 'saving' | 'nextlevel' | 'quit' | 'finished';

/** An item of the inventory or equipment screen (TItemViewEntry). Flags are absent when false. */
export interface EngineItem {
  /** Absent: an empty equipment slot. */
  name?: string;
  desc?: string;
  stats?: string;
  perks?: string;
  /** What Enter does with it. */
  act?: 'wear' | 'use';
  /** Valkyrie's colour number. */
  color: number;
  /** Its quick slot, 1-9. */
  slot?: number;
  /** Equipment: the slot's own name. */
  place?: string;
  /** It holds ammunition (Unload applies). */
  ranged?: true;
}

export interface EngineEntry {
  name: string;
  desc?: string;
  extra?: string;
  on?: true;
}

export interface EngineTrait {
  name: string;
  quote: string;
  desc: string;
  /** What kind of trait it is: "[{!Tag}, {!Tag}]". */
  tags?: string;
  requires?: string;
  blocks?: string;
  /** Levels taken. */
  level: number;
  /** Can be taken now. */
  on?: true;
  master?: true;
}

export interface EnginePage {
  title: string;
  header: string;
  lines: string[];
}

interface LayerBase {
  /** Which layer: another of the same kind is another screen (addresses can be reused). */
  id: number;
  /** The VTIG window its entries are selected in. */
  window?: string;
}

/** The layer that takes the keys, by the view it is (drl*view.pas). */
export type EngineLayer = LayerBase &
  (
    | {
        kind: 'choice';
        title: string;
        header: string;
        escape?: true;
        /** It takes no answer yet (its delay). */
        wait?: true;
        items: EngineEntry[];
      }
    | { kind: 'confirm'; text: string; no: string; yes: string; abandon?: true }
    | {
        kind: 'inventory';
        title: string;
        action: string;
        mode?: 'all' | 'use' | 'drop' | 'unload' | 'swap';
        place?: string;
        items: EngineItem[];
      }
    | {
        kind: 'equipment';
        items: EngineItem[];
        resist: { name: string; all: number; torso: number; feet: number }[];
      }
    | { kind: 'character'; title: string; parts: { lines: string[] }[] }
    | { kind: 'traits'; choose?: true; first?: true; items: EngineTrait[] }
    /** The player's screens while a command they gave runs. */
    | { kind: 'pending' }
    | { kind: 'info'; title: string; text: string; parts: { lines: string[] }[] }
    | { kind: 'messages'; lines: string[] }
    | { kind: 'assemblies'; lines: string[] }
    | { kind: 'help'; items?: string[]; title?: string; lines?: string[] }
    | { kind: 'pages'; title?: string; page?: number; pages?: EnginePage[] }
    | { kind: 'rank'; lines: string[] }
    | { kind: 'plot'; text: string }
    | EngineMainMenu
    | { kind: 'menu' }
    | { kind: 'more' }
    | { kind: 'direction'; text: string }
    | { kind: 'target'; text: string; being?: string }
    | { kind: 'look'; being?: string }
    | { kind: 'scroll' | 'settings' | 'loading' | 'other' }
  );

export interface EngineMainMenu extends LayerBase {
  kind: 'main';
  mode:
    | 'menu'
    | 'text'
    | 'newgame'
    | 'seed'
    | 'name'
    | 'difficulty'
    | 'class'
    | 'challengetype'
    | 'challenge'
    | 'fair'
    | 'badsave'
    | 'savecompat'
    | 'other';
  title?: string;
  text?: string;
  /** A saved game exists: Continue game in place of New game. */
  save?: true;
  /** DRL's link to Jupiter Hell Classic. */
  store?: true;
  challenges?: true;
  seed?: number;
  invalid?: true;
  /** Name: how long it may be. */
  max?: number;
  items?: EngineEntry[];
}

export interface EngineWeapon {
  name: string;
  /** As the inventory shows it: with its ammunition and modifications. */
  info: string;
  ranged?: true;
  melee?: true;
  /** An ammunition pack in the prepared slot. */
  pack?: true;
  /** Rounds loaded, its magazine, the rounds of a shot, and those carried (absent: needs none). */
  ammo?: number;
  max?: number;
  cost?: number;
  stock?: number;
  /** Reload would do something now. */
  reload?: true;
  /** The names of its alternative fire and reload, if it has them. */
  altfire?: string;
  altreload?: string;
}

export interface EngineFloorItem {
  name: string;
  take?: true;
  use?: true;
  wear?: true;
  lever?: true;
  unload?: true;
}

export interface EnginePlayer {
  name: string;
  hp: number;
  hpMax: number;
  level: number;
  /** Percent of the way to the next level. */
  exp?: number;
  /** Enemies in view. */
  foes: number;
  /** Tenths of a second to a nuclear explosion. */
  nuke?: number;
  armor?: string;
  armorState?: number;
  weapon?: EngineWeapon;
  prepared?: EngineWeapon;
  status: { label: string; name?: string; color: number; ending?: true }[];
  quick: { slot: number; name: string; count: number; pack?: true }[];
  /** Healing packs carried, the smallest first. */
  medkits: { id: string; name: string; count: number }[];
  /** The class's active skill can be used. */
  skill?: true;
  /** The level's number (a new one is a new level) and name. */
  depth?: number;
  place?: string;
  cleared?: true;
  stairs?: true;
  floor?: EngineFloorItem;
  /** Doors within reach of the Action key. */
  closed?: number;
  open?: number;
}

export interface EngineState {
  session: EngineSession;
  /** Between turns: DRL waits for a command, and can save. */
  rest?: true;
  top?: EngineLayer | null;
  player?: EnginePlayer;
}

/** Valkyrie's 16 colours (viotypes.pas), as on a dark panel. */
export const IO_COLOURS = [
  '#7f7f7f', // black, which would not show
  '#5f7fff',
  '#3fb43f',
  '#3fb4b4',
  '#dd4444',
  '#c050c0',
  '#c08a3c',
  '#c9c9c9',
  '#8f8f8f',
  '#7f9fff',
  '#5fff5f',
  '#5fffff',
  '#ff6f6f',
  '#ff7fff',
  '#ffff66',
  '#ffffff',
] as const;
/** The colour each tag starts (vtig.pas). */
const TAG_COLOURS: Record<string, number> = {
  D: 0,
  b: 1,
  g: 2,
  c: 3,
  r: 4,
  v: 5,
  n: 6,
  N: 6,
  l: 7,
  d: 8,
  B: 9,
  G: 10,
  C: 11,
  R: 12,
  V: 13,
  y: 14,
  Y: 14,
  L: 15,
};

/** The colour of a Valkyrie colour number (0 and the plain light grey: the panel's own). */
export function ioColour(color: number): string | undefined {
  const index = color % 16;
  return index === 0 || index === 7 ? undefined : IO_COLOURS[index];
}

/** The keys DRL's texts name with {$input_...}. */
const INPUT_NAMES: Record<string, string> = {
  input_ok: 'Enter',
  input_escape: 'Esc',
  input_menu: 'Esc',
};

/**
 * Valkyrie's coloured text as runs: `{r` starts red, `{!` the emphasis, `}`
 * goes back, `{$name}` is a key's name (vtig.pas).
 */
export function parseTags(text: string): TextRun[] {
  const runs: { text: string; color?: string }[] = [];
  const stack: (string | undefined)[] = [undefined];
  const push = (part: string) => {
    if (!part) return;
    const color = stack.at(-1);
    const last = runs.at(-1);
    if (last && last.color === color) last.text += part;
    else runs.push(color ? { text: part, color } : { text: part });
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '}') {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (char !== '{') {
      push(char);
      continue;
    }
    const tag = text[i + 1];
    if (tag === undefined) break;
    if (tag === '$') {
      const end = text.indexOf('}', i);
      if (end < 0) break;
      push(INPUT_NAMES[text.slice(i + 2, end).split('|')[0]!] ?? '');
      i = end;
      continue;
    }
    const index = TAG_COLOURS[tag];
    stack.push(index !== undefined ? ioColour(index) : tag === '!' ? '#ffffff' : stack.at(-1));
    i++;
  }
  return runs;
}

export function plainText(text: string): string {
  return parseTags(text)
    .map((run) => run.text)
    .join('');
}

/** Lines of coloured text, without the "Press <Enter>" DRL ends its texts with (a button says it). */
export function textLines(text: string): TextRun[][] {
  const all: TextRun[][] = [[]];
  for (const run of parseTags(text))
    run.text.split('\n').forEach((part, i) => {
      if (i > 0) all.push([]);
      if (part) all.at(-1)!.push(run.color ? { text: part, color: run.color } : { text: part });
    });
  const lines = all.filter(
    (runs) => !/^\s*Press <.*>.*\.\.\.\s*$/.test(runs.map((run) => run.text).join('')),
  );
  const blank = (runs: TextRun[]) => !runs.some((run) => run.text.trim());
  while (lines.length && blank(lines[0]!)) lines.shift();
  while (lines.length && blank(lines.at(-1)!)) lines.pop();
  return lines;
}

/** Where DRL's texts are broken by hand, at the least. */
const WRAPPED_FROM = 58;

/**
 * DRL's help and stories are wrapped by hand, before 78 columns: the lines of
 * a paragraph are joined again, to be wrapped at the width there is. A line
 * that had room for the next word ended there on purpose (a list, a drawing),
 * and an entry that starts with a highlighted key, or a mark, starts a line
 * of its own; the rules between them are dropped.
 */
export function reflow(lines: readonly string[]): string[] {
  const out: string[] = [];
  let width = 0;
  for (const line of lines) {
    const text = line.trim().replace(/ {2,}/g, ' ');
    const plain = plainText(text);
    if (!text || /^[-=_]{4,}$/.test(plain)) {
      if (out.length && out.at(-1) !== '') out.push('');
      width = 0;
      continue;
    }
    const word = plain.split(' ')[0]!.length;
    if (width && width + 1 + word > WRAPPED_FROM && !/^(\{[!rRyYL]|[-*] )/.test(text))
      out[out.length - 1] += ` ${text}`;
    else out.push(text);
    width = plainText(line.trim()).length;
  }
  while (out.at(-1) === '') out.pop();
  return out;
}

/** A line of DRL's tables ("Fire   : 1.00s      Melee  : 74%") for a font without columns. */
export const untable = (line: string): string =>
  line.trim().replace(/ +: +/g, ': ').replace(/ {3,}/g, ' · ').replace(/ {2}/g, ' ');

export const healthPercent = (player: EnginePlayer): number =>
  player.hpMax > 0 ? Math.round((player.hp * 100) / player.hpMax) : 0;

/** The weapon has what a shot takes (or needs nothing). */
export function canFire(weapon: EngineWeapon | undefined): boolean {
  if (!weapon?.ranged) return false;
  return weapon.ammo === undefined || weapon.ammo >= Math.max(1, weapon.cost ?? 1);
}

/** Someone is playing: from the first level to the end of the run. */
export const inGame = (state: EngineState | null): boolean =>
  state !== null && ['playing', 'nextlevel', 'saving'].includes(state.session);

/**
 * What leaving does now, before anything is done: nothing to ask outside a
 * game; in one, DRL's Save & Quit, which needs an action under way to end, so
 * a trait chosen or a question answered first (port/rahost.pas SaveReady).
 */
export function leavePrompt(state: EngineState | null, failed: boolean): GameExitPrompt | null {
  if (!inGame(state)) return null;
  const top = state!.top;
  const without = { id: 'leave', label: 'Leave without saving', destructive: true };
  const back = 'Leaving now goes back to DRL’s last save, at the latest from the start of this level.';
  if (top?.kind === 'traits' && top.choose && !top.first)
    return {
      message: `You gained a level, and DRL cannot save until its trait is chosen: keep playing, choose it, then leave. ${back}`,
      options: [without],
    };
  if (top?.kind === 'choice' && !top.escape)
    return {
      message: `DRL is waiting for an answer and cannot save before it has one: keep playing, answer it, then leave. ${back}`,
      options: [without],
    };
  return {
    message: 'DRL saves the game as it is now; Continue game in its main menu goes on from here.',
    // Between turns the page keeps it too (adapter/host.ts keep).
    ...(state!.rest ? { saved: true } : {}),
    options: [{ id: 'save', label: 'Save and leave', primary: true }, ...(failed ? [without] : [])],
  };
}
