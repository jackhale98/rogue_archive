// SPDX-License-Identifier: GPL-2.0-or-later
/** What the page (index.ts) and the worker with the game (worker.ts) tell each other. */
import type { GameError, RuntimeFile, RuntimeStatus, SaveFile } from '@rogue-archive/game-api';
import type { EngineEvent } from './input.ts';

export interface Download {
  url: string;
  file: RuntimeFile;
}

export type ToWorker =
  | { type: 'init'; glue: Download; wasm: Download; data: Download }
  /** The size of the game's window in pixels; 0: as the game's own settings say. */
  | { type: 'start'; width: number; height: number }
  | { type: 'events'; events: readonly EngineEvent[] }
  | { type: 'visible'; visible: boolean }
  /** The frames so far are on the page. */
  | { type: 'current' }
  /** Keep the game as it is now, and store everything. */
  | { type: 'flush'; id: number }
  | { type: 'export'; id: number }
  | { type: 'import'; id: number; files: SaveFile[] };

export type FromWorker =
  | { type: 'status'; status: RuntimeStatus }
  | { type: 'error'; error: GameError }
  | { type: 'ready' }
  /** Parts of the picture that changed: x, y, width and height each, and their RGBA pixels. */
  | { type: 'frame'; width: number; height: number; rects: Int32Array; pixels: Uint8Array }
  /** The game waits (ask.ts), and what it wrote before is stored. */
  | { type: 'ask'; json: string }
  /** The game as it was at this wait is stored. */
  | { type: 'kept'; wait: number }
  | { type: 'stored'; at: number }
  /** Storing does not work, or does again (null). */
  | { type: 'storage'; problem: string | null }
  /** The player quit from the main menu. */
  | { type: 'exit' }
  | { type: 'done'; id: number; files?: SaveFile[]; error?: string }
  | { type: 'log'; level: 'info' | 'warn'; text: string };
