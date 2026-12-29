// SPDX-License-Identifier: GPL-2.0-or-later
/** The game's texts, written for a window of fixed-width letters, for a page. */
import type { TextRun } from '@rogue-archive/game-api';

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A question without its hints about keys: "Leave? [y/N]" is "Leave?". */
export function question(topic: string): string {
  const text = topic
    .replace(/\s*\[[^\]]*(?:[yY]\/[nN]|\bkey\b|ESC exits|F1|press)[^\]]*\]/g, '')
    .replace(/\s*\(\* requires restart\)/, '')
    .replace(/\s*\([^)]*move the slider\)/, '')
    .trim()
    .replace(/:$/, '');
  return capital(text);
}

/** Lines broken for the window, as paragraphs. A short line ends one. */
export function paragraphs(lines: readonly string[]): string[] {
  const longest = Math.max(...lines.map((line) => line.length), 0);
  const found: string[] = [];
  let open = false;
  for (const line of lines) {
    const text = line.trim();
    if (text === '') open = false;
    else {
      if (open) found[found.length - 1] += ` ${text}`;
      else found.push(text);
      // The next word would not have fitted on this line, or it is the last one.
      open = line.length > longest * 0.7 && longest > 40;
    }
  }
  return found;
}

/** The columns of a line of a table. */
export const cells = (line: string): string[] => line.trim().split(/ {2,}/);

/**
 * The answers a question names with their keys: "(r)ight or (l)eft?" and
 * "(.) engrave a square, or inscribe an (i)tem?".
 */
export function namedKeys(topic: string): { key: string; label: string }[] {
  return [...question(topic).matchAll(/\((\S)\)([^(]*)/g)].map(([, key, rest]) => {
    const words = rest!
      .replace(/[,?.!].*$/, '')
      .replace(/\s+or(\s+\w+(\s+an?)?)?\s*$/, '')
      .trim();
    const label = /\w/.test(key!) && /^\w/.test(rest!) ? key!.toLowerCase() + words : words;
    return { key: key!, label: capital(label || key!) };
  });
}

/** White and the grey of most entries are the page's own colour. */
const PLAIN = new Set(['#ffffff', '#949694', '#bdbebd']);

export const run = (text: string, color?: string): TextRun =>
  color === undefined || PLAIN.has(color) ? { text } : { text, color };

/** Minutes as the game counts them, in words. */
export function ago(minutes: number): string {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60);
  if (days >= 7) return 'over a week ago';
  if (days > 0) return `${days} day${days > 1 ? 's' : ''} ago`;
  if (hours > 0) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
  return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
}

/** What the game printed before it gave up, without where upstream wants to hear of it. */
export const reasonOf = (printed: readonly string[]): string =>
  printed
    .join('\n')
    .replace(/\s*Please submit a bug report[^]*$/, '')
    .trim();

export const clock = (hour: number, minute: number): string => `${hour}:${String(minute).padStart(2, '0')}`;
