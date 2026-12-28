// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The game's message history for the site's message log. The engine sends
 * what is new (port/ask.cpp put_history); once it holds its limit of 200
 * messages it sends all of them each time, and this finds what is new.
 */
import type { LogEntry } from '@rogue-archive/game-api';
import type { Run } from './ask.ts';

/** The game's own limit (src/msg_log.cpp). */
const GAME_KEEPS = 200;
/** The page keeps more, for a longer look back. */
const KEEP = 1000;

const same = (a: Run | undefined, b: Run | undefined): boolean =>
  !!a && !!b && a[0] === b[0] && a[1] === b[1];
/** "It hits me (x2)." → without the count, which grows while the message repeats. */
const base = (run: Run | undefined): string => (run?.[0] ?? '').replace(/\s*\(x\d+\)/g, '');

export class History {
  /** The game's history as it was sent last. */
  #lines: Run[] = [];
  #entries: LogEntry[] = [];
  #id = 0;

  get entries(): readonly LogEntry[] {
    return this.#entries;
  }

  /** What to tell the log about: entries that are new or changed; `reset`: another game's. */
  update(first: number, lines: readonly Run[]): { reset: boolean; entries: LogEntry[] } {
    if (first > 0) return this.#append(first, lines);
    const known = this.#lines;
    if (known.length === 0 || lines.length < known.length) return this.#start(lines);
    if (known.length < GAME_KEEPS) {
      // Everything again (after a redraw): the same game if it begins the same.
      if (known.slice(0, -1).every((line, i) => same(line, lines[i]))) {
        const from = known.length - 1;
        return this.#append(from, lines.slice(from));
      }
      return this.#start(lines);
    }
    // The oldest are gone: how many fell off is where the rest fits.
    for (let gone = 0; gone < known.length; gone++) {
      const kept = known.length - gone;
      const fits =
        base(known[known.length - 1]) === base(lines[kept - 1]) &&
        known.slice(gone, -1).every((line, i) => same(line, lines[i]));
      if (fits) {
        this.#lines = known.slice(gone);
        return this.#append(kept - 1, lines.slice(kept - 1));
      }
    }
    return this.#start(lines);
  }

  #start(lines: readonly Run[]): { reset: boolean; entries: LogEntry[] } {
    this.#lines = [...lines];
    this.#entries = lines.map((line) => this.#entry(line));
    return { reset: true, entries: [...this.#entries] };
  }

  #append(first: number, lines: readonly Run[]): { reset: boolean; entries: LogEntry[] } {
    const changed: LogEntry[] = [];
    const before = this.#lines.length;
    lines.forEach((line, i) => {
      const at = first + i;
      if (at < before) {
        if (same(this.#lines[at], line)) return;
        // The message on top was repeated: its entry gets the new count.
        const entry = this.#entries[this.#entries.length - (before - at)];
        this.#lines[at] = line;
        if (!entry) return;
        entry.runs = [{ text: line[0], color: line[1] }];
        changed.push({ ...entry });
        return;
      }
      this.#lines.push(line);
      const entry = this.#entry(line);
      this.#entries.push(entry);
      changed.push({ ...entry });
    });
    if (this.#entries.length > KEEP) this.#entries.splice(0, this.#entries.length - KEEP);
    return { reset: false, entries: changed };
  }

  #entry([text, color]: Run): LogEntry {
    return { id: ++this.#id, runs: [{ text, color }] };
  }
}
