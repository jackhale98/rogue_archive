// SPDX-License-Identifier: GPL-3.0-or-later
/** The game's texts, written for a terminal of 80 columns, for a page. */

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const feet = (level: number): string => (level === 0 ? 'the town' : `${level * 50} feet`);

/** "Drop which one?" out of "(a-c, ESC to exit) Drop which one?"; without the keys it names. */
export function question(prompt: string): string {
  const text = prompt
    .replace(/^\([^)]*\)\s*/, '')
    .replace(/\s*\[(?:y\/n|ESC[^\]]*|press[^\]]*|\([a-z]\)[^\]]*)\]/gi, '')
    .replace(/\s*\((?:y\/n|l\/r\/L\/R|ESC[^)]*)\)/gi, '')
    .replace(/\s*[:=]\s*$/, '')
    .trim();
  return capital(text);
}

/** Lines broken for the terminal, as paragraphs. An empty or a short line ends one. */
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

/** "Erick the Honest       (Human)      General Store" */
export function shopkeeper(owner: string): { name: string; race: string; shop: string } {
  const [, name, race, shop] = /^(.*?)\s*\(([^)]*)\)\s*(.*)$/.exec(owner) ?? [];
  return { name: name ?? owner, race: race ?? '', shop: shop ?? '' };
}

export const signed = (value: number): string => (value > 0 ? `+${value}` : `${value}`);

/** The game weighs in tenths of a pound. */
export const pounds = (tenths: number): string => (tenths / 10).toFixed(1).replace(/\.0$/, '');

export const count = (many: number, one: string): string => `${many} ${one}${many === 1 ? '' : 's'}`;
