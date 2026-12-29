// SPDX-License-Identifier: GPL-2.0-only
/**
 * Sil-Q's state for the shell: the read-only snapshot port/main-web.c sends
 * with each frame, and what the game is waiting for (from that snapshot, what
 * port/ask.c says the game asks, and for the few prompts it does not describe
 * the line Sil prints at the top).
 */
import { rowText, type Grid, type Rect } from '@rogue-archive/term-view';
import type { Ask } from './ask.ts';
import { HUNGRY, SONG_NAMES, type SilContext } from './input.ts';

/** Screen layout (defines.h): message line, sidebar, map, status line. */
export const ROW_MAP = 1;
export const COL_MAP = 13;

export interface SilState {
  inDungeon: boolean;
  hp: number;
  maxHp: number;
  voice: number;
  maxVoice: number;
  /** Depth in levels (each level is 50 feet). */
  depth: number;
  playerX: number;
  playerY: number;
  panelX: number;
  panelY: number;
  messageCount: number;
  waiting: boolean;
  /** The keyset Sil applies to commands: 0 original, 1 original with hjkl, 2 Angband-like, 3 Angband-like with hjkl. */
  keyset: number;
  stealthMode: boolean;
  /** Current song and minor theme (SNG_* index; SONG_NONE if none). */
  song1: number;
  song2: number;
  food: number;
  blind: number;
  confused: number;
  afraid: number;
  poisoned: number;
  cut: number;
  stun: number;
  entranced: number;
  /** 2 is normal speed. */
  speed: number;
  /** Turns of light left, or -1 if the light does not burn out (or there is none). */
  lightTurns: number;
  underFeature: 'none' | 'down' | 'up' | 'forge';
  underObject: 'none' | 'object' | 'crown';
  onTheRun: boolean;
  newExp: number;
  /** Price of the cheapest ability whose prerequisites are met, or -1. */
  abilityCost: number;
  monstersInView: number;
  monstersAdjacent: number;
  bow: boolean;
  quiver1: number;
  quiver2: number;
  doorsAdjacent: number;
  /** The throw prompt's letter for the first flask of oil in the pack ('' for none). */
  flask: string;
  /** The game draws with MicroChasm's tiles. */
  graphics: boolean;
  /** The alert and glow icons' tiles (attr, char as the game maps them). */
  iconAlert: { attr: number; char: number };
  iconGlow: { attr: number; char: number };
  /** Waiting for a map command: nothing is open and nothing is asked. */
  command: boolean;
  /** Saved screens under this one: a menu, a list or a page is open. */
  screens: number;
  /** What is drawn over the map (screen cells below the prompt line), if anything. */
  over: Rect | null;
  /** It is a page (drawn over the sidebar too), not a list over the map. */
  page: boolean;
  /** Abilities that make a command possible: exchanging places, any song. */
  canExchange: boolean;
  canSing: boolean;
  /** In the pack: potions, food (herbs), something made for throwing. */
  potions: number;
  foodCarried: number;
  throwing: boolean;
  /** What the alternate action does with the thing underfoot. */
  underContainer: (typeof UNDER_CONTAINER)[number];
  /** The price of a point in the cheapest skill the player has trained, or 0. */
  skillCost: number;
  /** The least depth (in levels) the game still lets the player go up to. */
  minDepth: number;
  /** Sil's own option that goes past -more- by itself. */
  autoMore: boolean;
  /** The tutorial, which Sil does not save. */
  tutorial: boolean;
  /** The truce in Morgoth's throne room holds. */
  truce: boolean;
  /** In the pack: staffs, horns. */
  staffs: number;
  horns: number;
}

/** SNG_NOTHING: no song. */
export const SONG_NONE = 100;

export function songName(song: number): string | null {
  return SONG_NAMES[song] ?? null;
}

const UNDER_FEATURE = ['none', 'down', 'up', 'forge'] as const;
const UNDER_OBJECT = ['none', 'object', 'crown'] as const;
const UNDER_CONTAINER = ['none', 'chest', 'trapped-chest', 'skeleton', 'done'] as const;

/** Mirrors the ST_* order in port/main-web.c. */
export function parseState(raw: Int32Array): SilState {
  return {
    inDungeon: raw[0] === 1,
    hp: raw[1] ?? 0,
    maxHp: raw[2] ?? 0,
    voice: raw[3] ?? 0,
    maxVoice: raw[4] ?? 0,
    depth: raw[5] ?? 0,
    playerX: raw[6] ?? 0,
    playerY: raw[7] ?? 0,
    panelX: raw[8] ?? 0,
    panelY: raw[9] ?? 0,
    messageCount: raw[10] ?? 0,
    waiting: raw[11] === 1,
    keyset: raw[12] ?? 0,
    stealthMode: (raw[13] ?? 0) !== 0,
    song1: raw[14] ?? SONG_NONE,
    song2: raw[15] ?? SONG_NONE,
    food: raw[16] ?? 0,
    blind: raw[17] ?? 0,
    confused: raw[18] ?? 0,
    afraid: raw[19] ?? 0,
    poisoned: raw[20] ?? 0,
    cut: raw[21] ?? 0,
    stun: raw[22] ?? 0,
    entranced: raw[23] ?? 0,
    speed: raw[24] ?? 2,
    lightTurns: raw[25] ?? -1,
    underFeature: UNDER_FEATURE[raw[26] ?? 0] ?? 'none',
    underObject: UNDER_OBJECT[raw[27] ?? 0] ?? 'none',
    onTheRun: (raw[28] ?? 0) !== 0,
    newExp: raw[29] ?? 0,
    abilityCost: raw[30] ?? -1,
    monstersInView: raw[31] ?? 0,
    monstersAdjacent: raw[32] ?? 0,
    bow: (raw[33] ?? 0) !== 0,
    quiver1: raw[34] ?? 0,
    quiver2: raw[35] ?? 0,
    doorsAdjacent: raw[36] ?? 0,
    flask: (raw[37] ?? 0) > 0 ? String.fromCharCode(96 + raw[37]!) : '',
    graphics: (raw[38] ?? 0) !== 0,
    iconAlert: { attr: raw[39] ?? 0, char: raw[40] ?? 0 },
    iconGlow: { attr: raw[41] ?? 0, char: raw[42] ?? 0 },
    command: (raw[43] ?? 0) !== 0,
    screens: raw[44] ?? 0,
    over:
      (raw[47] ?? 0) > 0 ? { x: raw[45] ?? 0, y: raw[46] ?? 0, width: raw[47]!, height: raw[48] ?? 1 } : null,
    page: (raw[49] ?? 0) !== 0,
    canExchange: (raw[50] ?? 0) !== 0,
    canSing: (raw[51] ?? 0) !== 0,
    potions: raw[52] ?? 0,
    foodCarried: raw[53] ?? 0,
    throwing: (raw[54] ?? 0) !== 0,
    underContainer: UNDER_CONTAINER[raw[55] ?? 0] ?? 'none',
    skillCost: raw[56] ?? 0,
    minDepth: raw[57] ?? 0,
    autoMore: (raw[58] ?? 0) !== 0,
    tutorial: (raw[59] ?? 0) !== 0,
    truce: (raw[60] ?? 0) !== 0,
    staffs: raw[61] ?? 0,
    horns: raw[62] ?? 0,
  };
}

/** Food thresholds (defines.h PY_FOOD_*). */
const FOOD_STARVE = 1;
const FOOD_WEAK = 1000;
const FOOD_FULL = 5000;

export type StatusTone = 'good' | 'info' | 'warn' | 'bad';
export interface StatusTag {
  text: string;
  tone: StatusTone;
}

/**
 * What Sil's sidebar and status line show about the player's condition, for
 * the phone status band: stealth mode, songs, hunger, timed conditions, speed,
 * a fading light. Wording and thresholds follow xtra1.c (prt_hunger, prt_cut...).
 */
export function statusTags(state: SilState): StatusTag[] {
  const tags: StatusTag[] = [];
  if (state.stealthMode) tags.push({ text: 'Stealth', tone: 'info' });
  const song1 = songName(state.song1);
  const song2 = songName(state.song2);
  if (song1) tags.push({ text: `♪ ${song1}${song2 ? ` + ${song2}` : ''}`, tone: 'info' });
  if (state.food < FOOD_STARVE) tags.push({ text: 'Starving', tone: 'bad' });
  else if (state.food < FOOD_WEAK) tags.push({ text: 'Weak', tone: 'bad' });
  else if (state.food < HUNGRY) tags.push({ text: 'Hungry', tone: 'warn' });
  else if (state.food >= FOOD_FULL) tags.push({ text: 'Full', tone: 'good' });
  if (state.entranced) tags.push({ text: 'Entranced', tone: 'bad' });
  if (state.blind) tags.push({ text: 'Blind', tone: 'warn' });
  if (state.confused) tags.push({ text: 'Confused', tone: 'warn' });
  if (state.afraid) tags.push({ text: 'Afraid', tone: 'warn' });
  if (state.poisoned) tags.push({ text: `Poisoned ${state.poisoned}`, tone: 'warn' });
  if (state.cut > 100) tags.push({ text: 'Mortal wound', tone: 'bad' });
  else if (state.cut > 0) tags.push({ text: `Bleeding ${state.cut}`, tone: state.cut > 20 ? 'bad' : 'warn' });
  if (state.stun > 100) tags.push({ text: 'Knocked out', tone: 'bad' });
  else if (state.stun > 50) tags.push({ text: 'Heavy stun', tone: 'bad' });
  else if (state.stun > 0) tags.push({ text: 'Stun', tone: 'warn' });
  if (state.speed < 2) tags.push({ text: 'Slow', tone: 'warn' });
  else if (state.speed > 2) tags.push({ text: 'Fast', tone: 'good' });
  if (state.lightTurns >= 0 && state.lightTurns <= 100)
    tags.push({ text: `Light ${state.lightTurns}`, tone: state.lightTurns <= 20 ? 'bad' : 'warn' });
  return tags;
}

/**
 * An aim prompt (xtra2.c get_aim_dir): "Direction ('f' for closest, '*' to choose a target, ...)?"
 * or, with a target set, "('f' for target, '*' to re-target, ...)". Plain direction
 * prompts (get_rep_dir: open, close, bash, tunnel, disarm) take no target.
 */
export function aimPrompt(top: string): 'closest' | 'target' | null {
  const match = /^\s*Direction \('f' for (closest|target)/.exec(top);
  return (match?.[1] as 'closest' | 'target' | undefined) ?? null;
}

/** The map area of the screen. */
export function mapRect(grid: Grid): Rect {
  return { x: COL_MAP, y: ROW_MAP, width: grid.cols - COL_MAP, height: grid.rows - ROW_MAP - 1 };
}

/** The player's screen cell, if on the map. */
export function playerCell(state: SilState): { x: number; y: number } | null {
  if (!state.inDungeon) return null;
  return { x: state.playerX - state.panelX + COL_MAP, y: state.playerY - state.panelY + ROW_MAP };
}

/**
 * What the game has drawn over the map (a list, a description, a page), if
 * anything: the cells that differ from the screen it saved, without the blank
 * margins (lists blank the rest of their lines).
 */
export function mapOverlay(grid: Grid, state: SilState): Rect | null {
  const over = state.over;
  if (!over) return null;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let y = over.y; y < Math.min(grid.rows, over.y + over.height); y++)
    for (let x = over.x; x < Math.min(grid.cols, over.x + over.width); x++) {
      const code = grid.cells[(y * grid.cols + x) * 2]!;
      if (code === 32 || code === 0) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export interface ScreenChoice {
  key: string;
  label: string;
  /** The column of its letter (creation screens show earlier steps' menus beside the current one). */
  x?: number;
}

/**
 * Lettered choices on screen ("a) Tutorial", "b) New character"...), in
 * reading order, each letter once; with `allColumns`, once per column
 * (creation menus show the race beside the houses, both lettered from a).
 */
export function screenChoices(grid: Grid, region?: Rect, allColumns = false): ScreenChoice[] {
  const choices: ScreenChoice[] = [];
  const seen = new Set<string>();
  const from = region?.y ?? 0;
  const to = region ? region.y + region.height : grid.rows;
  for (let y = from; y < to; y++) {
    const line = rowText(grid, y, region?.x ?? 0, region ? region.x + region.width : grid.cols);
    for (const match of line.matchAll(/(?:^|\s)([a-z])\) ([^ ].*?)(?=\s{2,}|$)/g)) {
      const key = match[1]!;
      const label = match[2]!.trim();
      const x = (region?.x ?? 0) + match.index! + match[0].indexOf(`${key})`);
      const id = allColumns ? `${key}@${x}` : key;
      if (!label || seen.has(id)) continue;
      seen.add(id);
      choices.push({ key, label, x });
    }
  }
  return choices;
}

/**
 * Character creation's steps (birth.c): a menu (race, house), points for
 * attributes or skills, the history, age/height/weight, the name.
 */
export type BirthStep = 'menu' | 'stats' | 'skills' | 'history' | 'body' | 'name';

const BIRTH_STEPS: Record<string, BirthStep> = {
  get_player_choice: 'menu',
  player_birth_aux_2: 'stats',
  gain_skills: 'skills',
  get_history: 'history',
  get_ahw: 'body',
};

export function birthStep(ask: Ask | null, state: SilState): BirthStep | null {
  if (!ask || state.inDungeon) return null;
  if (ask.kind === 'name') return 'name';
  // (The lines of a history written by the player are typed.)
  return ask.kind === 'string' ? null : (BIRTH_STEPS[ask.func ?? ''] ?? null);
}

/** On a creation menu, the current step's choices: the right-most column (earlier steps' stay on the left). */
export function currentColumn(choices: ScreenChoice[]): ScreenChoice[] {
  const right = Math.max(...choices.map((choice) => choice.x ?? 0));
  return choices.filter((choice) => (choice.x ?? 0) === right);
}

/** The character's name on the tombstone ("50 ft  Beren of Beor's House"), if shown. */
export function tombstoneName(grid: Grid): string | null {
  for (let y = 0; y < Math.min(grid.rows, 8); y++) {
    const match = /\d+ ft\s+(\S+) of /.exec(rowText(grid, y));
    if (match) return match[1]!;
  }
  return null;
}

/** The title menu asking for the name of the saved character to open. */
const isLoadPrompt = (ask: Ask, state: SilState) =>
  ask.kind === 'string' && !state.inDungeon && /Open saved character/.test(ask.prompt ?? '');

/** The look/target prompt: "You see an Orc [(t)arget, (m)anual, <dir>]". */
const TARGETING = /\[[^\]]*(<dir>|\(t\)arget|\(m\)anual|ESC)[^\]]*\]\s*$/;

/** Where a wait of the game's own belongs, by the function that waits (port/ask.c). */
const WAITS: Record<string, SilContext> = {
  initial_menu: 'title',
  get_player_choice: 'title',
  get_history: 'title',
  get_ahw: 'title',
  pause_with_text: 'title',
  final_menu: 'death',
  // Killing the character asks for '@' after its yes/no question.
  do_cmd_suicide: 'verify',
  do_cmd_character_sheet: 'character',
  do_cmd_view_monsters: 'list',
  do_cmd_view_objects: 'list',
  do_cmd_knowledge_monsters: 'browse',
  do_cmd_knowledge_objects: 'browse',
  do_cmd_knowledge_artefacts: 'browse',
  do_cmd_help: 'read',
  // Any key closes these, or shows the next page.
  do_cmd_view_map: 'read',
  display_scores_aux: 'read',
  close_game: 'read',
  close_game_aux: 'read',
  death_examine: 'read',
  show_info: 'read',
};

/** What the game waits for, from what it says it asks. */
function askContext(ask: Ask, state: SilState): SilContext {
  switch (ask.kind) {
    case 'check':
    case 'choice':
      return 'yesno';
    case 'item':
      return 'item';
    case 'pack':
      return 'pack';
    case 'song':
      return 'song';
    case 'points':
      return state.inDungeon ? 'points' : 'title';
    case 'name':
      return state.inDungeon ? 'text' : 'title';
    case 'string':
    case 'quantity':
      return isLoadPrompt(ask, state) ? 'load' : 'text';
    case 'text':
    case 'log':
      return 'read';
    case 'key': {
      const prompt = ask.prompt ?? '';
      if (ask.func === 'do_cmd_locate') return 'locate';
      if (aimPrompt(prompt)) return 'aim';
      return /^\s*Direction\b/.test(prompt) ? 'direction' : 'menu';
    }
    case 'wait':
      return WAITS[ask.func ?? ''] ?? (state.inDungeon ? 'menu' : 'title');
    default:
      return 'menu';
  }
}

export function detectContext(grid: Grid, state: SilState, ask: Ask | null = null): SilContext {
  if (!state.waiting) return 'busy';
  // The game says when it waits for a map command; whatever else it waits for
  // is a prompt, a menu or a page, however little of it is recognised here.
  if (state.command) return 'map';
  const top = rowText(grid, 0);
  // Look/target first: its prompt can carry a "-more-" of its own (Space shows more).
  if (ask?.func === 'target_set_interactive_aux' || TARGETING.test(top.trimEnd())) return 'targeting';
  // A message to go past can stand over any question (util.c msg_flush waits by itself).
  if (/-more-/.test(top)) return 'more';
  if (ask) return askContext(ask, state);
  if (/\[y\/n\]/i.test(top)) return 'yesno';
  if (!state.inDungeon) return 'title';
  // A text field: the cursor waits on the prompt line.
  if (grid.cursor?.visible && grid.cursor.y === 0 && top.trim().length > 0) return 'text';
  return 'menu';
}
