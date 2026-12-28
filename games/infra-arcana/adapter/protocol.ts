// SPDX-License-Identifier: AGPL-3.0-or-later
// Messages between the adapter (the page) and its Web Worker.
import type { GameError, RuntimeFile, RuntimeStatus, SaveFile } from '@rogue-archive/game-api';
import type { EngineEvent } from './input.ts';

export interface VerifiedFile {
  url: string;
  file: RuntimeFile;
}

/** Offsets in a frame's info (port/host-web.cpp). */
export const INFO = {
  cols: 0,
  rows: 1,
  cellWidth: 2,
  cellHeight: 3,
  squareWidth: 4,
  squareHeight: 5,
  waiting: 6,
  waitNr: 7,
  mapX: 8,
  mapY: 9,
  mapWidth: 10,
  mapHeight: 11,
} as const;

export type ToWorker =
  | { type: 'init'; buildId: string; glue: VerifiedFile; wasm: VerifiedFile; data: VerifiedFile }
  /** Starts the game, or goes on with a level in progress. */
  | { type: 'start' }
  /**
   * Input. With `wait`, it answers what the game showed at that wait and is
   * dropped if the game has gone on since; without, it queues like typed keys.
   */
  | { type: 'events'; events: readonly EngineEvent[]; wait?: number }
  /** The size of the game's text screen, in characters. */
  | { type: 'screen'; cols: number; rows: number }
  /** A hidden page: animations end at once and the clock stands still. */
  | { type: 'visible'; visible: boolean }
  /** Stores everything up to now, the level in progress included. */
  | { type: 'flush'; id: number }
  | { type: 'export'; id: number }
  | { type: 'import'; id: number; files: SaveFile[] };

export type FromWorker =
  | { type: 'status'; status: RuntimeStatus }
  | { type: 'error'; error: GameError }
  | { type: 'ready' }
  | {
      type: 'frame';
      /** What the game drew: 20 bytes each (port/host.hpp Op). */
      ops: Uint8Array;
      info: Int32Array;
      /** What it shows and asks (ask.ts), as JSON; null: as before. */
      ask: string | null;
      /** The wait this belongs to; grows for as long as the worker lives. */
      wait: number;
      /** A character is being made, played or mourned: leaving keeps the game as it is. */
      inGame: boolean;
    }
  /** Storing failed, or works again (null). */
  | { type: 'storage'; problem: string | null }
  /** Something the player should know. */
  | { type: 'notice'; text: string }
  /** The player left through the main menu. */
  | { type: 'exit' }
  | { type: 'flushed'; id: number; error?: string }
  | { type: 'exported'; id: number; files: SaveFile[]; error?: string }
  | { type: 'imported'; id: number; error?: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; text: string };
