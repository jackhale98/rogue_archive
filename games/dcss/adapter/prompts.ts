// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What DCSS's one-key prompts ask, from the lines it prints for them.
 *
 * Many prompts wait for a single key (cio.cc get_ch, getch_ck) after writing
 * what the keys are in the message window: orders to allies (shout.cc), what
 * to adjust (adjust.cc), Nemelex's triple draw (decks.cc), Gozag's potions and
 * merchants (god-abil.cc), waypoints (travel.cc), layers (view.cc)... They all
 * use a handful of ways to write a key and its meaning; reading those makes
 * each choice a button, also in parts of the game nobody here has reached.
 */

export interface PromptChoice {
  key: string;
  label: string;
}

export interface Prompt {
  /** The question itself. */
  question: string;
  /** Other lines printed with it that are not choices. */
  lines: string[];
  choices: PromptChoice[];
  /** A number is wanted ("Pick up how many of the 7 darts (; or enter for all)?"). */
  quantity?: { all: boolean };
  /** Escape did not leave it: the game wants one of these. */
  insists?: boolean;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const tidy = (label: string) => capitalise(label.replace(/\s+/g, ' ').trim());

/** " t - Shout!", "a - Attack new target.   r - Retreat!", "[a] - 120 gold - might", "a - the Wraith". */
function listed(line: string): PromptChoice[] {
  const found: PromptChoice[] = [];
  const bracketed = /^\s*\[(\S)\]\s*-?\s+(.+)$/.exec(line);
  if (bracketed) return [{ key: bracketed[1]!, label: tidy(bracketed[2]!) }];
  for (const [, key, label] of line.matchAll(/(?:^\s*|\s{2,}|: )([A-Za-z0-9*?]) - (.+?)(?=\s{3,}|$)/g))
    found.push({ key: key!, label: tidy(label!.replace(/\.$/, '')) });
  return found;
}

/**
 * "(* - delete all, Esc - exit)", "(. - D:3, ? - help, ! - show branch list)",
 * "(choose one card, ? for their descriptions)": in the question's brackets.
 */
function bracketed(line: string): PromptChoice[] {
  const found: PromptChoice[] = [];
  for (const [, inside] of line.matchAll(/\(([^()]*)\)/g))
    for (const part of inside!.split(/,\s+/)) {
      const match = /^(\S) (?:-|for) (.+)$/.exec(part);
      if (match) found.push({ key: match[1]!, label: tidy(match[2]!) });
    }
  return found;
}

/** "(g)ear", "sc(r)olls", "e(v)ocables", "((y)es/(n)o/(a)ll/(m)enu". */
function embedded(line: string): PromptChoice[] {
  const found: PromptChoice[] = [];
  for (const [, before, key, after] of line.matchAll(/([A-Za-z]*)\(([A-Za-z])\)([a-z]+)/g))
    found.push({ key: key!, label: tidy(`${before}${key}${after}`) });
  return found;
}

/** "Was Ugg a) male, b) female, or c) neither?" */
function lettered(line: string): PromptChoice[] {
  const found: PromptChoice[] = [];
  for (const [, key, label] of line.matchAll(/(?:^|[\s,])([a-z])\) ([A-Za-z][A-Za-z ]*?)(?=[,?.]|$)/g))
    found.push({ key: key!, label: tidy(label!) });
  return found.length > 1 ? found : [];
}

/** "Press 'm' to toggle monsters." */
function quoted(line: string): PromptChoice[] {
  const found: PromptChoice[] = [];
  for (const [, key, label] of line.matchAll(/[Pp]ress '(\S)' to ([^.,]+)/g))
    found.push({ key: key!, label: tidy(label!) });
  return found;
}

/** "(0-9, D - delete waypoint)": a digit is an answer. */
const DIGITS = /\(0-9/;
const QUANTITY = /\bhow many\b/i;
/** Lines that say how to leave, or that nothing else counts. */
const LEAVING = /^\s*(?:Anything else - Cancel|Press any other key)/i;
/** DCSS puts short messages on one line: " t - Shout! Anything else - Cancel." */
const JOINED = /\s+(?=Anything else - Cancel)/;
const ASKS = /\?\s*(?:\([^()]*(?:\([^()]*\)[^()]*)*\))?\s*$/;

/** Reads the lines printed since the player's last key; null when they ask nothing. */
export function readPrompt(printed: readonly string[]): Prompt | null {
  const lines = printed
    .flatMap((line) => line.split(JOINED))
    .map((line) => line.trimEnd())
    .filter((line) => line.trim());
  if (!lines.length) return null;
  const choices: PromptChoice[] = [];
  const add = (found: PromptChoice[]) => {
    for (const choice of found) if (!choices.some((other) => other.key === choice.key)) choices.push(choice);
    return found.length > 0;
  };
  const rest: string[] = [];
  let question = '';
  for (const line of lines) {
    if (LEAVING.test(line)) {
      add(quoted(line));
      continue;
    }
    if (add(listed(line))) continue;
    const inLine = [...bracketed(line), ...embedded(line), ...lettered(line), ...quoted(line)];
    add(inLine);
    if (DIGITS.test(line))
      add(Array.from({ length: 10 }, (_, digit) => ({ key: String(digit), label: String(digit) })));
    if (ASKS.test(line) || (inLine.length && !question)) {
      if (question) rest.push(question);
      question = line.trim();
    } else rest.push(line.trim());
  }
  const last = question || rest.pop() || '';
  if (!choices.length && !QUANTITY.test(last)) return null;
  // What the keys are is on the buttons: the question keeps its words.
  const words = last
    .replace(/\s*\((?=[^()]*(?:\S - |0-9|\(\w\)|; or enter))[^()]*(?:\([^()]*\)[^()]*)*\)/g, '')
    .replace(/\((\w)\)/g, '$1')
    .trim();
  return {
    question: words || last,
    lines: rest,
    choices,
    ...(QUANTITY.test(last) ? { quantity: { all: /enter for all/i.test(last) } } : {}),
  };
}
