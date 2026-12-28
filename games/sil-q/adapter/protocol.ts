// SPDX-License-Identifier: GPL-2.0-only
// Typed messages between the Sil-Q adapter (main thread) and its Web Worker.

import type { GameError, RuntimeFile, RuntimeStatus, SaveFile } from '@rogue-archive/game-api';

export interface VerifiedFile {
  url: string;
  file: RuntimeFile;
}

export type ToWorker =
  | { type: 'init'; glue: VerifiedFile; wasm: VerifiedFile; data: VerifiedFile }
  | { type: 'start'; args: string[] }
  /** Key codes for the game (ASCII and control codes, as Sil reads them), and answers (input.ts itemPick...). */
  | { type: 'keys'; keys: number[] }
  /** Turns Sil's own option for going past -more- on or off, at its next map command. */
  | { type: 'option'; name: 'auto_more'; value: boolean }
  /** Writes the player's files; with `save`, after Sil has saved the game, if it can now. */
  | { type: 'flush'; id: number; save?: boolean }
  | { type: 'export'; id: number }
  | { type: 'import'; id: number; files: SaveFile[] };

export type FromWorker =
  | { type: 'status'; status: RuntimeStatus }
  | { type: 'error'; error: GameError }
  | { type: 'ready' }
  | {
      type: 'frame';
      cols: number;
      rows: number;
      /** Two bytes per cell: character, Angband colour index. */
      cells: Uint8Array;
      cursor: { x: number; y: number; visible: boolean };
      /** Read-only game state; see adapter/state.ts for the field order. */
      state: Int32Array;
      /** What the game asks (adapter/ask.ts Ask, as JSON), or ''. */
      ask: string;
      /**
       * Tiles mode: what lies under each tile cell (terrain attr, char; two
       * bytes per cell, 0 for text cells). Cells drawn as tiles have the high
       * bit set in both their character and attribute.
       */
      terrain?: Uint8Array;
    }
  /** Angband's colour table: 256 entries of [kv, r, g, b]. */
  | { type: 'palette'; table: Uint8Array }
  /**
   * A new message (oldest first), or with `repeat` the newest message's new
   * text after Sil merged a repeat of it ("... <2x>"). `color` is an Angband
   * colour index.
   */
  | { type: 'message'; text: string; color: number; repeat: boolean }
  /** Characters with a savefile (lib/save), most recently played first; sent at the title screen. */
  | { type: 'saves'; names: string[] }
  | { type: 'exit'; status: number }
  | { type: 'flushed'; id: number; error?: string }
  | { type: 'exported'; id: number; files: SaveFile[]; error?: string }
  | { type: 'imported'; id: number; error?: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; text: string };
