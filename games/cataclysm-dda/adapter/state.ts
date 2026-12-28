// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * The game's read-only snapshot (port/rogue-archive-web.cpp ra_state) and
 * what the adapter derives from it.
 */
import type { CddaContext } from './input.ts';

export interface CddaState {
  /** The keybinding context the game waits in (keybindings.json "category"), or "". */
  context: string;
  /** Every context waiting, outermost first. */
  contexts: string[];
  /** Which of a few telling actions the waiting context registers (inventory, look, QUIT...). */
  registers: string[];
  /** Waiting for any input. */
  waiting: boolean;
  /** Waiting for a raw key ("press any key"), outside any context. */
  rawWait: boolean;
  /** The game's report of an error in its own data or code, while it is up ("": the text is on the screen only). */
  report?: string;
  /** Input waits so far (it changes whenever the game asks again). */
  waits: number;
  inGame: boolean;
  mainMenu: boolean;
  termX: number;
  termY: number;
  cellW: number;
  cellH: number;
  player?: {
    x: number;
    y: number;
    z: number;
    absX: number;
    absY: number;
    absZ: number;
    name: string;
    dead: boolean;
  };
  /** Whether the world has a save of this character (not before its first one). */
  kept?: boolean;
  turn?: number;
  /** While time passes: the game's note on it ("Waiting…"), and whether Stop ends it (not sleep). */
  wait?: { text: string; stops: boolean };
  /** Columns the sidebar takes left and right of the map. */
  sidebar?: [number, number];
  /** game::uquit (0 playing, 2 saved and quit, 4 died...). */
  quit?: number;
  /** Titles of the ImGui windows open (menus, popups). */
  imgui: string[];
}

export function parseState(json: string): CddaState | null {
  try {
    return JSON.parse(json) as CddaState;
  } catch {
    return null;
  }
}

/** The game goes on by itself after so many turns seen without the player... */
const TURNS_ALONE = 3;
/** ...and does so no more once none passed for so long (ms). */
const TURN_LASTS_MS = 500;

/**
 * Whether time passes without the player: waiting, sleeping, crafting,
 * travelling. The game looks for a key between two turns as if it waited on
 * the map. Mostly it says so itself (CddaState.wait); where it does not, its
 * turns tell.
 */
export class TimePassing {
  #turn: number | undefined;
  #seen = 0;
  #at = 0;

  /** The player did something: the turns that follow are for that. */
  acted(): void {
    this.#seen = 0;
  }

  /** The game's turn as it is now; true while it goes on by itself. */
  look(turn: number | undefined, now: number): boolean {
    if (turn !== this.#turn) {
      if (this.#turn !== undefined && turn !== undefined) this.#seen++;
      this.#turn = turn;
      this.#at = now;
    } else if (now - this.#at > TURN_LASTS_MS) this.#seen = 0;
    return this.#seen >= TURNS_ALONE;
  }
}

/** Contexts in which the game takes typed text. */
const TEXT_CONTEXTS = new Set(['STRING_INPUT', 'STRING_EDITOR']);

export function detectContext(state: CddaState | null): CddaContext {
  // Not waiting outside a game: making a world, or loading one. There is nothing to stop.
  if (!state || (!state.waiting && !state.inGame)) return 'loading';
  if (!state.waiting) return 'busy';
  if (TEXT_CONTEXTS.has(state.context)) return 'text';
  // The map and direction prompts ("Examine where?") share DEFAULTMODE.
  if (state.inGame && state.context === 'DEFAULTMODE') {
    if (!(state.registers ?? []).includes('inventory')) return 'direction';
    return state.wait ? 'busy' : 'map';
  }
  if (state.mainMenu && state.context === 'MAIN_MENU') return 'title';
  // "Press any key": a wait outside any keybinding context.
  return state.rawWait ? 'key' : 'menu';
}
