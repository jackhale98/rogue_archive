// SPDX-License-Identifier: CC-BY-SA-3.0
import { parseUi, type CddaUi } from './ui.ts';

/** An answer the game has not taken by then was for a moment that has passed. */
const HOLD_MS = 2000;

interface Held {
  /** Hands the answer to the engine; false if it does not want it. */
  give(): boolean;
  /** What the player saw when answering. */
  shown: CddaUi | null;
  until: number;
}

/**
 * The player's answers on their way to the game. The game takes one only
 * while it waits for input, and an open list is drawn again about ten times a
 * second: an answer that arrives in between is handed over at the next wait,
 * if the screen it was meant for is still there.
 */
export class HeldAnswers {
  #held: Held[] = [];
  /** ra_ui: what the game waits for, or '' while it can take no answer. */
  readonly #readUi: () => string;

  constructor(readUi: () => string) {
    this.#readUi = readUi;
  }

  give(shown: CddaUi | null, give: () => boolean): void {
    this.#held.push({ give, shown, until: performance.now() + HOLD_MS });
    this.deliver();
  }

  /** The game waits: it gets the oldest answer (and the next one at its next wait). */
  deliver(): void {
    while (this.#held.length > 0) {
      const json = this.#readUi();
      if (!json) return;
      const next = this.#held.shift()!;
      const now = parseUi(json);
      const same = next.shown?.context === now?.context && next.shown?.screen?.id === now?.screen?.id;
      if (same && performance.now() <= next.until) next.give();
    }
  }

  clear(): void {
    this.#held = [];
  }
}
