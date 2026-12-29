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
  /** "level 5 Mage"; empty if the file cannot be read. */
  about: string;
  modifiedAt: number;
}

export type ToWorker =
  | { type: 'init'; glue: Download; wasm: Download; data: Download }
  /** A new character, or one who goes on. */
  | { type: 'start'; name: string; restore: boolean; seed?: number }
  /** `wait`: only if the game still waits for this answer. */
  | { type: 'keys'; keys: readonly number[]; wait?: number }
  | { type: 'visible'; visible: boolean }
  /** Store the game as it was last kept. */
  | { type: 'flush'; id: number }
  | { type: 'export'; id: number }
  | { type: 'import'; id: number; files: SaveFile[] };

export type FromWorker =
  | { type: 'status'; status: RuntimeStatus }
  | { type: 'error'; error: GameError }
  | { type: 'ready'; saves: SavedGame[] }
  /** The 80 by 24 characters of the game's screen. */
  | { type: 'screen'; characters: Uint8Array; columns: number; lines: number; x: number; y: number }
  /** The level as the player knows it; 0 is nothing. */
  | { type: 'level'; characters: Uint8Array; width: number; height: number }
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
