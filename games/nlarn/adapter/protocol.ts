// SPDX-License-Identifier: GPL-3.0-or-later
/** What the page (index.ts) and the worker with the game (worker.ts) tell each other. */
import type { GameError, RuntimeFile, RuntimeStatus, SaveFile } from '@rogue-archive/game-api';

export interface Download {
  url: string;
  file: RuntimeFile;
}

/** A character who can go on. */
export interface SavedGame {
  /** The file is `<name>.sav`. */
  name: string;
  /** "level 5, Town"; empty if the file cannot be read. */
  about: string;
  modifiedAt: number;
}

/** What the player does, as port/host.h numbers it. */
export const EVENT = {
  /** A character, or one of the keys that are none. */
  key: 1,
  mouse: 2,
  /** Write the save file, and go on. */
  keep: 3,
  scores: 4,
  choose: 5,
  act: 6,
  count: 7,
  text: 8,
  aim: 9,
} as const;

export type Event =
  | readonly [type: number, a?: number, b?: number, c?: number]
  | readonly [type: typeof EVENT.text, text: string];

/** A picture of characters: three numbers for each square, the character and its colours (ra_cell in port/host.h). */
export interface Picture {
  cells: Uint32Array;
  columns: number;
  lines: number;
}

export type ToWorker =
  | { type: 'init'; glue: Download; wasm: Download; data: Download }
  /** A new character, or one who goes on. */
  | { type: 'start'; name: string; restore: boolean; seed?: number }
  /** `wait`: only if the game still waits for this answer. */
  | { type: 'events'; events: readonly Event[]; wait?: number }
  | { type: 'visible'; visible: boolean }
  /** Store the game as it is. `leave`: what is open on the screen is closed for that. */
  | { type: 'flush'; id: number; leave?: boolean }
  | { type: 'export'; id: number }
  | { type: 'import'; id: number; files: SaveFile[] };

export type FromWorker =
  | { type: 'status'; status: RuntimeStatus }
  | { type: 'error'; error: GameError }
  /** `name`: the one the game's settings have for every new character. */
  | { type: 'ready'; saves: SavedGame[]; name?: string }
  /** The whole screen, and its cursor (none: x is -1). */
  | ({ type: 'screen'; x: number; y: number } & Picture)
  /** The map without the windows in front of it. */
  | ({ type: 'map' } & Picture)
  /** The game waits (ask.ts). */
  | { type: 'ask'; json: string }
  /** The game as it was at this wait is stored. */
  | { type: 'stored'; wait: number; at: number }
  /** Storing does not work, or does again (null). */
  | { type: 'storage'; problem: string | null }
  | { type: 'saves'; saves: SavedGame[] }
  /** The game ended: saved, or over. */
  | { type: 'exit'; saved: boolean; saves: SavedGame[] }
  | { type: 'done'; id: number; files?: SaveFile[]; error?: string }
  | { type: 'log'; level: 'info' | 'warn'; text: string };
