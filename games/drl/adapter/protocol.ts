// SPDX-License-Identifier: GPL-2.0-only
// Typed messages between the DRL adapter (main thread) and its Web Worker.

import type { GameError, RuntimeFile, RuntimeStatus, SaveFile } from '@rogue-archive/game-api';
import type { EngineState } from './engine.ts';

export interface VerifiedFile {
  url: string;
  file: RuntimeFile;
}

export type ToWorker =
  | { type: 'init'; glue: VerifiedFile; wasm: VerifiedFile; data: VerifiedFile }
  | { type: 'start' }
  /** Keys for the game: characters or curses KEY_ codes (adapter/input.ts). */
  | { type: 'keys'; keys: number[] }
  /** An answer to the engine's window on top: an entry selected, an event of its interface (port/rahost.pas). */
  | { type: 'act'; window: string; index: number; event: number; shift?: boolean }
  /** A click at a cell of the console. */
  | { type: 'click'; x: number; y: number }
  /** Ends a text that waits to be read. */
  | { type: 'continue' }
  /** Uses a pack of this id from the backpack. */
  | { type: 'use'; item: string }
  /** DRL's own Save & Quit, from whatever screen is up; answered by `left`. */
  | { type: 'leave'; id: number }
  /** The page is hidden or shown: hidden, DRL writes its save as soon as it can, and goes on. */
  | { type: 'visible'; visible: boolean }
  /** Writes DRL's save if it can now, and everything to the browser's storage. */
  | { type: 'flush'; id: number }
  | { type: 'export'; id: number }
  | { type: 'import'; id: number; files: SaveFile[] };

/** How a request to save and quit ended. */
export type LeaveResult =
  /** Saved: DRL is at its main menu. */
  | 'saved'
  /** No game was in progress, or it has just ended. */
  | 'nothing'
  /** A level was gained: its trait must be chosen first. */
  | 'trait'
  /** DRL insists on an answer first. */
  | 'question';

export type FromWorker =
  | { type: 'status'; status: RuntimeStatus }
  | { type: 'error'; error: GameError }
  | { type: 'ready'; hasSave: boolean }
  | {
      type: 'frame';
      cols: number;
      rows: number;
      /** Two bytes per cell: character, attribute (port/ncurses.pas). */
      cells: Uint8Array;
      cursor: { x: number; y: number; visible: boolean };
      /** The module's memory size (its high-water mark). */
      memoryBytes: number;
    }
  /** Where the engine is and what is on top (port/rahost.pas), when it changed. */
  | { type: 'engine'; state: EngineState }
  | { type: 'left'; id: number; result: LeaveResult }
  /** DRL opens a web page (the link in its main menu). */
  | { type: 'open'; url: string }
  /** DRL ended: Exit in its main menu. */
  | { type: 'exit' }
  /** Whether a saved game exists (user/drl/save). */
  | { type: 'saves'; hasSave: boolean }
  | { type: 'flushed'; id: number; error?: string }
  | { type: 'exported'; id: number; files: SaveFile[]; error?: string }
  | { type: 'imported'; id: number; error?: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; text: string };
