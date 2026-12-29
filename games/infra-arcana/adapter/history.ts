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

/**
 * Whether a line goes on with the one before it. The game cuts the texts of
 * its popups to the width of the desktop window before it puts them in the
 * history; its messages are sentences of their own.
 */
export const goesOn = (before: Run | undefined, line: Run): boolean =>
  !!before &&
  before[1] === line[1] &&
  before[0].length >= 40 &&
  !/[.!?:…"”)\]]\s*$/.test(before[0]) &&
  /^\S/.test(line[0]);

export class History {
  /** The game's history as it was sent last. */
  #lines: Run[] = [];
  /** The entry each of these lines is in: a text cut into lines is one entry. */
  #entryOf: LogEntry[] = [];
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
        this.#entryOf = this.#entryOf.slice(gone);
        return this.#append(kept - 1, lines.slice(kept - 1));
      }
    }
    return this.#start(lines);
  }

  #start(lines: readonly Run[]): { reset: boolean; entries: LogEntry[] } {
    this.#lines = [];
    this.#entryOf = [];
    this.#entries = [];
    return { ...this.#append(0, lines), reset: true };
  }

  #append(first: number, lines: readonly Run[]): { reset: boolean; entries: LogEntry[] } {
    const changed = new Set<LogEntry>();
    const before = this.#lines.length;
    lines.forEach((line, i) => {
      const at = first + i;
      if (at < before) {
        if (same(this.#lines[at], line)) return;
        // The message on top was repeated: its entry gets the new count.
        const entry = this.#entryOf[at]!;
        this.#lines[at] = line;
        entry.runs = [{ text: line[0], color: line[1] }];
        changed.add(entry);
        return;
      }
      const last = this.#entryOf.at(-1);
      let entry: LogEntry;
      if (last && goesOn(this.#lines.at(-1), line)) {
        entry = last;
        entry.runs = [{ text: `${last.runs[0]!.text} ${line[0]}`, color: line[1] }];
      } else {
        entry = this.#entry(line);
        this.#entries.push(entry);
      }
      this.#lines.push(line);
      this.#entryOf.push(entry);
      changed.add(entry);
    });
    if (this.#entries.length > KEEP) this.#entries.splice(0, this.#entries.length - KEEP);
    return { reset: false, entries: [...changed].map((entry) => ({ ...entry })) };
  }

  #entry([text, color]: Run): LogEntry {
    return { id: ++this.#id, runs: [{ text, color }] };
  }
}
